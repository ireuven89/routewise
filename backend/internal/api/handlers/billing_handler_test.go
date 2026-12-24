package handlers

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/ireuven89/routewise/internal/models"
	"github.com/ireuven89/routewise/internal/repository"
	"github.com/ireuven89/routewise/internal/service"
)

// mockBillingService implements service.BillingService with func fields; a nil field panics,
// so each test wires only what it expects to be called.
type mockBillingService struct {
	IssueStatementsFunc   func(year int, month time.Month) ([]*models.FeeStatement, error)
	ListStatementsFunc    func(f repository.FeeStatementFilters) ([]*models.FeeStatement, error)
	GetStatementFunc      func(id, orgID uint) (*models.FeeStatement, error)
	MarkStatementPaidFunc func(id uint, reference, by string) (*models.FeeStatement, error)
	OrganizationFeesFunc  func(orgID uint) (*service.OrganizationFees, error)
	UnpaidJobsFunc        func(orgID uint) (*service.UnpaidJobs, error)
	StartCheckoutFunc     func(orgID, statementID uint, createdBy *uint, payerEmail string) (*models.FeeCheckout, error)
	CheckoutWebhookFunc   func(provider string, header http.Header, body []byte) error
}

func (m *mockBillingService) IssueStatements(_ context.Context, year int, month time.Month) ([]*models.FeeStatement, error) {
	return m.IssueStatementsFunc(year, month)
}
func (m *mockBillingService) ListStatements(_ context.Context, f repository.FeeStatementFilters) ([]*models.FeeStatement, error) {
	return m.ListStatementsFunc(f)
}
func (m *mockBillingService) GetStatement(_ context.Context, id, orgID uint) (*models.FeeStatement, error) {
	return m.GetStatementFunc(id, orgID)
}
func (m *mockBillingService) MarkStatementPaid(_ context.Context, id uint, reference, by string) (*models.FeeStatement, error) {
	return m.MarkStatementPaidFunc(id, reference, by)
}
func (m *mockBillingService) OrganizationFees(_ context.Context, orgID uint) (*service.OrganizationFees, error) {
	return m.OrganizationFeesFunc(orgID)
}
func (m *mockBillingService) UnpaidJobs(_ context.Context, orgID uint) (*service.UnpaidJobs, error) {
	return m.UnpaidJobsFunc(orgID)
}
func (m *mockBillingService) StartCheckout(_ context.Context, orgID, statementID uint, createdBy *uint, payerEmail string) (*models.FeeCheckout, error) {
	return m.StartCheckoutFunc(orgID, statementID, createdBy, payerEmail)
}
func (m *mockBillingService) HandleCheckoutWebhook(_ context.Context, provider string, header http.Header, body []byte) error {
	return m.CheckoutWebhookFunc(provider, header, body)
}

const billingAdminEmail = "admin@routewise.co.il"

// newBillingRouter mounts the billing routes behind a stub that sets the context keys
// AuthMiddleware sets (the platform admin guard itself is tested in the middleware package).
func newBillingRouter(svc *mockBillingService) *gin.Engine {
	h := NewBillingHandler(svc, nil)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set("organization_id", owner.orgID)
		c.Set("organization_user_id", owner.userID)
		c.Set("user_email", billingAdminEmail)
		c.Next()
	})
	r.GET("/payments/fees", h.OrganizationFees)
	r.GET("/payments/fees/statements/:id", h.OrganizationStatement)
	r.GET("/payments/unpaid-jobs", h.OrganizationUnpaidJobs)
	r.GET("/admin/fee-statements", h.AdminListStatements)
	r.POST("/admin/fee-statements/issue", h.AdminIssueStatements)
	r.GET("/admin/fee-statements/:id", h.AdminGetStatement)
	r.POST("/admin/fee-statements/:id/mark-paid", h.AdminMarkStatementPaid)
	r.GET("/admin/unpaid-jobs", h.AdminUnpaidJobs)
	return r
}

var billingErrorCases = []struct {
	err      error
	wantCode int
	wantMsg  string
}{
	{service.ErrFeeStatementNotFound, http.StatusNotFound, "Fee statement not found"},
	{fmt.Errorf("wrapped: %w", service.ErrFeeStatementNotFound), http.StatusNotFound, "Fee statement not found"},
	{service.ErrFeeStatementAlreadyPaid, http.StatusConflict, "Fee statement is already paid"},
	{service.ErrPeriodNotOver, http.StatusBadRequest, "Statements can only be issued for a month that has ended"},
	{errors.New("boom"), http.StatusInternalServerError, "Billing request failed"},
}

func TestBillingHandler_ErrorMapping(t *testing.T) {
	for _, tc := range billingErrorCases {
		svc := &mockBillingService{
			IssueStatementsFunc:   func(int, time.Month) ([]*models.FeeStatement, error) { return nil, tc.err },
			ListStatementsFunc:    func(repository.FeeStatementFilters) ([]*models.FeeStatement, error) { return nil, tc.err },
			GetStatementFunc:      func(uint, uint) (*models.FeeStatement, error) { return nil, tc.err },
			MarkStatementPaidFunc: func(uint, string, string) (*models.FeeStatement, error) { return nil, tc.err },
			OrganizationFeesFunc:  func(uint) (*service.OrganizationFees, error) { return nil, tc.err },
			UnpaidJobsFunc:        func(uint) (*service.UnpaidJobs, error) { return nil, tc.err },
		}
		r := newBillingRouter(svc)
		for _, req := range []struct {
			method, path string
			body         []byte
		}{
			{http.MethodGet, "/payments/fees", nil},
			{http.MethodGet, "/payments/fees/statements/4", nil},
			{http.MethodGet, "/payments/unpaid-jobs", nil},
			{http.MethodGet, "/admin/fee-statements", nil},
			{http.MethodPost, "/admin/fee-statements/issue", []byte(`{"month":"2026-11"}`)},
			{http.MethodGet, "/admin/fee-statements/4", nil},
			{http.MethodPost, "/admin/fee-statements/4/mark-paid", nil},
			{http.MethodGet, "/admin/unpaid-jobs", nil},
		} {
			t.Run(req.method+" "+req.path+"/"+tc.err.Error(), func(t *testing.T) {
				w := doRequest(r, req.method, req.path, req.body)
				if w.Code != tc.wantCode {
					t.Fatalf("code = %d, want %d (%s)", w.Code, tc.wantCode, w.Body.String())
				}
				if got := decodeBody(t, w)["error"]; got != tc.wantMsg {
					t.Errorf("error = %v, want %q", got, tc.wantMsg)
				}
			})
		}
	}
}

func TestBillingHandler_OrganizationEndpoints_ScopeByOrganization(t *testing.T) {
	var feesOrg, stmtOrg, stmtID, unpaidOrg uint
	svc := &mockBillingService{
		OrganizationFeesFunc: func(orgID uint) (*service.OrganizationFees, error) {
			feesOrg = orgID
			return &service.OrganizationFees{Currency: "ILS", OpenFeeAgorot: 700, UnbilledFeeAgorot: 50,
				PaymentInstructions: "Bit 050-0000000", Statements: []*models.FeeStatement{}}, nil
		},
		GetStatementFunc: func(id, orgID uint) (*models.FeeStatement, error) {
			stmtID, stmtOrg = id, orgID
			return &models.FeeStatement{ID: id, OrganizationID: orgID, Month: "2026-11"}, nil
		},
		UnpaidJobsFunc: func(orgID uint) (*service.UnpaidJobs, error) {
			unpaidOrg = orgID
			return &service.UnpaidJobs{AfterDays: 7, Jobs: []models.UnpaidCompletedJob{{JobID: 5}}}, nil
		},
	}
	r := newBillingRouter(svc)

	w := doRequest(r, http.MethodGet, "/payments/fees", nil)
	if w.Code != http.StatusOK || feesOrg != owner.orgID {
		t.Fatalf("fees: code=%d org=%d", w.Code, feesOrg)
	}
	body := decodeBody(t, w)
	if body["open_fee_agorot"] != float64(700) || body["unbilled_fee_agorot"] != float64(50) || body["payment_instructions"] != "Bit 050-0000000" {
		t.Errorf("fees body = %v", body)
	}

	w = doRequest(r, http.MethodGet, "/payments/fees/statements/4", nil)
	if w.Code != http.StatusOK || stmtID != 4 || stmtOrg != owner.orgID {
		t.Errorf("statement: code=%d id=%d org=%d", w.Code, stmtID, stmtOrg)
	}

	w = doRequest(r, http.MethodGet, "/payments/unpaid-jobs", nil)
	if w.Code != http.StatusOK || unpaidOrg != owner.orgID {
		t.Fatalf("unpaid: code=%d org=%d", w.Code, unpaidOrg)
	}
	if decodeBody(t, w)["after_days"] != float64(7) {
		t.Errorf("unpaid body = %s", w.Body.String())
	}
}

func TestBillingHandler_AdminEndpoints_SpanOrganizations(t *testing.T) {
	stmtOrg, unpaidOrg := uint(999), uint(999)
	svc := &mockBillingService{
		GetStatementFunc: func(id, orgID uint) (*models.FeeStatement, error) {
			stmtOrg = orgID
			return &models.FeeStatement{ID: id}, nil
		},
		UnpaidJobsFunc: func(orgID uint) (*service.UnpaidJobs, error) {
			unpaidOrg = orgID
			return &service.UnpaidJobs{Jobs: []models.UnpaidCompletedJob{}}, nil
		},
	}
	r := newBillingRouter(svc)
	if w := doRequest(r, http.MethodGet, "/admin/fee-statements/4", nil); w.Code != http.StatusOK || stmtOrg != 0 {
		t.Errorf("admin get: code=%d org=%d, want 200 and org 0", w.Code, stmtOrg)
	}
	if w := doRequest(r, http.MethodGet, "/admin/unpaid-jobs", nil); w.Code != http.StatusOK || unpaidOrg != 0 {
		t.Errorf("admin unpaid: code=%d org=%d, want 200 and org 0", w.Code, unpaidOrg)
	}
}

func TestBillingHandler_InvalidStatementID(t *testing.T) {
	r := newBillingRouter(&mockBillingService{}) // any service call would panic
	for _, req := range []struct{ method, path string }{
		{http.MethodGet, "/payments/fees/statements/x"},
		{http.MethodGet, "/admin/fee-statements/-1"},
		{http.MethodPost, "/admin/fee-statements/abc/mark-paid"},
	} {
		t.Run(req.path, func(t *testing.T) {
			w := doRequest(r, req.method, req.path, nil)
			if w.Code != http.StatusBadRequest || decodeBody(t, w)["error"] != "Invalid statement ID" {
				t.Errorf("code=%d body=%s", w.Code, w.Body.String())
			}
		})
	}
}

func TestBillingHandler_AdminListStatements_Filters(t *testing.T) {
	tests := []struct {
		name        string
		query       string
		wantCode    int
		wantFilters repository.FeeStatementFilters
		wantMsg     string
	}{
		{name: "no filters", query: "", wantCode: http.StatusOK},
		{name: "status only", query: "?status=open", wantCode: http.StatusOK,
			wantFilters: repository.FeeStatementFilters{Status: models.FeeStatementOpen}},
		{name: "month becomes the period start date", query: "?status=paid&month=2026-11", wantCode: http.StatusOK,
			wantFilters: repository.FeeStatementFilters{Status: models.FeeStatementPaid, PeriodStart: "2026-11-01"}},
		{name: "month without zero padding is rejected", query: "?month=2026-1", wantCode: http.StatusBadRequest, wantMsg: "month must be YYYY-MM"},
		{name: "full date is rejected", query: "?month=2026-11-01", wantCode: http.StatusBadRequest, wantMsg: "month must be YYYY-MM"},
		{name: "month 13 is rejected", query: "?month=2026-13", wantCode: http.StatusBadRequest, wantMsg: "month must be YYYY-MM"},
		{name: "garbage is rejected", query: "?month=nov", wantCode: http.StatusBadRequest, wantMsg: "month must be YYYY-MM"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var got *repository.FeeStatementFilters
			svc := &mockBillingService{ListStatementsFunc: func(f repository.FeeStatementFilters) ([]*models.FeeStatement, error) {
				got = &f
				return []*models.FeeStatement{{ID: 1, Month: "2026-11"}}, nil
			}}
			w := doRequest(newBillingRouter(svc), http.MethodGet, "/admin/fee-statements"+tt.query, nil)
			if w.Code != tt.wantCode {
				t.Fatalf("code = %d, want %d (%s)", w.Code, tt.wantCode, w.Body.String())
			}
			if tt.wantMsg != "" {
				if decodeBody(t, w)["error"] != tt.wantMsg {
					t.Errorf("body = %s", w.Body.String())
				}
				if got != nil {
					t.Error("service must not be called on a bad month")
				}
				return
			}
			if got == nil || *got != tt.wantFilters {
				t.Errorf("filters = %+v, want %+v", got, tt.wantFilters)
			}
			if got.OrganizationID != 0 {
				t.Error("admin list must not be scoped to the caller's organization")
			}
		})
	}
}

func TestBillingHandler_AdminIssueStatements(t *testing.T) {
	tests := []struct {
		name      string
		body      []byte
		wantCode  int
		wantMsg   string
		wantYear  int
		wantMonth time.Month
	}{
		{name: "valid month", body: []byte(`{"month":"2026-11"}`), wantCode: http.StatusOK, wantYear: 2026, wantMonth: time.November},
		{name: "december", body: []byte(`{"month":"2025-12"}`), wantCode: http.StatusOK, wantYear: 2025, wantMonth: time.December},
		{name: "missing month", body: []byte(`{}`), wantCode: http.StatusBadRequest, wantMsg: "month is required (YYYY-MM)"},
		{name: "no body", body: nil, wantCode: http.StatusBadRequest, wantMsg: "month is required (YYYY-MM)"},
		{name: "malformed JSON", body: []byte(`{"month":`), wantCode: http.StatusBadRequest, wantMsg: "month is required (YYYY-MM)"},
		{name: "bad format", body: []byte(`{"month":"11/2026"}`), wantCode: http.StatusBadRequest, wantMsg: "month must be YYYY-MM"},
		{name: "full date", body: []byte(`{"month":"2026-11-01"}`), wantCode: http.StatusBadRequest, wantMsg: "month must be YYYY-MM"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			called := false
			var gotYear int
			var gotMonth time.Month
			svc := &mockBillingService{IssueStatementsFunc: func(year int, month time.Month) ([]*models.FeeStatement, error) {
				called, gotYear, gotMonth = true, year, month
				return []*models.FeeStatement{{ID: 1}, {ID: 2}}, nil
			}}
			w := doRequest(newBillingRouter(svc), http.MethodPost, "/admin/fee-statements/issue", tt.body)
			if w.Code != tt.wantCode {
				t.Fatalf("code = %d, want %d (%s)", w.Code, tt.wantCode, w.Body.String())
			}
			if tt.wantMsg != "" {
				if decodeBody(t, w)["error"] != tt.wantMsg || called {
					t.Errorf("body = %s, service called = %v", w.Body.String(), called)
				}
				return
			}
			if gotYear != tt.wantYear || gotMonth != tt.wantMonth {
				t.Errorf("IssueStatements(%d, %v), want (%d, %v)", gotYear, gotMonth, tt.wantYear, tt.wantMonth)
			}
			issued, ok := decodeBody(t, w)["issued"].([]interface{})
			if !ok || len(issued) != 2 {
				t.Errorf("body = %s, want issued with 2 statements", w.Body.String())
			}
		})
	}
}

func TestBillingHandler_AdminMarkStatementPaid(t *testing.T) {
	tests := []struct {
		name     string
		body     []byte
		wantCode int
		wantMsg  string
		wantRef  string
	}{
		{name: "with reference", body: []byte(`{"reference":"TRX-123"}`), wantCode: http.StatusOK, wantRef: "TRX-123"},
		{name: "no body", body: nil, wantCode: http.StatusOK, wantRef: ""},
		{name: "empty object", body: []byte(`{}`), wantCode: http.StatusOK, wantRef: ""},
		{name: "reference at the 255 limit", body: []byte(`{"reference":"` + strings.Repeat("a", 255) + `"}`), wantCode: http.StatusOK, wantRef: strings.Repeat("a", 255)},
		{name: "reference over the limit", body: []byte(`{"reference":"` + strings.Repeat("a", 256) + `"}`), wantCode: http.StatusBadRequest, wantMsg: "reference is too long"},
		{name: "malformed JSON", body: []byte(`{"reference":`), wantCode: http.StatusBadRequest},
		{name: "wrong type", body: []byte(`{"reference":5}`), wantCode: http.StatusBadRequest},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			called := false
			var gotID uint
			var gotRef, gotBy string
			svc := &mockBillingService{MarkStatementPaidFunc: func(id uint, reference, by string) (*models.FeeStatement, error) {
				called, gotID, gotRef, gotBy = true, id, reference, by
				return &models.FeeStatement{ID: id, Status: models.FeeStatementPaid}, nil
			}}
			w := doRequest(newBillingRouter(svc), http.MethodPost, "/admin/fee-statements/4/mark-paid", tt.body)
			if w.Code != tt.wantCode {
				t.Fatalf("code = %d, want %d (%s)", w.Code, tt.wantCode, w.Body.String())
			}
			if tt.wantCode != http.StatusOK {
				if called {
					t.Error("service must not be called on bad input")
				}
				if tt.wantMsg != "" && decodeBody(t, w)["error"] != tt.wantMsg {
					t.Errorf("body = %s", w.Body.String())
				}
				return
			}
			if gotID != 4 || gotRef != tt.wantRef || gotBy != billingAdminEmail {
				t.Errorf("MarkStatementPaid(%d, %q, %q), want (4, %q, %q)", gotID, gotRef, gotBy, tt.wantRef, billingAdminEmail)
			}
			if decodeBody(t, w)["status"] != "paid" {
				t.Errorf("body = %s", w.Body.String())
			}
		})
	}
}
