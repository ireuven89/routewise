package handlers

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/ireuven89/routewise/internal/models"
	"github.com/ireuven89/routewise/internal/repository"
	"github.com/ireuven89/routewise/internal/service"
)

// mockPaymentService implements service.PaymentService with func fields; a nil field panics,
// so each test only wires what it expects to be called.
type mockPaymentService struct {
	RequestPaymentFunc func(orgID, jobID uint, createdBy *uint, amount *int64) (*models.Payment, error)
	GetFunc            func(orgID, id uint) (*models.Payment, error)
	ListFunc           func(orgID uint, f repository.PaymentFilters) ([]*models.Payment, error)
	SummaryFunc        func(orgID uint, from, to *time.Time) (*models.PaymentSummary, error)
	MarkPaidFunc       func(orgID, id uint, method string) (*models.Payment, error)
	CancelFunc         func(orgID, id uint) (*models.Payment, error)
	RefundFunc         func(orgID, id uint, amount int64, key string, createdBy *uint) (*models.Payment, error)
	HandleWebhookFunc  func(provider string, header http.Header, body []byte) error
}

func (m *mockPaymentService) RequestPayment(_ context.Context, orgID, jobID uint, createdBy *uint, amount *int64) (*models.Payment, error) {
	return m.RequestPaymentFunc(orgID, jobID, createdBy, amount)
}
func (m *mockPaymentService) Get(_ context.Context, orgID, id uint) (*models.Payment, error) {
	return m.GetFunc(orgID, id)
}
func (m *mockPaymentService) List(_ context.Context, orgID uint, f repository.PaymentFilters) ([]*models.Payment, error) {
	return m.ListFunc(orgID, f)
}
func (m *mockPaymentService) Summary(_ context.Context, orgID uint, from, to *time.Time) (*models.PaymentSummary, error) {
	return m.SummaryFunc(orgID, from, to)
}
func (m *mockPaymentService) MarkPaid(_ context.Context, orgID, id uint, method string) (*models.Payment, error) {
	return m.MarkPaidFunc(orgID, id, method)
}
func (m *mockPaymentService) Cancel(_ context.Context, orgID, id uint) (*models.Payment, error) {
	return m.CancelFunc(orgID, id)
}
func (m *mockPaymentService) Refund(_ context.Context, orgID, id uint, amount int64, key string, createdBy *uint) (*models.Payment, error) {
	return m.RefundFunc(orgID, id, amount, key, createdBy)
}
func (m *mockPaymentService) HandleWebhook(_ context.Context, provider string, header http.Header, body []byte) error {
	return m.HandleWebhookFunc(provider, header, body)
}

func newPaymentRouter(svc *mockPaymentService) *gin.Engine {
	h := NewPaymentHandler(svc)
	r := gin.New()
	r.POST("/public/payments/webhooks/:provider", h.Webhook)
	auth := r.Group("/", func(c *gin.Context) {
		c.Set("organization_id", owner.orgID)
		c.Set("organization_user_id", owner.userID)
		c.Next()
	})
	auth.POST("/jobs/:id/payments", h.RequestForJob)
	auth.GET("/jobs/:id/payments", h.ListForJob)
	auth.GET("/payments", h.List)
	auth.GET("/payments/summary", h.Summary)
	auth.GET("/payments/:id", h.Get)
	auth.POST("/payments/:id/mark-paid", h.MarkPaid)
	auth.POST("/payments/:id/cancel", h.Cancel)
	auth.POST("/payments/:id/refund", h.Refund)
	return r
}

func samplePayment() *models.Payment {
	return &models.Payment{ID: 3, OrganizationID: owner.orgID, JobID: 5, AmountAgorot: 1000, Status: models.PaymentPending}
}

// paymentErrorCases is the service-error -> HTTP mapping shared by every endpoint.
var paymentErrorCases = []struct {
	err      error
	wantCode int
	wantMsg  string
}{
	{service.ErrPaymentNotFound, http.StatusNotFound, "Payment not found"},
	{service.ErrJobNotFound, http.StatusNotFound, "Job not found"},
	{service.ErrInvalidAmount, http.StatusBadRequest, "Invalid amount"},
	{service.ErrInvalidPaymentMethod, http.StatusBadRequest, "Invalid payment method"},
	{service.ErrOpenPaymentExists, http.StatusConflict, "Job already has an open payment"},
	{service.ErrInvalidPaymentState, http.StatusConflict, "Payment status does not allow this"},
	{service.ErrJobNotBillable, http.StatusConflict, "A cancelled job cannot be charged"},
	{fmt.Errorf("wrapped: %w", service.ErrInvalidPaymentState), http.StatusConflict, "Payment status does not allow this"},
	{errors.New("boom"), http.StatusInternalServerError, "Payment request failed"},
}

// -----------------------------------------------------------------------
// POST /jobs/:id/payments
// -----------------------------------------------------------------------

func TestPaymentHandler_RequestForJob(t *testing.T) {
	tests := []struct {
		name       string
		path       string
		body       []byte
		wantCode   int
		wantAmount *int64
		wantCalled bool
	}{
		{name: "no body uses job price", path: "/jobs/5/payments", wantCode: http.StatusCreated, wantCalled: true},
		{name: "explicit amount", path: "/jobs/5/payments", body: []byte(`{"amount_agorot":2500}`), wantCode: http.StatusCreated, wantAmount: ptrInt64(2500), wantCalled: true},
		{name: "empty object body", path: "/jobs/5/payments", body: []byte(`{}`), wantCode: http.StatusCreated, wantCalled: true},
		{name: "malformed body", path: "/jobs/5/payments", body: []byte(`{"amount_agorot":"x"}`), wantCode: http.StatusBadRequest},
		{name: "invalid job id", path: "/jobs/abc/payments", wantCode: http.StatusBadRequest},
		{name: "negative job id", path: "/jobs/-1/payments", wantCode: http.StatusBadRequest},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			called := false
			svc := &mockPaymentService{RequestPaymentFunc: func(orgID, jobID uint, createdBy *uint, amount *int64) (*models.Payment, error) {
				called = true
				if orgID != owner.orgID || jobID != 5 || createdBy == nil || *createdBy != owner.userID {
					t.Errorf("args org=%d job=%d createdBy=%v", orgID, jobID, createdBy)
				}
				if (amount == nil) != (tt.wantAmount == nil) || (amount != nil && *amount != *tt.wantAmount) {
					t.Errorf("amount = %v, want %v", amount, tt.wantAmount)
				}
				return samplePayment(), nil
			}}
			w := doRequest(newPaymentRouter(svc), http.MethodPost, tt.path, tt.body)
			if w.Code != tt.wantCode {
				t.Fatalf("code = %d, want %d (%s)", w.Code, tt.wantCode, w.Body.String())
			}
			if called != tt.wantCalled {
				t.Errorf("service called = %v, want %v", called, tt.wantCalled)
			}
			if tt.wantCode == http.StatusCreated && decodeBody(t, w)["id"] != float64(3) {
				t.Errorf("body = %s", w.Body.String())
			}
		})
	}
}

func TestPaymentHandler_RequestForJob_ErrorMapping(t *testing.T) {
	for _, tc := range paymentErrorCases {
		t.Run(tc.err.Error(), func(t *testing.T) {
			svc := &mockPaymentService{RequestPaymentFunc: func(uint, uint, *uint, *int64) (*models.Payment, error) {
				return nil, tc.err
			}}
			w := doRequest(newPaymentRouter(svc), http.MethodPost, "/jobs/5/payments", nil)
			if w.Code != tc.wantCode {
				t.Fatalf("code = %d, want %d", w.Code, tc.wantCode)
			}
			if got := decodeBody(t, w)["error"]; got != tc.wantMsg {
				t.Errorf("error = %v, want %q", got, tc.wantMsg)
			}
		})
	}
}

// -----------------------------------------------------------------------
// Get / MarkPaid / Cancel / Refund share act(): id parsing + error mapping
// -----------------------------------------------------------------------

func TestPaymentHandler_Actions_ErrorMapping(t *testing.T) {
	for _, tc := range paymentErrorCases {
		fail := func() (*models.Payment, error) { return nil, tc.err }
		svc := &mockPaymentService{
			GetFunc:      func(uint, uint) (*models.Payment, error) { return fail() },
			MarkPaidFunc: func(uint, uint, string) (*models.Payment, error) { return fail() },
			CancelFunc:   func(uint, uint) (*models.Payment, error) { return fail() },
			RefundFunc:   func(uint, uint, int64, string, *uint) (*models.Payment, error) { return fail() },
		}
		r := newPaymentRouter(svc)
		for _, req := range []struct {
			method, path string
			body         []byte
		}{
			{http.MethodGet, "/payments/3", nil},
			{http.MethodPost, "/payments/3/mark-paid", []byte(`{"method":"cash"}`)},
			{http.MethodPost, "/payments/3/cancel", nil},
			{http.MethodPost, "/payments/3/refund", []byte(`{"amount_agorot":100}`)},
		} {
			t.Run(req.path+"/"+tc.err.Error(), func(t *testing.T) {
				w := doRequest(r, req.method, req.path, req.body)
				if w.Code != tc.wantCode {
					t.Fatalf("code = %d, want %d", w.Code, tc.wantCode)
				}
				if got := decodeBody(t, w)["error"]; got != tc.wantMsg {
					t.Errorf("error = %v, want %q", got, tc.wantMsg)
				}
			})
		}
	}
}

func TestPaymentHandler_Actions_Success(t *testing.T) {
	var gotMethod string
	var gotAmount int64
	svc := &mockPaymentService{
		GetFunc: func(orgID, id uint) (*models.Payment, error) {
			if orgID != owner.orgID || id != 3 {
				t.Errorf("Get(%d, %d)", orgID, id)
			}
			return samplePayment(), nil
		},
		MarkPaidFunc: func(_, id uint, method string) (*models.Payment, error) {
			gotMethod = method
			return samplePayment(), nil
		},
		CancelFunc: func(_, id uint) (*models.Payment, error) { return samplePayment(), nil },
		RefundFunc: func(_, id uint, amount int64, _ string, _ *uint) (*models.Payment, error) {
			gotAmount = amount
			return samplePayment(), nil
		},
	}
	r := newPaymentRouter(svc)
	for _, req := range []struct {
		method, path string
		body         []byte
	}{
		{http.MethodGet, "/payments/3", nil},
		{http.MethodPost, "/payments/3/mark-paid", []byte(`{"method":"bit"}`)},
		{http.MethodPost, "/payments/3/cancel", nil},
		{http.MethodPost, "/payments/3/refund", []byte(`{"amount_agorot":700}`)},
	} {
		w := doRequest(r, req.method, req.path, req.body)
		if w.Code != http.StatusOK {
			t.Errorf("%s %s: code = %d (%s)", req.method, req.path, w.Code, w.Body.String())
		}
	}
	if gotMethod != "bit" || gotAmount != 700 {
		t.Errorf("method=%q amount=%d", gotMethod, gotAmount)
	}
}

func TestPaymentHandler_Actions_BadInput(t *testing.T) {
	// No service funcs wired: any call would panic.
	r := newPaymentRouter(&mockPaymentService{})
	tests := []struct {
		name, method, path string
		body               []byte
		wantMsg            string
	}{
		{"get invalid id", http.MethodGet, "/payments/x", nil, "Invalid payment ID"},
		{"cancel invalid id", http.MethodPost, "/payments/0x1/cancel", nil, "Invalid payment ID"},
		{"mark paid invalid id", http.MethodPost, "/payments/x/mark-paid", []byte(`{"method":"cash"}`), "Invalid payment ID"},
		{"refund invalid id", http.MethodPost, "/payments/x/refund", []byte(`{"amount_agorot":1}`), "Invalid payment ID"},
		{"mark paid missing method", http.MethodPost, "/payments/3/mark-paid", []byte(`{}`), "method is required"},
		{"mark paid no body", http.MethodPost, "/payments/3/mark-paid", nil, "method is required"},
		{"refund missing amount", http.MethodPost, "/payments/3/refund", []byte(`{}`), "amount_agorot is required"},
		{"refund zero amount", http.MethodPost, "/payments/3/refund", []byte(`{"amount_agorot":0}`), "amount_agorot is required"},
		{"refund non-numeric", http.MethodPost, "/payments/3/refund", []byte(`{"amount_agorot":"5"}`), "amount_agorot is required"},
		{"list for job invalid id", http.MethodGet, "/jobs/x/payments", nil, "Invalid job ID"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			w := doRequest(r, tt.method, tt.path, tt.body)
			if w.Code != http.StatusBadRequest {
				t.Fatalf("code = %d, want 400 (%s)", w.Code, w.Body.String())
			}
			if got := decodeBody(t, w)["error"]; got != tt.wantMsg {
				t.Errorf("error = %v, want %q", got, tt.wantMsg)
			}
		})
	}
}

// -----------------------------------------------------------------------
// GET /jobs/:id/payments, GET /payments, GET /payments/summary
// -----------------------------------------------------------------------

func TestPaymentHandler_ListForJob(t *testing.T) {
	svc := &mockPaymentService{ListFunc: func(orgID uint, f repository.PaymentFilters) ([]*models.Payment, error) {
		if orgID != owner.orgID || f.JobID != 5 || f.Status != "" || f.From != nil || f.To != nil {
			t.Errorf("List(%d, %+v)", orgID, f)
		}
		return []*models.Payment{samplePayment()}, nil
	}}
	w := doRequest(newPaymentRouter(svc), http.MethodGet, "/jobs/5/payments", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("code = %d", w.Code)
	}

	svc.ListFunc = func(uint, repository.PaymentFilters) ([]*models.Payment, error) { return nil, errors.New("boom") }
	if w := doRequest(newPaymentRouter(svc), http.MethodGet, "/jobs/5/payments", nil); w.Code != http.StatusInternalServerError {
		t.Errorf("error code = %d, want 500", w.Code)
	}
}

func TestPaymentHandler_DateRange(t *testing.T) {
	il, err := time.LoadLocation("Asia/Jerusalem")
	if err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name     string
		query    string
		wantCode int
		wantMsg  string
		wantFrom *time.Time
		wantTo   *time.Time
	}{
		{name: "no dates", query: "", wantCode: http.StatusOK},
		{
			name: "from and inclusive to", query: "?from=2026-12-01&to=2026-12-31", wantCode: http.StatusOK,
			wantFrom: ptrTime(time.Date(2026, 12, 1, 0, 0, 0, 0, il)),
			wantTo:   ptrTime(time.Date(2027, 1, 1, 0, 0, 0, 0, il)),
		},
		{
			// Israel winter time is UTC+2: midnight Dec 1 local is 22:00 UTC Nov 30.
			name: "from is Israel midnight", query: "?from=2026-12-01", wantCode: http.StatusOK,
			wantFrom: ptrTime(time.Date(2026, 11, 30, 22, 0, 0, 0, time.UTC)),
		},
		{
			// DST ends on Oct 25 2026 in Israel; the next midnight must still be local midnight.
			name: "to across DST change", query: "?to=2026-10-24", wantCode: http.StatusOK,
			wantTo: ptrTime(time.Date(2026, 10, 25, 0, 0, 0, 0, il)),
		},
		{name: "bad from", query: "?from=01-12-2026", wantCode: http.StatusBadRequest, wantMsg: "from must be YYYY-MM-DD"},
		{name: "bad to", query: "?to=2026-13-01", wantCode: http.StatusBadRequest, wantMsg: "to must be YYYY-MM-DD"},
		{name: "datetime is rejected", query: "?from=2026-12-01T00:00:00Z", wantCode: http.StatusBadRequest, wantMsg: "from must be YYYY-MM-DD"},
	}
	for _, endpoint := range []string{"/payments", "/payments/summary"} {
		for _, tt := range tests {
			t.Run(endpoint+"/"+tt.name, func(t *testing.T) {
				check := func(from, to *time.Time) {
					if !sameTime(from, tt.wantFrom) || !sameTime(to, tt.wantTo) {
						t.Errorf("range = %v..%v, want %v..%v", from, to, tt.wantFrom, tt.wantTo)
					}
				}
				svc := &mockPaymentService{
					ListFunc: func(_ uint, f repository.PaymentFilters) ([]*models.Payment, error) {
						check(f.From, f.To)
						return []*models.Payment{}, nil
					},
					SummaryFunc: func(_ uint, from, to *time.Time) (*models.PaymentSummary, error) {
						check(from, to)
						return &models.PaymentSummary{Currency: "ILS"}, nil
					},
				}
				w := doRequest(newPaymentRouter(svc), http.MethodGet, endpoint+tt.query, nil)
				if w.Code != tt.wantCode {
					t.Fatalf("code = %d, want %d (%s)", w.Code, tt.wantCode, w.Body.String())
				}
				if tt.wantMsg != "" {
					if got := decodeBody(t, w)["error"]; got != tt.wantMsg {
						t.Errorf("error = %v, want %q", got, tt.wantMsg)
					}
				}
			})
		}
	}
}

func TestPaymentHandler_List_StatusFilterAndError(t *testing.T) {
	svc := &mockPaymentService{ListFunc: func(orgID uint, f repository.PaymentFilters) ([]*models.Payment, error) {
		if orgID != owner.orgID || f.Status != models.PaymentPaid || f.JobID != 0 {
			t.Errorf("List(%d, %+v)", orgID, f)
		}
		return []*models.Payment{}, nil
	}}
	if w := doRequest(newPaymentRouter(svc), http.MethodGet, "/payments?status=paid", nil); w.Code != http.StatusOK {
		t.Fatalf("code = %d", w.Code)
	}
	svc.ListFunc = func(uint, repository.PaymentFilters) ([]*models.Payment, error) { return nil, errors.New("boom") }
	if w := doRequest(newPaymentRouter(svc), http.MethodGet, "/payments", nil); w.Code != http.StatusInternalServerError {
		t.Errorf("code = %d, want 500", w.Code)
	}
}

func TestPaymentHandler_Summary_Body(t *testing.T) {
	svc := &mockPaymentService{SummaryFunc: func(orgID uint, _, _ *time.Time) (*models.PaymentSummary, error) {
		if orgID != owner.orgID {
			t.Errorf("org = %d", orgID)
		}
		return &models.PaymentSummary{Currency: "ILS", FeeOwedAgorot: 250}, nil
	}}
	w := doRequest(newPaymentRouter(svc), http.MethodGet, "/payments/summary", nil)
	if w.Code != http.StatusOK || decodeBody(t, w)["fee_owed_agorot"] != float64(250) {
		t.Fatalf("code=%d body=%s", w.Code, w.Body.String())
	}
	svc.SummaryFunc = func(uint, *time.Time, *time.Time) (*models.PaymentSummary, error) { return nil, errors.New("boom") }
	if w := doRequest(newPaymentRouter(svc), http.MethodGet, "/payments/summary", nil); w.Code != http.StatusInternalServerError {
		t.Errorf("code = %d, want 500", w.Code)
	}
}

// -----------------------------------------------------------------------
// POST /public/payments/webhooks/:provider
// -----------------------------------------------------------------------

func TestPaymentHandler_Webhook(t *testing.T) {
	tests := []struct {
		name     string
		err      error
		wantCode int
	}{
		{"processed", nil, http.StatusOK},
		{"unknown provider", service.ErrUnknownPaymentProvider, http.StatusNotFound},
		{"provider without webhooks", service.ErrWebhooksUnsupported, http.StatusNotFound},
		{"transient failure asks for a retry", errors.New("db down"), http.StatusInternalServerError},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc := &mockPaymentService{HandleWebhookFunc: func(provider string, header http.Header, body []byte) error {
				if provider != "payme" || string(body) != `{"event":"paid"}` || header.Get("X-Signature") != "sig" {
					t.Errorf("provider=%q body=%q sig=%q", provider, body, header.Get("X-Signature"))
				}
				return tt.err
			}}
			req := httptest.NewRequest(http.MethodPost, "/public/payments/webhooks/payme", bytes.NewReader([]byte(`{"event":"paid"}`)))
			req.Header.Set("X-Signature", "sig")
			w := httptest.NewRecorder()
			newPaymentRouter(svc).ServeHTTP(w, req)
			if w.Code != tt.wantCode {
				t.Fatalf("code = %d, want %d (%s)", w.Code, tt.wantCode, w.Body.String())
			}
			if tt.wantCode == http.StatusOK && decodeBody(t, w)["received"] != true {
				t.Errorf("body = %s", w.Body.String())
			}
		})
	}
}

func TestPaymentHandler_Webhook_BodyIsCapped(t *testing.T) {
	var gotLen int
	svc := &mockPaymentService{HandleWebhookFunc: func(_ string, _ http.Header, body []byte) error {
		gotLen = len(body)
		return nil
	}}
	big := bytes.Repeat([]byte("a"), maxWebhookBody+100)
	w := doRequest(newPaymentRouter(svc), http.MethodPost, "/public/payments/webhooks/payme", big)
	if w.Code != http.StatusOK || gotLen != maxWebhookBody {
		t.Errorf("code=%d bodyLen=%d, want 200 and %d", w.Code, gotLen, maxWebhookBody)
	}
}

func ptrInt64(v int64) *int64        { return &v }
func ptrTime(v time.Time) *time.Time { return &v }

func sameTime(a, b *time.Time) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return a.Equal(*b)
}
