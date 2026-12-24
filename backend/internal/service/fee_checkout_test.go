package service

import (
	"context"
	"errors"
	"net/http"
	"testing"
	"time"

	"github.com/ireuven89/routewise/internal/models"
	"github.com/ireuven89/routewise/internal/repository"
)

// checkoutFake holds fakeFeeStatementStore's "Pay now" state.
type checkoutFake struct {
	reusable   *models.FeeCheckout
	reuseErr   error
	reuseCalls []reuseCall
	created    []*models.FeeCheckout
	createErr  error
	refs       map[uint][2]string // checkout id -> external id, url
	refErr     error
	byExternal map[string]*models.FeeCheckout
	findErr    error
	webhooks   []repository.CheckoutWebhookRecord
	applyFresh bool
	applyErr   error
}

type reuseCall struct {
	statementID uint
	provider    string
	amount      int64
	since       time.Time
}

func (s *fakeFeeStatementStore) CreateCheckout(_ context.Context, c *models.FeeCheckout) error {
	if s.co.createErr != nil {
		return s.co.createErr
	}
	c.ID = uint(100 + len(s.co.created))
	s.co.created = append(s.co.created, c)
	return nil
}

func (s *fakeFeeStatementStore) SetCheckoutRef(_ context.Context, id uint, externalID, url string) error {
	if s.co.refErr != nil {
		return s.co.refErr
	}
	if s.co.refs == nil {
		s.co.refs = map[uint][2]string{}
	}
	s.co.refs[id] = [2]string{externalID, url}
	return nil
}

func (s *fakeFeeStatementStore) FindReusableCheckout(_ context.Context, statementID uint, provider string, amount int64, since time.Time) (*models.FeeCheckout, error) {
	s.co.reuseCalls = append(s.co.reuseCalls, reuseCall{statementID, provider, amount, since})
	return s.co.reusable, s.co.reuseErr
}

func (s *fakeFeeStatementStore) FindCheckoutByExternalID(_ context.Context, provider, externalID string) (*models.FeeCheckout, error) {
	if s.co.findErr != nil {
		return nil, s.co.findErr
	}
	if c, ok := s.co.byExternal[provider+"/"+externalID]; ok {
		return c, nil
	}
	return nil, repository.ErrFeeCheckoutNotFound
}

func (s *fakeFeeStatementStore) ApplyCheckoutWebhook(_ context.Context, w repository.CheckoutWebhookRecord) (bool, error) {
	s.co.webhooks = append(s.co.webhooks, w)
	return s.co.applyFresh, s.co.applyErr
}

// fakeCheckoutGateway is a FeeCheckoutGateway that records its requests.
type fakeCheckoutGateway struct {
	page     *GatewayPayment
	err      error
	requests []FeeCheckoutRequest
	event    *GatewayEvent
	parseErr error
}

func (g *fakeCheckoutGateway) Name() string { return "testpay" }

func (g *fakeCheckoutGateway) CreateFeeCheckout(_ context.Context, req FeeCheckoutRequest) (*GatewayPayment, error) {
	g.requests = append(g.requests, req)
	return g.page, g.err
}

func (g *fakeCheckoutGateway) ParseWebhook(http.Header, []byte) (*GatewayEvent, error) {
	return g.event, g.parseErr
}

func checkoutService(store *fakeFeeStatementStore, gw FeeCheckoutGateway) *BillingSvc {
	var cfg BillingConfig
	if gw != nil {
		cfg.Checkout = gw
		cfg.CheckoutReturnURL = "https://app.test/payments?fee_checkout=returned"
	}
	svc := NewBillingService(store, cfg)
	svc.now = func() time.Time { return time.Date(2026, 12, 24, 10, 0, 0, 0, time.UTC) }
	return svc
}

func openStatementStore() *fakeFeeStatementStore {
	return &fakeFeeStatementStore{byID: map[uint]*models.FeeStatement{
		7: {ID: 7, OrganizationID: 3, Month: "2026-11", Currency: "ILS", FeeAgorot: 6753, Status: models.FeeStatementOpen},
		8: {ID: 8, OrganizationID: 3, Month: "2026-10", Currency: "ILS", FeeAgorot: 500, Status: models.FeeStatementPaid},
	}}
}

func TestStartCheckout(t *testing.T) {
	ctx := context.Background()
	user := uint(9)

	t.Run("opens the provider page for the statement's fee", func(t *testing.T) {
		store := openStatementStore()
		gw := &fakeCheckoutGateway{page: &GatewayPayment{ExternalID: "ext-1", PaymentURL: "https://pay.test/1"}}
		co, err := checkoutService(store, gw).StartCheckout(ctx, 3, 7, &user, "owner@org.test")
		if err != nil {
			t.Fatalf("StartCheckout: %v", err)
		}
		if co.CheckoutURL == nil || *co.CheckoutURL != "https://pay.test/1" {
			t.Fatalf("checkout url = %v", co.CheckoutURL)
		}
		if len(store.co.created) != 1 {
			t.Fatalf("created %d checkouts, want 1", len(store.co.created))
		}
		c := store.co.created[0]
		if c.StatementID != 7 || c.OrganizationID != 3 || c.Provider != "testpay" || c.AmountAgorot != 6753 || c.CreatedBy == nil || *c.CreatedBy != 9 {
			t.Fatalf("created checkout = %+v", c)
		}
		req := gw.requests[0]
		if req.CheckoutID != c.ID || req.AmountAgorot != 6753 || req.Currency != "ILS" || req.PayerEmail != "owner@org.test" ||
			req.ReturnURL != "https://app.test/payments?fee_checkout=returned" || req.Description != "RouteWise fee 2026-11" {
			t.Fatalf("gateway request = %+v", req)
		}
		if store.co.refs[c.ID] != [2]string{"ext-1", "https://pay.test/1"} {
			t.Fatalf("stored ref = %v", store.co.refs[c.ID])
		}
		rc := store.co.reuseCalls[0]
		if rc.statementID != 7 || rc.provider != "testpay" || rc.amount != 6753 || !rc.since.Equal(time.Date(2026, 12, 24, 9, 30, 0, 0, time.UTC)) {
			t.Fatalf("reuse lookup = %+v", rc)
		}
	})

	t.Run("reuses a recent pending checkout", func(t *testing.T) {
		store := openStatementStore()
		url := "https://pay.test/old"
		store.co.reusable = &models.FeeCheckout{ID: 50, CheckoutURL: &url}
		gw := &fakeCheckoutGateway{}
		co, err := checkoutService(store, gw).StartCheckout(ctx, 3, 7, &user, "")
		if err != nil || co.ID != 50 {
			t.Fatalf("got %+v, %v; want checkout 50", co, err)
		}
		if len(gw.requests) != 0 || len(store.co.created) != 0 {
			t.Fatal("a reused checkout must not open a new one")
		}
	})

	errCases := []struct {
		name    string
		gw      *fakeCheckoutGateway
		orgID   uint
		stmtID  uint
		setup   func(*fakeFeeStatementStore)
		wantErr error
	}{
		{name: "no provider configured", gw: nil, orgID: 3, stmtID: 7, wantErr: ErrOnlinePaymentUnavailable},
		{name: "another organization's statement", gw: &fakeCheckoutGateway{}, orgID: 4, stmtID: 7, wantErr: ErrFeeStatementNotFound},
		{name: "statement already paid", gw: &fakeCheckoutGateway{}, orgID: 3, stmtID: 8, wantErr: ErrFeeStatementAlreadyPaid},
		{name: "provider error", gw: &fakeCheckoutGateway{err: errors.New("down")}, orgID: 3, stmtID: 7},
		{name: "provider returns no page", gw: &fakeCheckoutGateway{page: &GatewayPayment{}}, orgID: 3, stmtID: 7},
		{name: "store error", gw: &fakeCheckoutGateway{}, orgID: 3, stmtID: 7,
			setup: func(s *fakeFeeStatementStore) { s.co.createErr = errors.New("db") }},
	}
	for _, tc := range errCases {
		t.Run(tc.name, func(t *testing.T) {
			store := openStatementStore()
			if tc.setup != nil {
				tc.setup(store)
			}
			var gw FeeCheckoutGateway
			if tc.gw != nil {
				gw = tc.gw
			}
			_, err := checkoutService(store, gw).StartCheckout(ctx, tc.orgID, tc.stmtID, &user, "")
			if err == nil {
				t.Fatal("want an error")
			}
			if tc.wantErr != nil && !errors.Is(err, tc.wantErr) {
				t.Fatalf("err = %v, want %v", err, tc.wantErr)
			}
		})
	}
}

func TestHandleCheckoutWebhook(t *testing.T) {
	ctx := context.Background()
	known := &models.FeeCheckout{ID: 100, StatementID: 7, AmountAgorot: 6753, Status: models.FeeCheckoutPending}

	cases := []struct {
		name       string
		provider   string
		event      *GatewayEvent
		applyErr   error
		wantErr    error
		wantAction repository.WebhookAction
		wantID     *uint
		noApply    bool
	}{
		{name: "paid marks the checkout paid", provider: "testpay",
			event:      &GatewayEvent{EventID: "e1", ExternalPaymentID: "ext-1", Type: GatewayEventPaid, AmountAgorot: 6753},
			wantAction: repository.WebhookMarkPaid, wantID: &known.ID},
		{name: "paid without an amount", provider: "testpay",
			event:      &GatewayEvent{EventID: "e1", ExternalPaymentID: "ext-1", Type: GatewayEventPaid},
			wantAction: repository.WebhookMarkPaid, wantID: &known.ID},
		{name: "paid for a different amount is recorded only", provider: "testpay",
			event:      &GatewayEvent{EventID: "e1", ExternalPaymentID: "ext-1", Type: GatewayEventPaid, AmountAgorot: 100},
			wantAction: repository.WebhookRecordOnly, wantID: &known.ID},
		{name: "failed", provider: "testpay",
			event:      &GatewayEvent{EventID: "e2", ExternalPaymentID: "ext-1", Type: GatewayEventFailed},
			wantAction: repository.WebhookMarkFailed, wantID: &known.ID},
		{name: "unknown checkout is recorded", provider: "testpay",
			event:      &GatewayEvent{EventID: "e3", ExternalPaymentID: "nope", Type: GatewayEventPaid},
			wantAction: repository.WebhookMarkPaid},
		{name: "statement paid twice is acknowledged", provider: "testpay",
			event:      &GatewayEvent{EventID: "e4", ExternalPaymentID: "ext-1", Type: GatewayEventPaid},
			applyErr:   repository.ErrFeeStatementStateChanged,
			wantAction: repository.WebhookMarkPaid, wantID: &known.ID},
		{name: "checkout already paid is acknowledged", provider: "testpay",
			event:      &GatewayEvent{EventID: "e5", ExternalPaymentID: "ext-1", Type: GatewayEventPaid},
			applyErr:   repository.ErrFeeCheckoutStateChanged,
			wantAction: repository.WebhookMarkPaid, wantID: &known.ID},
		{name: "store error is returned so the provider retries", provider: "testpay",
			event:    &GatewayEvent{EventID: "e6", ExternalPaymentID: "ext-1", Type: GatewayEventPaid},
			applyErr: errors.New("db"), wantErr: errors.New("db"),
			wantAction: repository.WebhookMarkPaid, wantID: &known.ID},
		{name: "other provider", provider: "payme", wantErr: ErrUnknownFeeCheckoutProvider, noApply: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			store := openStatementStore()
			store.co.byExternal = map[string]*models.FeeCheckout{"testpay/ext-1": known}
			store.co.applyFresh, store.co.applyErr = true, tc.applyErr
			gw := &fakeCheckoutGateway{event: tc.event}
			err := checkoutService(store, gw).HandleCheckoutWebhook(ctx, tc.provider, nil, []byte(`{}`))
			switch {
			case tc.wantErr == nil && err != nil:
				t.Fatalf("err = %v", err)
			case tc.wantErr != nil && err == nil:
				t.Fatalf("want error %v", tc.wantErr)
			case tc.wantErr != nil && errors.Is(tc.wantErr, ErrUnknownFeeCheckoutProvider) && !errors.Is(err, tc.wantErr):
				t.Fatalf("err = %v, want %v", err, tc.wantErr)
			}
			if tc.noApply {
				if len(store.co.webhooks) != 0 {
					t.Fatal("nothing should be recorded")
				}
				return
			}
			if len(store.co.webhooks) != 1 {
				t.Fatalf("recorded %d webhooks, want 1", len(store.co.webhooks))
			}
			w := store.co.webhooks[0]
			if w.Action != tc.wantAction || w.Provider != "testpay" || w.EventID != tc.event.EventID || w.EventType != string(tc.event.Type) {
				t.Fatalf("record = %+v", w)
			}
			if (w.CheckoutID == nil) != (tc.wantID == nil) || (w.CheckoutID != nil && *w.CheckoutID != *tc.wantID) {
				t.Fatalf("checkout id = %v, want %v", w.CheckoutID, tc.wantID)
			}
		})
	}

	t.Run("no provider configured", func(t *testing.T) {
		err := checkoutService(openStatementStore(), nil).HandleCheckoutWebhook(ctx, "testpay", nil, nil)
		if !errors.Is(err, ErrUnknownFeeCheckoutProvider) {
			t.Fatalf("err = %v", err)
		}
	})
}

func TestOrganizationFees_OnlinePaymentFlag(t *testing.T) {
	for _, on := range []bool{false, true} {
		var gw FeeCheckoutGateway
		if on {
			gw = &fakeCheckoutGateway{}
		}
		fees, err := checkoutService(openStatementStore(), gw).OrganizationFees(context.Background(), 3)
		if err != nil {
			t.Fatal(err)
		}
		if fees.OnlinePayment != on {
			t.Fatalf("online_payment = %v, want %v", fees.OnlinePayment, on)
		}
	}
}
