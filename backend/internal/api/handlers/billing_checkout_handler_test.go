package handlers

import (
	"bytes"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/ireuven89/routewise/internal/models"
	"github.com/ireuven89/routewise/internal/service"
)

// newCheckoutRouter mounts the "Pay now" routes behind the same context stub newBillingRouter
// uses (organization_id, organization_user_id, user_email).
func newCheckoutRouter(svc *mockBillingService) *gin.Engine {
	h := NewBillingHandler(svc, nil)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set("organization_id", owner.orgID)
		c.Set("organization_user_id", owner.userID)
		c.Set("user_email", billingAdminEmail)
		c.Next()
	})
	r.POST("/payments/fees/statements/:id/checkout", h.StartCheckout)
	r.POST("/public/billing/webhooks/:provider", h.CheckoutWebhook)
	return r
}

// -----------------------------------------------------------------------
// StartCheckout
// -----------------------------------------------------------------------

func TestBillingHandler_StartCheckout_Success(t *testing.T) {
	var gotOrg, gotStatement uint
	var gotCreatedBy *uint
	var gotEmail string
	url := "https://pay.example.com/c/abc"
	svc := &mockBillingService{
		StartCheckoutFunc: func(orgID, statementID uint, createdBy *uint, payerEmail string) (*models.FeeCheckout, error) {
			gotOrg, gotStatement, gotCreatedBy, gotEmail = orgID, statementID, createdBy, payerEmail
			ext := "ext-secret"
			return &models.FeeCheckout{
				ID: 9, StatementID: statementID, OrganizationID: orgID, Provider: "fake",
				ExternalID: &ext, CheckoutURL: &url, AmountAgorot: 1500, Currency: "ILS",
				Status: models.FeeCheckoutPending, CreatedBy: createdBy,
				CreatedAt: time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC),
			}, nil
		},
	}
	w := doRequest(newCheckoutRouter(svc), http.MethodPost, "/payments/fees/statements/4/checkout", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("code = %d, want 200 (%s)", w.Code, w.Body.String())
	}
	if gotOrg != owner.orgID || gotStatement != 4 {
		t.Errorf("org/statement = %d/%d, want %d/4", gotOrg, gotStatement, owner.orgID)
	}
	if gotCreatedBy == nil || *gotCreatedBy != owner.userID {
		t.Errorf("createdBy = %v, want %d", gotCreatedBy, owner.userID)
	}
	if gotEmail != billingAdminEmail {
		t.Errorf("payer email = %q, want %q", gotEmail, billingAdminEmail)
	}
	body := decodeBody(t, w)
	if body["checkout_url"] != url {
		t.Errorf("checkout_url = %v, want %q", body["checkout_url"], url)
	}
	if body["status"] != "pending" || body["amount_agorot"] != float64(1500) || body["statement_id"] != float64(4) {
		t.Errorf("body = %v", body)
	}
	// The provider's id and the creating user are internal.
	if _, ok := body["external_id"]; ok {
		t.Errorf("external_id must not be exposed: %v", body)
	}
	if _, ok := body["created_by"]; ok {
		t.Errorf("created_by must not be exposed: %v", body)
	}
}

func TestBillingHandler_StartCheckout_InvalidID(t *testing.T) {
	r := newCheckoutRouter(&mockBillingService{}) // any service call would panic
	for _, path := range []string{
		"/payments/fees/statements/x/checkout",
		"/payments/fees/statements/-1/checkout",
		"/payments/fees/statements/1.5/checkout",
	} {
		t.Run(path, func(t *testing.T) {
			w := doRequest(r, http.MethodPost, path, nil)
			if w.Code != http.StatusBadRequest || decodeBody(t, w)["error"] != "Invalid statement ID" {
				t.Errorf("code=%d body=%s", w.Code, w.Body.String())
			}
		})
	}
}

func TestBillingHandler_StartCheckout_Errors(t *testing.T) {
	tests := []struct {
		name     string
		err      error
		wantCode int
		wantMsg  string
	}{
		{"not found", service.ErrFeeStatementNotFound, http.StatusNotFound, "Fee statement not found"},
		{"already paid", service.ErrFeeStatementAlreadyPaid, http.StatusConflict, "Fee statement is already paid"},
		{"wrapped already paid", fmt.Errorf("checkout: %w", service.ErrFeeStatementAlreadyPaid), http.StatusConflict, "Fee statement is already paid"},
		{"online payment unavailable", service.ErrOnlinePaymentUnavailable, http.StatusServiceUnavailable, "Online payment isn't available"},
		{"wrapped unavailable", fmt.Errorf("x: %w", service.ErrOnlinePaymentUnavailable), http.StatusServiceUnavailable, "Online payment isn't available"},
		{"other error", errors.New("gateway exploded"), http.StatusInternalServerError, "Billing request failed"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc := &mockBillingService{
				StartCheckoutFunc: func(uint, uint, *uint, string) (*models.FeeCheckout, error) { return nil, tt.err },
			}
			w := doRequest(newCheckoutRouter(svc), http.MethodPost, "/payments/fees/statements/4/checkout", nil)
			if w.Code != tt.wantCode {
				t.Fatalf("code = %d, want %d (%s)", w.Code, tt.wantCode, w.Body.String())
			}
			if got := decodeBody(t, w)["error"]; got != tt.wantMsg {
				t.Errorf("error = %v, want %q", got, tt.wantMsg)
			}
		})
	}
}

// -----------------------------------------------------------------------
// CheckoutWebhook
// -----------------------------------------------------------------------

func TestBillingHandler_CheckoutWebhook_PassesProviderHeadersAndBody(t *testing.T) {
	var gotProvider string
	var gotHeader http.Header
	var gotBody []byte
	svc := &mockBillingService{
		CheckoutWebhookFunc: func(provider string, header http.Header, body []byte) error {
			gotProvider, gotHeader, gotBody = provider, header, body
			return nil
		},
	}
	payload := []byte(`{"event":"checkout.paid","id":"evt_1"}`)
	req := httptest.NewRequest(http.MethodPost, "/public/billing/webhooks/fakepay", bytes.NewReader(payload))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Signature", "sig-123")
	w := httptest.NewRecorder()
	newCheckoutRouter(svc).ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("code = %d, want 200 (%s)", w.Code, w.Body.String())
	}
	if decodeBody(t, w)["received"] != true {
		t.Errorf("body = %s", w.Body.String())
	}
	if gotProvider != "fakepay" {
		t.Errorf("provider = %q, want fakepay", gotProvider)
	}
	if !bytes.Equal(gotBody, payload) {
		t.Errorf("body = %q, want %q", gotBody, payload)
	}
	if gotHeader.Get("X-Signature") != "sig-123" {
		t.Errorf("signature header not passed through: %v", gotHeader)
	}
}

func TestBillingHandler_CheckoutWebhook_EmptyBody(t *testing.T) {
	var called bool
	var gotBody []byte
	svc := &mockBillingService{
		CheckoutWebhookFunc: func(_ string, _ http.Header, body []byte) error {
			called, gotBody = true, body
			return nil
		},
	}
	w := doRequest(newCheckoutRouter(svc), http.MethodPost, "/public/billing/webhooks/fakepay", nil)
	if w.Code != http.StatusOK || !called || len(gotBody) != 0 {
		t.Errorf("code=%d called=%v body=%q", w.Code, called, gotBody)
	}
}

func TestBillingHandler_CheckoutWebhook_BodyIsCapped(t *testing.T) {
	var gotLen int
	svc := &mockBillingService{
		CheckoutWebhookFunc: func(_ string, _ http.Header, body []byte) error {
			gotLen = len(body)
			return nil
		},
	}
	big := bytes.Repeat([]byte("a"), maxWebhookBody+100)
	w := doRequest(newCheckoutRouter(svc), http.MethodPost, "/public/billing/webhooks/fakepay", big)
	if w.Code != http.StatusOK || gotLen != maxWebhookBody {
		t.Errorf("code=%d bodyLen=%d, want 200 and %d", w.Code, gotLen, maxWebhookBody)
	}
}

func TestBillingHandler_CheckoutWebhook_Errors(t *testing.T) {
	tests := []struct {
		name     string
		err      error
		wantCode int
		wantMsg  string
	}{
		{"unknown provider", service.ErrUnknownFeeCheckoutProvider, http.StatusNotFound, "Unknown payment provider"},
		{"wrapped unknown provider", fmt.Errorf("webhook: %w", service.ErrUnknownFeeCheckoutProvider), http.StatusNotFound, "Unknown payment provider"},
		// Anything else is a 5xx so the provider retries.
		{"other error", errors.New("db down"), http.StatusInternalServerError, "Failed to process webhook"},
		{"statement not found is still a retryable 500", service.ErrFeeStatementNotFound, http.StatusInternalServerError, "Failed to process webhook"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc := &mockBillingService{
				CheckoutWebhookFunc: func(string, http.Header, []byte) error { return tt.err },
			}
			w := doRequest(newCheckoutRouter(svc), http.MethodPost, "/public/billing/webhooks/nope", []byte(`{}`))
			if w.Code != tt.wantCode {
				t.Fatalf("code = %d, want %d (%s)", w.Code, tt.wantCode, w.Body.String())
			}
			if got := decodeBody(t, w)["error"]; got != tt.wantMsg {
				t.Errorf("error = %v, want %q", got, tt.wantMsg)
			}
		})
	}
}
