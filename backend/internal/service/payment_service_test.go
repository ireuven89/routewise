package service

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/ireuven89/routewise/internal/models"
	"github.com/ireuven89/routewise/internal/repository"
)

// -----------------------------------------------------------------------
// Fakes for PaymentSvc's small dependency interfaces.
// -----------------------------------------------------------------------

// fakePaymentStore is an in-memory paymentStore. Error fields force a method to fail;
// the guarded updates mimic the SQL guards (only pending -> paid/failed/cancelled, refunds
// only on paid payments within the remaining amount).
type fakePaymentStore struct {
	payments map[uint]*models.Payment
	nextID   uint
	feeBps   int

	feeErr, createErr, setRefErr, findErr, listErr          error
	markPaidErr, markFailedErr, cancelErr, refundErr, evErr error
	findByExternalErr                                       error
	duplicateEvent                                          bool
	findRefundErr                                           error
	refundKeys                                              map[string]int64

	listFilters []repository.PaymentFilters
	events      []recordedEvent
	markPaid    []markPaidCall
	markFailed  []uint
	refunds     []int64
	setRef      []setRefCall
	// refundArgs records the idempotency key and creator passed to each AddRefund;
	// findRefundCalls the (payment, key) of each FindRefundByKey.
	refundArgs      []refundArg
	findRefundCalls []refundArg
	webhooks        []repository.WebhookRecord // every ApplyWebhook call
}

type refundArg struct {
	paymentID uint
	key       *string
	createdBy *uint
}

type recordedEvent struct {
	paymentID *uint
	provider  string
	eventID   string
	eventType string
}

type markPaidCall struct {
	id     uint
	method *string
	via    models.CollectedVia
}

type setRefCall struct {
	id                 uint
	externalID, payURL *string
}

func newFakePaymentStore(ps ...*models.Payment) *fakePaymentStore {
	s := &fakePaymentStore{payments: map[uint]*models.Payment{}, nextID: 100, feeBps: 500}
	for _, p := range ps {
		s.payments[p.ID] = p
	}
	return s
}

func (s *fakePaymentStore) FeeBpsForOrganization(_ context.Context, _ uint) (int, error) {
	return s.feeBps, s.feeErr
}

func (s *fakePaymentStore) Create(_ context.Context, p *models.Payment) error {
	if s.createErr != nil {
		return s.createErr
	}
	s.nextID++
	p.ID = s.nextID
	cp := *p
	s.payments[p.ID] = &cp
	return nil
}

func (s *fakePaymentStore) SetGatewayRef(_ context.Context, id uint, externalID, paymentURL *string) error {
	s.setRef = append(s.setRef, setRefCall{id, externalID, paymentURL})
	if s.setRefErr != nil {
		return s.setRefErr
	}
	s.payments[id].ExternalID, s.payments[id].PaymentURL = externalID, paymentURL
	return nil
}

func (s *fakePaymentStore) FindByID(_ context.Context, id, orgID uint) (*models.Payment, error) {
	if s.findErr != nil {
		return nil, s.findErr
	}
	p, ok := s.payments[id]
	if !ok || p.OrganizationID != orgID {
		return nil, repository.ErrPaymentNotFound
	}
	cp := *p
	return cp.WithSplit(), nil
}

func (s *fakePaymentStore) FindByExternalID(_ context.Context, provider, externalID string) (*models.Payment, error) {
	if s.findByExternalErr != nil {
		return nil, s.findByExternalErr
	}
	for _, p := range s.payments {
		if p.Provider == provider && p.ExternalID != nil && *p.ExternalID == externalID {
			cp := *p
			return &cp, nil
		}
	}
	return nil, repository.ErrPaymentNotFound
}

func (s *fakePaymentStore) List(_ context.Context, orgID uint, f repository.PaymentFilters) ([]*models.Payment, error) {
	s.listFilters = append(s.listFilters, f)
	if s.listErr != nil {
		return nil, s.listErr
	}
	out := []*models.Payment{}
	for _, p := range s.payments {
		if p.OrganizationID == orgID {
			cp := *p
			out = append(out, cp.WithSplit())
		}
	}
	return out, nil
}

func (s *fakePaymentStore) MarkPaid(_ context.Context, id uint, method *string, via models.CollectedVia, _ time.Time) error {
	s.markPaid = append(s.markPaid, markPaidCall{id, method, via})
	if s.markPaidErr != nil {
		return s.markPaidErr
	}
	p := s.payments[id]
	if p == nil || p.Status != models.PaymentPending {
		return repository.ErrPaymentStateChanged
	}
	v := string(via)
	p.Status, p.Method, p.CollectedVia = models.PaymentPaid, method, &v
	return nil
}

func (s *fakePaymentStore) MarkFailed(_ context.Context, id uint, _ time.Time) error {
	s.markFailed = append(s.markFailed, id)
	if s.markFailedErr != nil {
		return s.markFailedErr
	}
	p := s.payments[id]
	if p == nil || p.Status != models.PaymentPending {
		return repository.ErrPaymentStateChanged
	}
	p.Status = models.PaymentFailed
	return nil
}

func (s *fakePaymentStore) Cancel(_ context.Context, id, orgID uint, _ time.Time) error {
	if s.cancelErr != nil {
		return s.cancelErr
	}
	p := s.payments[id]
	if p == nil || p.OrganizationID != orgID || p.Status != models.PaymentPending {
		return repository.ErrPaymentStateChanged
	}
	p.Status = models.PaymentCancelled
	return nil
}

func (s *fakePaymentStore) AddRefund(_ context.Context, id uint, amount int64, key *string, createdBy *uint, _ time.Time) (bool, error) {
	s.refunds = append(s.refunds, amount)
	s.refundArgs = append(s.refundArgs, refundArg{paymentID: id, key: key, createdBy: createdBy})
	if s.refundErr != nil {
		return false, s.refundErr
	}
	if key != nil {
		if s.refundKeys == nil {
			s.refundKeys = map[string]int64{}
		}
		s.refundKeys[*key] = amount
	}
	p := s.payments[id]
	p.RefundedAgorot += amount
	if p.RefundedAgorot == p.AmountAgorot {
		p.Status = models.PaymentRefunded
	}
	return false, nil
}

func (s *fakePaymentStore) FindRefundByKey(_ context.Context, paymentID uint, key string) (*models.PaymentRefund, error) {
	s.findRefundCalls = append(s.findRefundCalls, refundArg{paymentID: paymentID, key: &key})
	if s.findRefundErr != nil {
		return nil, s.findRefundErr
	}
	amount, ok := s.refundKeys[key]
	if !ok {
		return nil, repository.ErrRefundNotFound
	}
	return &models.PaymentRefund{PaymentID: paymentID, AmountAgorot: amount, IdempotencyKey: &key}, nil
}

// ApplyWebhook mimics the repository's transaction: the event is recorded and its action
// applied together, and a failed action (other than a state change) rolls the event back.
func (s *fakePaymentStore) ApplyWebhook(ctx context.Context, w repository.WebhookRecord) (bool, error) {
	s.webhooks = append(s.webhooks, w)
	if s.evErr != nil {
		return false, s.evErr
	}
	if s.duplicateEvent { // already in payment_events from the first delivery
		s.events = append(s.events, recordedEvent{w.PaymentID, w.Provider, w.EventID, w.EventType})
		return false, nil
	}
	var err error
	if w.PaymentID != nil {
		switch w.Action {
		case repository.WebhookMarkPaid:
			err = s.MarkPaid(ctx, *w.PaymentID, w.Method, models.CollectedViaGateway, w.At)
		case repository.WebhookMarkFailed:
			err = s.MarkFailed(ctx, *w.PaymentID, w.At)
		}
	}
	if err != nil && !errors.Is(err, repository.ErrPaymentStateChanged) {
		return false, err // rolled back: the event is not recorded
	}
	s.events = append(s.events, recordedEvent{w.PaymentID, w.Provider, w.EventID, w.EventType})
	return true, err
}

type fakeJobFinder struct {
	job *models.Job
	err error
}

func (f *fakeJobFinder) FindByID(_ uint, _ uint) (*models.Job, error) {
	if f.err != nil {
		return nil, f.err
	}
	cp := *f.job
	return &cp, nil
}

// fakeGateway is a configurable PaymentGateway.
type fakeGateway struct {
	name       string
	created    *GatewayPayment
	createErr  error
	refundErr  error
	event      *GatewayEvent
	parseErr   error
	requests   []GatewayPaymentRequest
	refundedOf []int64
}

func (g *fakeGateway) Name() string { return g.name }
func (g *fakeGateway) CreatePayment(_ context.Context, req GatewayPaymentRequest) (*GatewayPayment, error) {
	g.requests = append(g.requests, req)
	return g.created, g.createErr
}
func (g *fakeGateway) Refund(_ context.Context, _ *models.Payment, amount int64) error {
	g.refundedOf = append(g.refundedOf, amount)
	return g.refundErr
}
func (g *fakeGateway) ParseWebhook(http.Header, []byte) (*GatewayEvent, error) {
	return g.event, g.parseErr
}

const payOrg uint = 10

func newTestPaymentSvc(store *fakePaymentStore, jobs *fakeJobFinder, gw PaymentGateway) *PaymentSvc {
	s := NewPaymentService(store, jobs, gw)
	s.now = func() time.Time { return time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC) }
	return s
}

func payStr(s string) *string     { return &s }
func payInt64(v int64) *int64     { return &v }
func payFloat(v float64) *float64 { return &v }

func billableJob(price *float64) *models.Job {
	return &models.Job{
		ID: 5, OrganizationID: payOrg, Title: "Fix boiler", Status: models.StatusCompleted, Price: price,
		Customer: models.Customer{Name: "Dana", Phone: "0501234567"},
	}
}

// -----------------------------------------------------------------------
// NewPaymentService
// -----------------------------------------------------------------------

func TestNewPaymentService_DefaultsToManualGateway(t *testing.T) {
	s := NewPaymentService(newFakePaymentStore(), &fakeJobFinder{}, nil)
	if s.gateway.Name() != "manual" {
		t.Errorf("gateway = %q, want manual", s.gateway.Name())
	}
}

func TestManualGateway(t *testing.T) {
	g := ManualGateway{}
	gp, err := g.CreatePayment(context.Background(), GatewayPaymentRequest{})
	if err != nil || gp == nil || gp.ExternalID != "" || gp.PaymentURL != "" {
		t.Errorf("CreatePayment = %+v, %v; want empty result", gp, err)
	}
	if err := g.Refund(context.Background(), &models.Payment{}, 100); err != nil {
		t.Errorf("Refund err = %v", err)
	}
	if _, err := g.ParseWebhook(nil, nil); !errors.Is(err, ErrWebhooksUnsupported) {
		t.Errorf("ParseWebhook err = %v, want ErrWebhooksUnsupported", err)
	}
}

// -----------------------------------------------------------------------
// RequestPayment
// -----------------------------------------------------------------------

func TestPaymentSvc_RequestPayment(t *testing.T) {
	dbErr := errors.New("db down")
	tests := []struct {
		name       string
		job        *models.Job
		jobErr     error
		amount     *int64
		setup      func(s *fakePaymentStore, g *fakeGateway)
		wantErr    error
		wantErrSub string
		wantAmount int64
		check      func(t *testing.T, s *fakePaymentStore, g *fakeGateway, p *models.Payment)
	}{
		{
			name:       "amount defaults to the job price",
			job:        billableJob(payFloat(450.50)),
			wantAmount: 45050,
			check: func(t *testing.T, s *fakePaymentStore, g *fakeGateway, p *models.Payment) {
				if p.Status != models.PaymentPending || p.Currency != "ILS" || p.Provider != "fakepay" || p.PlatformFeeBps != 500 {
					t.Errorf("unexpected payment %+v", p)
				}
				if p.PlatformFeeAgorot != 2253 {
					t.Errorf("fee = %d, want 2253", p.PlatformFeeAgorot)
				}
				if len(g.requests) != 1 {
					t.Fatalf("gateway called %d times", len(g.requests))
				}
				r := g.requests[0]
				if r.PaymentID != p.ID || r.OrganizationID != payOrg || r.AmountAgorot != 45050 || r.PlatformFeeAgorot != 2253 ||
					r.Description != "Fix boiler" || r.CustomerName != "Dana" || r.CustomerPhone != "0501234567" || r.Currency != "ILS" {
					t.Errorf("gateway request = %+v", r)
				}
				if len(s.setRef) != 0 {
					t.Errorf("SetGatewayRef should not be called for an empty gateway result")
				}
			},
		},
		{
			name:       "explicit amount overrides price",
			job:        billableJob(payFloat(100)),
			amount:     payInt64(2500),
			wantAmount: 2500,
		},
		{
			name:       "explicit amount works without a price",
			job:        billableJob(nil),
			amount:     payInt64(1),
			wantAmount: 1,
		},
		{name: "no price and no amount", job: billableJob(nil), wantErr: ErrInvalidAmount},
		{name: "zero amount", job: billableJob(payFloat(100)), amount: payInt64(0), wantErr: ErrInvalidAmount},
		{name: "negative amount", job: billableJob(payFloat(100)), amount: payInt64(-5), wantErr: ErrInvalidAmount},
		{name: "zero price", job: billableJob(payFloat(0)), wantErr: ErrInvalidAmount},
		{
			name:    "cancelled job is not billable",
			job:     func() *models.Job { j := billableJob(payFloat(100)); j.Status = models.StatusCancelled; return j }(),
			wantErr: ErrJobNotBillable,
		},
		{
			name:       "scheduled job can be billed",
			job:        func() *models.Job { j := billableJob(payFloat(100)); j.Status = models.StatusScheduled; return j }(),
			wantAmount: 10000,
		},
		{name: "job not found", jobErr: repository.ErrJobNotFound, wantErr: ErrJobNotFound},
		{name: "job lookup error passes through", jobErr: dbErr, wantErr: dbErr},
		{
			name:    "fee lookup error",
			job:     billableJob(payFloat(100)),
			setup:   func(s *fakePaymentStore, _ *fakeGateway) { s.feeErr = dbErr },
			wantErr: dbErr,
		},
		{
			name:    "open payment already exists",
			job:     billableJob(payFloat(100)),
			setup:   func(s *fakePaymentStore, _ *fakeGateway) { s.createErr = repository.ErrOpenPaymentExists },
			wantErr: ErrOpenPaymentExists,
		},
		{
			name:       "gateway failure marks the payment failed",
			job:        billableJob(payFloat(100)),
			setup:      func(_ *fakePaymentStore, g *fakeGateway) { g.createErr = errors.New("timeout") },
			wantErrSub: "payment provider: timeout",
			check: func(t *testing.T, s *fakePaymentStore, _ *fakeGateway, _ *models.Payment) {
				if len(s.markFailed) != 1 || s.payments[s.nextID].Status != models.PaymentFailed {
					t.Errorf("payment not marked failed: calls=%v status=%s", s.markFailed, s.payments[s.nextID].Status)
				}
			},
		},
		{
			name: "gateway failure still reported when marking failed also fails",
			job:  billableJob(payFloat(100)),
			setup: func(s *fakePaymentStore, g *fakeGateway) {
				g.createErr = errors.New("timeout")
				s.markFailedErr = dbErr
			},
			wantErrSub: "payment provider: timeout",
		},
		{
			name: "gateway ref and link are stored",
			job:  billableJob(payFloat(100)),
			setup: func(_ *fakePaymentStore, g *fakeGateway) {
				g.created = &GatewayPayment{ExternalID: "ext-1", PaymentURL: "https://pay.example/1"}
			},
			wantAmount: 10000,
			check: func(t *testing.T, s *fakePaymentStore, _ *fakeGateway, p *models.Payment) {
				if p.ExternalID == nil || *p.ExternalID != "ext-1" || p.PaymentURL == nil || *p.PaymentURL != "https://pay.example/1" {
					t.Errorf("gateway ref not returned: %+v", p)
				}
			},
		},
		{
			name: "gateway link only stores nil external id",
			job:  billableJob(payFloat(100)),
			setup: func(_ *fakePaymentStore, g *fakeGateway) {
				g.created = &GatewayPayment{PaymentURL: "https://pay.example/2"}
			},
			wantAmount: 10000,
			check: func(t *testing.T, s *fakePaymentStore, _ *fakeGateway, _ *models.Payment) {
				if len(s.setRef) != 1 || s.setRef[0].externalID != nil || *s.setRef[0].payURL != "https://pay.example/2" {
					t.Errorf("setRef = %+v", s.setRef)
				}
			},
		},
		{
			name: "storing gateway ref fails",
			job:  billableJob(payFloat(100)),
			setup: func(s *fakePaymentStore, g *fakeGateway) {
				g.created = &GatewayPayment{ExternalID: "ext-1"}
				s.setRefErr = dbErr
			},
			wantErr: dbErr,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			store := newFakePaymentStore()
			gw := &fakeGateway{name: "fakepay", created: &GatewayPayment{}}
			if tt.setup != nil {
				tt.setup(store, gw)
			}
			svc := newTestPaymentSvc(store, &fakeJobFinder{job: tt.job, err: tt.jobErr}, gw)
			createdBy := uint(3)
			p, err := svc.RequestPayment(context.Background(), payOrg, 5, &createdBy, tt.amount)

			switch {
			case tt.wantErr != nil:
				if !errors.Is(err, tt.wantErr) {
					t.Fatalf("err = %v, want %v", err, tt.wantErr)
				}
			case tt.wantErrSub != "":
				if err == nil || !strings.Contains(err.Error(), tt.wantErrSub) {
					t.Fatalf("err = %v, want containing %q", err, tt.wantErrSub)
				}
			default:
				if err != nil {
					t.Fatalf("unexpected err: %v", err)
				}
				if p.AmountAgorot != tt.wantAmount {
					t.Errorf("amount = %d, want %d", p.AmountAgorot, tt.wantAmount)
				}
				if p.OrganizationID != payOrg || p.JobID != 5 || p.CreatedBy == nil || *p.CreatedBy != 3 {
					t.Errorf("ownership fields wrong: %+v", p)
				}
			}
			if tt.check != nil {
				tt.check(t, store, gw, p)
			}
		})
	}
}

func TestPaymentSvc_RequestPayment_NilGatewayResult(t *testing.T) {
	store := newFakePaymentStore()
	gw := &fakeGateway{name: "fakepay", created: nil}
	svc := newTestPaymentSvc(store, &fakeJobFinder{job: billableJob(payFloat(10))}, gw)
	p, err := svc.RequestPayment(context.Background(), payOrg, 5, nil, nil)
	if err != nil || p == nil || p.AmountAgorot != 1000 {
		t.Fatalf("got %+v, %v", p, err)
	}
	if len(store.setRef) != 0 {
		t.Error("SetGatewayRef should not be called for a nil gateway result")
	}
}

// -----------------------------------------------------------------------
// Get / List
// -----------------------------------------------------------------------

func TestPaymentSvc_GetAndList(t *testing.T) {
	store := newFakePaymentStore(
		&models.Payment{ID: 1, OrganizationID: payOrg, AmountAgorot: 1000, PlatformFeeBps: 500, Status: models.PaymentPending},
		&models.Payment{ID: 2, OrganizationID: 99, AmountAgorot: 1000, Status: models.PaymentPending},
	)
	svc := newTestPaymentSvc(store, &fakeJobFinder{}, ManualGateway{})

	if p, err := svc.Get(context.Background(), payOrg, 1); err != nil || p.ID != 1 {
		t.Errorf("Get own = %+v, %v", p, err)
	}
	if _, err := svc.Get(context.Background(), payOrg, 2); !errors.Is(err, ErrPaymentNotFound) {
		t.Errorf("Get other org's payment err = %v, want ErrPaymentNotFound", err)
	}
	f := repository.PaymentFilters{JobID: 5, Status: models.PaymentPaid}
	list, err := svc.List(context.Background(), payOrg, f)
	if err != nil || len(list) != 1 {
		t.Errorf("List = %d items, %v", len(list), err)
	}
	if store.listFilters[0] != f {
		t.Errorf("filters not passed through: %+v", store.listFilters[0])
	}
}

// -----------------------------------------------------------------------
// MarkPaid
// -----------------------------------------------------------------------

func TestPaymentSvc_MarkPaid(t *testing.T) {
	dbErr := errors.New("db down")
	tests := []struct {
		name    string
		status  models.PaymentStatus
		id      uint
		method  string
		setup   func(s *fakePaymentStore)
		wantErr error
	}{
		{name: "pending payment marked paid by cash", status: models.PaymentPending, id: 1, method: "cash"},
		{name: "bit is a valid method", status: models.PaymentPending, id: 1, method: "bit"},
		{name: "invalid method", status: models.PaymentPending, id: 1, method: "paypal", wantErr: ErrInvalidPaymentMethod},
		{name: "empty method", status: models.PaymentPending, id: 1, method: "", wantErr: ErrInvalidPaymentMethod},
		{name: "payment not found", status: models.PaymentPending, id: 404, method: "cash", wantErr: ErrPaymentNotFound},
		{name: "already paid", status: models.PaymentPaid, id: 1, method: "cash", wantErr: ErrInvalidPaymentState},
		{name: "cancelled", status: models.PaymentCancelled, id: 1, method: "cash", wantErr: ErrInvalidPaymentState},
		{
			name: "store error passes through", status: models.PaymentPending, id: 1, method: "cash",
			setup: func(s *fakePaymentStore) { s.markPaidErr = dbErr }, wantErr: dbErr,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			store := newFakePaymentStore(&models.Payment{ID: 1, OrganizationID: payOrg, AmountAgorot: 1000, PlatformFeeBps: 500, Status: tt.status})
			if tt.setup != nil {
				tt.setup(store)
			}
			svc := newTestPaymentSvc(store, &fakeJobFinder{}, ManualGateway{})
			p, err := svc.MarkPaid(context.Background(), payOrg, tt.id, tt.method)
			if tt.wantErr != nil {
				if !errors.Is(err, tt.wantErr) {
					t.Fatalf("err = %v, want %v", err, tt.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected err: %v", err)
			}
			if p.Status != models.PaymentPaid || *p.Method != tt.method || *p.CollectedVia != "direct" {
				t.Errorf("payment = status %s method %v via %v", p.Status, p.Method, p.CollectedVia)
			}
			if store.markPaid[0].via != models.CollectedViaDirect {
				t.Errorf("via = %s, want direct", store.markPaid[0].via)
			}
		})
	}
}

func TestPaymentSvc_MarkPaid_OtherOrganization(t *testing.T) {
	store := newFakePaymentStore(&models.Payment{ID: 1, OrganizationID: 99, Status: models.PaymentPending})
	svc := newTestPaymentSvc(store, &fakeJobFinder{}, ManualGateway{})
	if _, err := svc.MarkPaid(context.Background(), payOrg, 1, "cash"); !errors.Is(err, ErrPaymentNotFound) {
		t.Fatalf("err = %v, want ErrPaymentNotFound", err)
	}
	if len(store.markPaid) != 0 {
		t.Error("MarkPaid must not touch another organization's payment")
	}
}

// -----------------------------------------------------------------------
// Cancel
// -----------------------------------------------------------------------

func TestPaymentSvc_Cancel(t *testing.T) {
	dbErr := errors.New("db down")
	tests := []struct {
		name    string
		status  models.PaymentStatus
		id      uint
		setup   func(s *fakePaymentStore)
		wantErr error
	}{
		{name: "pending is cancelled", status: models.PaymentPending, id: 1},
		{name: "not found", status: models.PaymentPending, id: 404, wantErr: ErrPaymentNotFound},
		{name: "paid cannot be cancelled", status: models.PaymentPaid, id: 1, wantErr: ErrInvalidPaymentState},
		{name: "find error", status: models.PaymentPending, id: 1, setup: func(s *fakePaymentStore) { s.findErr = dbErr }, wantErr: dbErr},
		{name: "cancel error", status: models.PaymentPending, id: 1, setup: func(s *fakePaymentStore) { s.cancelErr = dbErr }, wantErr: dbErr},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			store := newFakePaymentStore(&models.Payment{ID: 1, OrganizationID: payOrg, AmountAgorot: 1000, Status: tt.status})
			if tt.setup != nil {
				tt.setup(store)
			}
			svc := newTestPaymentSvc(store, &fakeJobFinder{}, ManualGateway{})
			p, err := svc.Cancel(context.Background(), payOrg, tt.id)
			if tt.wantErr != nil {
				if !errors.Is(err, tt.wantErr) {
					t.Fatalf("err = %v, want %v", err, tt.wantErr)
				}
				return
			}
			if err != nil || p.Status != models.PaymentCancelled {
				t.Fatalf("got %+v, %v", p, err)
			}
		})
	}
}

// -----------------------------------------------------------------------
// Refund
// -----------------------------------------------------------------------

func TestPaymentSvc_Refund(t *testing.T) {
	dbErr := errors.New("db down")
	gatewayVia := string(models.CollectedViaGateway)
	directVia := string(models.CollectedViaDirect)
	tests := []struct {
		name         string
		payment      models.Payment
		amount       int64
		setup        func(s *fakePaymentStore, g *fakeGateway)
		wantErr      error
		wantErrSub   string
		wantGateway  bool
		wantStatus   models.PaymentStatus
		wantRefunded int64
	}{
		{
			name:         "direct partial refund is only recorded",
			payment:      models.Payment{Status: models.PaymentPaid, CollectedVia: &directVia, Provider: "fakepay"},
			amount:       4000,
			wantStatus:   models.PaymentPaid,
			wantRefunded: 4000,
		},
		{
			name:         "direct payment with nil collected_via is only recorded",
			payment:      models.Payment{Status: models.PaymentPaid, Provider: "other"},
			amount:       1000,
			wantStatus:   models.PaymentPaid,
			wantRefunded: 1000,
		},
		{
			name:         "gateway full refund goes through the gateway",
			payment:      models.Payment{Status: models.PaymentPaid, CollectedVia: &gatewayVia, Provider: "fakepay"},
			amount:       10000,
			wantGateway:  true,
			wantStatus:   models.PaymentRefunded,
			wantRefunded: 10000,
		},
		{
			name:         "refund up to the remaining amount",
			payment:      models.Payment{Status: models.PaymentPaid, RefundedAgorot: 6000, CollectedVia: &directVia},
			amount:       4000,
			wantStatus:   models.PaymentRefunded,
			wantRefunded: 10000,
		},
		{
			name:    "more than remaining",
			payment: models.Payment{Status: models.PaymentPaid, RefundedAgorot: 6000, CollectedVia: &directVia},
			amount:  4001,
			wantErr: ErrInvalidAmount,
		},
		{name: "zero amount", payment: models.Payment{Status: models.PaymentPaid}, amount: 0, wantErr: ErrInvalidAmount},
		{name: "negative amount", payment: models.Payment{Status: models.PaymentPaid}, amount: -1, wantErr: ErrInvalidAmount},
		{name: "pending cannot be refunded", payment: models.Payment{Status: models.PaymentPending}, amount: 100, wantErr: ErrInvalidPaymentState},
		{name: "already fully refunded", payment: models.Payment{Status: models.PaymentRefunded, RefundedAgorot: 10000}, amount: 100, wantErr: ErrInvalidPaymentState},
		{
			name:       "gateway payment from a provider this server doesn't run",
			payment:    models.Payment{Status: models.PaymentPaid, CollectedVia: &gatewayVia, Provider: "payme"},
			amount:     100,
			wantErrSub: `collected by "payme"`,
		},
		{
			name:       "gateway refund error",
			payment:    models.Payment{Status: models.PaymentPaid, CollectedVia: &gatewayVia, Provider: "fakepay"},
			amount:     100,
			setup:      func(_ *fakePaymentStore, g *fakeGateway) { g.refundErr = errors.New("declined") },
			wantErrSub: "payment provider: declined",
		},
		{
			name:    "state changed concurrently",
			payment: models.Payment{Status: models.PaymentPaid, CollectedVia: &directVia},
			amount:  100,
			setup:   func(s *fakePaymentStore, _ *fakeGateway) { s.refundErr = repository.ErrPaymentStateChanged },
			wantErr: ErrInvalidPaymentState,
		},
		{
			name:    "store error passes through",
			payment: models.Payment{Status: models.PaymentPaid, CollectedVia: &directVia},
			amount:  100,
			setup:   func(s *fakePaymentStore, _ *fakeGateway) { s.refundErr = dbErr },
			wantErr: dbErr,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			p := tt.payment
			p.ID, p.OrganizationID, p.AmountAgorot, p.PlatformFeeBps = 1, payOrg, 10000, 500
			store := newFakePaymentStore(&p)
			gw := &fakeGateway{name: "fakepay"}
			if tt.setup != nil {
				tt.setup(store, gw)
			}
			svc := newTestPaymentSvc(store, &fakeJobFinder{}, gw)
			got, err := svc.Refund(context.Background(), payOrg, 1, tt.amount, "", nil)

			switch {
			case tt.wantErr != nil:
				if !errors.Is(err, tt.wantErr) {
					t.Fatalf("err = %v, want %v", err, tt.wantErr)
				}
			case tt.wantErrSub != "":
				if err == nil || !strings.Contains(err.Error(), tt.wantErrSub) {
					t.Fatalf("err = %v, want containing %q", err, tt.wantErrSub)
				}
			default:
				if err != nil {
					t.Fatalf("unexpected err: %v", err)
				}
				if got.Status != tt.wantStatus || got.RefundedAgorot != tt.wantRefunded {
					t.Errorf("status/refunded = %s/%d, want %s/%d", got.Status, got.RefundedAgorot, tt.wantStatus, tt.wantRefunded)
				}
			}
			if (len(gw.refundedOf) > 0) != tt.wantGateway && tt.wantErrSub == "" {
				t.Errorf("gateway refund called = %v, want %v", gw.refundedOf, tt.wantGateway)
			}
			if tt.wantErrSub != "" && len(store.refunds) != 0 {
				t.Error("refund must not be recorded when the gateway step fails")
			}
		})
	}
}

func TestPaymentSvc_Refund_NotFound(t *testing.T) {
	svc := newTestPaymentSvc(newFakePaymentStore(), &fakeJobFinder{}, ManualGateway{})
	if _, err := svc.Refund(context.Background(), payOrg, 1, 100, "", nil); !errors.Is(err, ErrPaymentNotFound) {
		t.Fatalf("err = %v, want ErrPaymentNotFound", err)
	}
}

func TestPaymentSvc_Refund_Idempotency(t *testing.T) {
	dbErr := errors.New("db down")
	gatewayVia := string(models.CollectedViaGateway)
	userID := uint(42)
	tests := []struct {
		name         string
		payment      models.Payment
		priorKeys    map[string]int64 // refunds already recorded under a key
		key          string
		amount       int64
		setup        func(s *fakePaymentStore)
		wantErr      error
		wantRefunds  int // AddRefund calls
		wantGateway  int
		wantFind     bool // FindRefundByKey called
		wantStatus   models.PaymentStatus
		wantRefunded int64
	}{
		{
			name:    "new key is looked up, then refunded and recorded with the key",
			payment: models.Payment{Status: models.PaymentPaid, CollectedVia: &gatewayVia, Provider: "fakepay"},
			key:     "k1", amount: 3000,
			wantRefunds: 1, wantGateway: 1, wantFind: true,
			wantStatus: models.PaymentPaid, wantRefunded: 3000,
		},
		{
			name:      "same key and amount replays without the gateway or a new refund",
			payment:   models.Payment{Status: models.PaymentPaid, RefundedAgorot: 3000, CollectedVia: &gatewayVia, Provider: "fakepay"},
			priorKeys: map[string]int64{"k1": 3000},
			key:       "k1", amount: 3000,
			wantFind:   true,
			wantStatus: models.PaymentPaid, wantRefunded: 3000,
		},
		{
			name:      "replay works after the payment became fully refunded",
			payment:   models.Payment{Status: models.PaymentRefunded, RefundedAgorot: 10000, CollectedVia: &gatewayVia, Provider: "fakepay"},
			priorKeys: map[string]int64{"k1": 10000},
			key:       "k1", amount: 10000,
			wantFind:   true,
			wantStatus: models.PaymentRefunded, wantRefunded: 10000,
		},
		{
			name:      "same key with a different amount is rejected",
			payment:   models.Payment{Status: models.PaymentPaid, RefundedAgorot: 3000, CollectedVia: &gatewayVia, Provider: "fakepay"},
			priorKeys: map[string]int64{"k1": 3000},
			key:       "k1", amount: 2000,
			wantErr: ErrIdempotencyKeyReused, wantFind: true,
		},
		{
			name:      "a different key is a new refund",
			payment:   models.Payment{Status: models.PaymentPaid, RefundedAgorot: 3000, CollectedVia: &gatewayVia, Provider: "fakepay"},
			priorKeys: map[string]int64{"k1": 3000},
			key:       "k2", amount: 3000,
			wantRefunds: 1, wantGateway: 1, wantFind: true,
			wantStatus: models.PaymentPaid, wantRefunded: 6000,
		},
		{
			name:    "lookup store error is returned before refunding",
			payment: models.Payment{Status: models.PaymentPaid, CollectedVia: &gatewayVia, Provider: "fakepay"},
			key:     "k1", amount: 100,
			setup:   func(s *fakePaymentStore) { s.findRefundErr = dbErr },
			wantErr: dbErr, wantFind: true,
		},
		{
			name:    "a new key still enforces the payment state",
			payment: models.Payment{Status: models.PaymentRefunded, RefundedAgorot: 10000},
			key:     "k1", amount: 100,
			wantErr: ErrInvalidPaymentState, wantFind: true,
		},
		{
			name:    "without a key nothing is looked up",
			payment: models.Payment{Status: models.PaymentPaid},
			key:     "", amount: 100,
			wantRefunds: 1,
			wantStatus:  models.PaymentPaid, wantRefunded: 100,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			p := tt.payment
			p.ID, p.OrganizationID, p.AmountAgorot, p.PlatformFeeBps = 1, payOrg, 10000, 500
			store := newFakePaymentStore(&p)
			store.refundKeys = tt.priorKeys
			if tt.setup != nil {
				tt.setup(store)
			}
			gw := &fakeGateway{name: "fakepay"}
			svc := newTestPaymentSvc(store, &fakeJobFinder{}, gw)

			got, err := svc.Refund(context.Background(), payOrg, 1, tt.amount, tt.key, &userID)
			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("err = %v, want %v", err, tt.wantErr)
			}
			if len(store.refunds) != tt.wantRefunds {
				t.Errorf("AddRefund calls = %d, want %d", len(store.refunds), tt.wantRefunds)
			}
			if len(gw.refundedOf) != tt.wantGateway {
				t.Errorf("gateway refunds = %v, want %d", gw.refundedOf, tt.wantGateway)
			}
			if (len(store.findRefundCalls) > 0) != tt.wantFind {
				t.Errorf("FindRefundByKey calls = %+v, want called=%v", store.findRefundCalls, tt.wantFind)
			}
			for _, c := range store.findRefundCalls {
				if c.paymentID != 1 || *c.key != tt.key {
					t.Errorf("FindRefundByKey(%d, %q), want (1, %q)", c.paymentID, *c.key, tt.key)
				}
			}
			for _, a := range store.refundArgs {
				if tt.key == "" && a.key != nil {
					t.Errorf("no key should be stored as nil, got %q", *a.key)
				}
				if tt.key != "" && (a.key == nil || *a.key != tt.key) {
					t.Errorf("stored key = %v, want %q", a.key, tt.key)
				}
				if a.createdBy == nil || *a.createdBy != userID {
					t.Errorf("created_by = %v, want %d", a.createdBy, userID)
				}
			}
			if tt.wantErr != nil {
				if got != nil {
					t.Errorf("payment = %+v, want nil on error", got)
				}
				return
			}
			if got.Status != tt.wantStatus || got.RefundedAgorot != tt.wantRefunded {
				t.Errorf("status/refunded = %s/%d, want %s/%d", got.Status, got.RefundedAgorot, tt.wantStatus, tt.wantRefunded)
			}
		})
	}
}

func TestPaymentSvc_Refund_RetryIsAppliedOnce(t *testing.T) {
	direct := string(models.CollectedViaDirect)
	store := newFakePaymentStore(&models.Payment{
		ID: 1, OrganizationID: payOrg, AmountAgorot: 10000, PlatformFeeBps: 500, Status: models.PaymentPaid, CollectedVia: &direct,
	})
	svc := newTestPaymentSvc(store, &fakeJobFinder{}, ManualGateway{})
	for i := 0; i < 3; i++ {
		got, err := svc.Refund(context.Background(), payOrg, 1, 2500, "double-click", nil)
		if err != nil {
			t.Fatalf("attempt %d: %v", i+1, err)
		}
		if got.RefundedAgorot != 2500 {
			t.Fatalf("attempt %d: refunded = %d, want 2500", i+1, got.RefundedAgorot)
		}
	}
	if len(store.refunds) != 1 {
		t.Errorf("refunds recorded = %v, want exactly one", store.refunds)
	}
}

func TestPaymentSvc_Refund_KeyOnOtherOrganizationsPayment(t *testing.T) {
	// The payment lookup is scoped first, so a key can't be probed across organizations.
	store := newFakePaymentStore(&models.Payment{ID: 1, OrganizationID: 99, AmountAgorot: 10000, Status: models.PaymentPaid})
	store.refundKeys = map[string]int64{"k1": 100}
	svc := newTestPaymentSvc(store, &fakeJobFinder{}, ManualGateway{})
	if _, err := svc.Refund(context.Background(), payOrg, 1, 100, "k1", nil); !errors.Is(err, ErrPaymentNotFound) {
		t.Fatalf("err = %v, want ErrPaymentNotFound", err)
	}
	if len(store.findRefundCalls) != 0 {
		t.Error("refund keys must not be looked up for another organization's payment")
	}
}

// -----------------------------------------------------------------------
// Summary
// -----------------------------------------------------------------------

func TestPaymentSvc_Summary(t *testing.T) {
	gw := string(models.CollectedViaGateway)
	direct := string(models.CollectedViaDirect)
	store := newFakePaymentStore(
		&models.Payment{ID: 1, OrganizationID: payOrg, AmountAgorot: 10000, PlatformFeeBps: 500, Status: models.PaymentPending},
		&models.Payment{ID: 2, OrganizationID: payOrg, AmountAgorot: 2000, PlatformFeeBps: 500, Status: models.PaymentPending},
		// gateway: fee 500 collected
		&models.Payment{ID: 3, OrganizationID: payOrg, AmountAgorot: 10000, PlatformFeeBps: 500, Status: models.PaymentPaid, CollectedVia: &gw},
		// direct, partially refunded: net 6000, fee 300 owed
		&models.Payment{ID: 4, OrganizationID: payOrg, AmountAgorot: 10000, RefundedAgorot: 4000, PlatformFeeBps: 500, Status: models.PaymentPaid, CollectedVia: &direct},
		// nil collected_via counts as owed: fee 100
		&models.Payment{ID: 5, OrganizationID: payOrg, AmountAgorot: 2000, PlatformFeeBps: 500, Status: models.PaymentPaid},
		// fully refunded: counted as paid, no money or fee
		&models.Payment{ID: 6, OrganizationID: payOrg, AmountAgorot: 3000, RefundedAgorot: 3000, PlatformFeeBps: 500, Status: models.PaymentRefunded, CollectedVia: &gw},
		// ignored
		&models.Payment{ID: 7, OrganizationID: payOrg, AmountAgorot: 9999, PlatformFeeBps: 500, Status: models.PaymentFailed},
		&models.Payment{ID: 8, OrganizationID: payOrg, AmountAgorot: 9999, PlatformFeeBps: 500, Status: models.PaymentCancelled},
		&models.Payment{ID: 9, OrganizationID: 99, AmountAgorot: 50000, PlatformFeeBps: 500, Status: models.PaymentPaid},
	)
	svc := newTestPaymentSvc(store, &fakeJobFinder{}, ManualGateway{})
	from := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	to := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)

	sum, err := svc.Summary(context.Background(), payOrg, &from, &to)
	if err != nil {
		t.Fatal(err)
	}
	want := models.PaymentSummary{
		Currency:           "ILS",
		CollectedAgorot:    10000 + 6000 + 2000,
		PlatformFeeAgorot:  500 + 300 + 100,
		FeeCollectedAgorot: 500,
		FeeOwedAgorot:      400,
		ProviderNetAgorot:  9500 + 5700 + 1900,
		PendingAgorot:      12000,
		PendingCount:       2,
		PaidCount:          4,
	}
	if *sum != want {
		t.Errorf("summary =\n %+v\nwant\n %+v", *sum, want)
	}
	f := store.listFilters[0]
	if f.From != &from || f.To != &to || f.JobID != 0 || f.Status != "" {
		t.Errorf("filters = %+v", f)
	}
}

func TestPaymentSvc_Summary_EmptyAndError(t *testing.T) {
	store := newFakePaymentStore()
	svc := newTestPaymentSvc(store, &fakeJobFinder{}, ManualGateway{})
	sum, err := svc.Summary(context.Background(), payOrg, nil, nil)
	if err != nil || *sum != (models.PaymentSummary{Currency: "ILS"}) {
		t.Errorf("empty summary = %+v, %v", sum, err)
	}
	store.listErr = errors.New("db down")
	if _, err := svc.Summary(context.Background(), payOrg, nil, nil); err == nil {
		t.Error("expected list error")
	}
}

// -----------------------------------------------------------------------
// HandleWebhook
// -----------------------------------------------------------------------

func TestPaymentSvc_HandleWebhook(t *testing.T) {
	dbErr := errors.New("db down")
	parseErr := errors.New("bad signature")
	tests := []struct {
		name       string
		provider   string
		status     models.PaymentStatus
		event      *GatewayEvent
		setup      func(s *fakePaymentStore, g *fakeGateway)
		wantErr    error
		wantStatus models.PaymentStatus
		wantEvents int
		check      func(t *testing.T, s *fakePaymentStore)
	}{
		{
			name: "unknown provider", provider: "payme", status: models.PaymentPending,
			event: &GatewayEvent{EventID: "e1", ExternalPaymentID: "ext-1", Type: GatewayEventPaid}, wantErr: ErrUnknownPaymentProvider,
			wantStatus: models.PaymentPending,
		},
		{
			name: "parse error", provider: "fakepay", status: models.PaymentPending,
			setup:   func(_ *fakePaymentStore, g *fakeGateway) { g.parseErr = parseErr },
			wantErr: parseErr, wantStatus: models.PaymentPending,
		},
		{
			name: "paid event marks paid via gateway with method", provider: "fakepay", status: models.PaymentPending,
			event:      &GatewayEvent{EventID: "e1", ExternalPaymentID: "ext-1", Type: GatewayEventPaid, Method: models.MethodBit},
			wantStatus: models.PaymentPaid, wantEvents: 1,
			check: func(t *testing.T, s *fakePaymentStore) {
				c := s.markPaid[0]
				if c.via != models.CollectedViaGateway || c.method == nil || *c.method != "bit" {
					t.Errorf("MarkPaid call = %+v", c)
				}
				if s.events[0].paymentID == nil || *s.events[0].paymentID != 1 || s.events[0].eventType != "paid" || s.events[0].eventID != "e1" || s.events[0].provider != "fakepay" {
					t.Errorf("event = %+v", s.events[0])
				}
			},
		},
		{
			name: "paid event without method passes nil method", provider: "fakepay", status: models.PaymentPending,
			event:      &GatewayEvent{EventID: "e1", ExternalPaymentID: "ext-1", Type: GatewayEventPaid},
			wantStatus: models.PaymentPaid, wantEvents: 1,
			check: func(t *testing.T, s *fakePaymentStore) {
				if s.markPaid[0].method != nil {
					t.Errorf("method = %v, want nil", *s.markPaid[0].method)
				}
			},
		},
		{
			name: "failed event marks failed", provider: "fakepay", status: models.PaymentPending,
			event:      &GatewayEvent{EventID: "e2", ExternalPaymentID: "ext-1", Type: GatewayEventFailed},
			wantStatus: models.PaymentFailed, wantEvents: 1,
		},
		{
			name: "refunded event is recorded only", provider: "fakepay", status: models.PaymentPaid,
			event:      &GatewayEvent{EventID: "e3", ExternalPaymentID: "ext-1", Type: GatewayEventRefunded, AmountAgorot: 500},
			wantStatus: models.PaymentPaid, wantEvents: 1,
			check: func(t *testing.T, s *fakePaymentStore) {
				if len(s.refunds) != 0 || len(s.markPaid) != 0 || len(s.markFailed) != 0 {
					t.Error("refunded webhook must not change the payment")
				}
			},
		},
		{
			name: "redelivery is a no-op", provider: "fakepay", status: models.PaymentPending,
			event:      &GatewayEvent{EventID: "e1", ExternalPaymentID: "ext-1", Type: GatewayEventPaid},
			setup:      func(s *fakePaymentStore, _ *fakeGateway) { s.duplicateEvent = true },
			wantStatus: models.PaymentPending, wantEvents: 1,
			check: func(t *testing.T, s *fakePaymentStore) {
				if len(s.markPaid) != 0 {
					t.Error("redelivered event applied twice")
				}
			},
		},
		{
			name: "unknown payment is recorded and acked", provider: "fakepay", status: models.PaymentPending,
			event:      &GatewayEvent{EventID: "e9", ExternalPaymentID: "nope", Type: GatewayEventPaid},
			wantStatus: models.PaymentPending, wantEvents: 1,
			check: func(t *testing.T, s *fakePaymentStore) {
				if s.events[0].paymentID != nil {
					t.Error("unknown payment event should have nil payment id")
				}
				if len(s.markPaid) != 0 {
					t.Error("nothing to mark paid")
				}
			},
		},
		{
			name: "paid after manual cancel is swallowed", provider: "fakepay", status: models.PaymentCancelled,
			event:      &GatewayEvent{EventID: "e1", ExternalPaymentID: "ext-1", Type: GatewayEventPaid},
			wantStatus: models.PaymentCancelled, wantEvents: 1,
		},
		{
			name: "lookup error", provider: "fakepay", status: models.PaymentPending,
			event:   &GatewayEvent{EventID: "e1", ExternalPaymentID: "ext-1", Type: GatewayEventPaid},
			setup:   func(s *fakePaymentStore, _ *fakeGateway) { s.findByExternalErr = dbErr },
			wantErr: dbErr, wantStatus: models.PaymentPending,
		},
		{
			name: "record event error", provider: "fakepay", status: models.PaymentPending,
			event:   &GatewayEvent{EventID: "e1", ExternalPaymentID: "ext-1", Type: GatewayEventPaid},
			setup:   func(s *fakePaymentStore, _ *fakeGateway) { s.evErr = dbErr },
			wantErr: dbErr, wantStatus: models.PaymentPending,
		},
		{
			// The event must not stay recorded, or the gateway's redelivery would be ignored as a
			// duplicate and the payment would stay pending although the customer paid.
			name: "mark paid store error is returned and the event rolled back, so the retry applies", provider: "fakepay", status: models.PaymentPending,
			event:   &GatewayEvent{EventID: "e1", ExternalPaymentID: "ext-1", Type: GatewayEventPaid},
			setup:   func(s *fakePaymentStore, _ *fakeGateway) { s.markPaidErr = dbErr },
			wantErr: dbErr, wantStatus: models.PaymentPending, wantEvents: 0,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			store := newFakePaymentStore(&models.Payment{
				ID: 1, OrganizationID: payOrg, AmountAgorot: 1000, Status: tt.status,
				Provider: "fakepay", ExternalID: payStr("ext-1"),
			})
			gw := &fakeGateway{name: "fakepay", event: tt.event}
			if tt.setup != nil {
				tt.setup(store, gw)
			}
			svc := newTestPaymentSvc(store, &fakeJobFinder{}, gw)
			err := svc.HandleWebhook(context.Background(), tt.provider, http.Header{}, []byte(`{}`))
			if tt.wantErr != nil {
				if !errors.Is(err, tt.wantErr) {
					t.Fatalf("err = %v, want %v", err, tt.wantErr)
				}
			} else if err != nil {
				t.Fatalf("unexpected err: %v", err)
			}
			if got := store.payments[1].Status; got != tt.wantStatus {
				t.Errorf("status = %s, want %s", got, tt.wantStatus)
			}
			if len(store.events) != tt.wantEvents {
				t.Errorf("events recorded = %d, want %d", len(store.events), tt.wantEvents)
			}
			if tt.check != nil {
				tt.check(t, store)
			}
		})
	}
}

func TestPaymentSvc_HandleWebhook_BuildsOneRecord(t *testing.T) {
	tests := []struct {
		name       string
		event      GatewayEvent
		wantAction repository.WebhookAction
		wantMethod *string
		wantKnown  bool
	}{
		{name: "paid with method", event: GatewayEvent{EventID: "e1", ExternalPaymentID: "ext-1", Type: GatewayEventPaid, Method: models.MethodBit, Payload: []byte(`{"a":1}`)},
			wantAction: repository.WebhookMarkPaid, wantMethod: payStr("bit"), wantKnown: true},
		{name: "failed", event: GatewayEvent{EventID: "e2", ExternalPaymentID: "ext-1", Type: GatewayEventFailed},
			wantAction: repository.WebhookMarkFailed, wantKnown: true},
		{name: "refunded is record-only", event: GatewayEvent{EventID: "e3", ExternalPaymentID: "ext-1", Type: GatewayEventRefunded},
			wantAction: repository.WebhookRecordOnly, wantKnown: true},
		{name: "unknown payment has nil payment id", event: GatewayEvent{EventID: "e4", ExternalPaymentID: "nope", Type: GatewayEventPaid},
			wantAction: repository.WebhookMarkPaid},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			store := newFakePaymentStore(&models.Payment{
				ID: 1, OrganizationID: payOrg, AmountAgorot: 1000, Status: models.PaymentPending,
				Provider: "fakepay", ExternalID: payStr("ext-1"),
			})
			ev := tt.event
			svc := newTestPaymentSvc(store, &fakeJobFinder{}, &fakeGateway{name: "fakepay", event: &ev})
			if err := svc.HandleWebhook(context.Background(), "fakepay", http.Header{}, nil); err != nil {
				t.Fatal(err)
			}
			if len(store.webhooks) != 1 {
				t.Fatalf("ApplyWebhook calls = %d, want 1", len(store.webhooks))
			}
			w := store.webhooks[0]
			if w.Action != tt.wantAction || w.Provider != "fakepay" || w.EventID != ev.EventID || w.EventType != string(ev.Type) {
				t.Errorf("record = %+v", w)
			}
			if string(w.Payload) != string(ev.Payload) {
				t.Errorf("payload = %q, want %q", w.Payload, ev.Payload)
			}
			if !w.At.Equal(time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)) {
				t.Errorf("at = %v, want the service clock", w.At)
			}
			if (w.Method == nil) != (tt.wantMethod == nil) || (w.Method != nil && *w.Method != *tt.wantMethod) {
				t.Errorf("method = %v, want %v", w.Method, tt.wantMethod)
			}
			if tt.wantKnown != (w.PaymentID != nil) || (w.PaymentID != nil && *w.PaymentID != 1) {
				t.Errorf("payment id = %v, want known=%v", w.PaymentID, tt.wantKnown)
			}
		})
	}
}

func TestPaymentSvc_HandleWebhook_ManualGatewayUnsupported(t *testing.T) {
	svc := newTestPaymentSvc(newFakePaymentStore(), &fakeJobFinder{}, ManualGateway{})
	if err := svc.HandleWebhook(context.Background(), "manual", nil, nil); !errors.Is(err, ErrWebhooksUnsupported) {
		t.Errorf("err = %v, want ErrWebhooksUnsupported", err)
	}
}
