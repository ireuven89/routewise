package handlers

import (
	"bytes"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/ireuven89/routewise/internal/api/middleware"
	"github.com/ireuven89/routewise/internal/models"
	"github.com/ireuven89/routewise/internal/service"
)

// -----------------------------------------------------------------------
// POST /payments/:id/refund: idempotency key and created_by
// -----------------------------------------------------------------------

func TestPaymentHandler_Refund_IdempotencyKey(t *testing.T) {
	tests := []struct {
		name      string
		body      string
		header    string
		wantCode  int
		wantMsg   string
		wantKey   string
		wantCalls bool
	}{
		{name: "no key", body: `{"amount_agorot":100}`, wantCode: http.StatusOK, wantCalls: true},
		{name: "key from body", body: `{"amount_agorot":100,"idempotency_key":"body-key"}`, wantCode: http.StatusOK, wantKey: "body-key", wantCalls: true},
		{name: "key from header", body: `{"amount_agorot":100}`, header: "hdr-key", wantCode: http.StatusOK, wantKey: "hdr-key", wantCalls: true},
		{name: "body wins over header", body: `{"amount_agorot":100,"idempotency_key":"body-key"}`, header: "hdr-key", wantCode: http.StatusOK, wantKey: "body-key", wantCalls: true},
		{name: "empty body key falls back to header", body: `{"amount_agorot":100,"idempotency_key":""}`, header: "hdr-key", wantCode: http.StatusOK, wantKey: "hdr-key", wantCalls: true},
		{name: "key of exactly 100 chars", body: fmt.Sprintf(`{"amount_agorot":100,"idempotency_key":%q}`, strings.Repeat("k", 100)), wantCode: http.StatusOK, wantKey: strings.Repeat("k", 100), wantCalls: true},
		{name: "body key over 100 chars", body: fmt.Sprintf(`{"amount_agorot":100,"idempotency_key":%q}`, strings.Repeat("k", 101)), wantCode: http.StatusBadRequest, wantMsg: "idempotency key is too long"},
		{name: "header key over 100 chars", body: `{"amount_agorot":100}`, header: strings.Repeat("h", 101), wantCode: http.StatusBadRequest, wantMsg: "idempotency key is too long"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			called := false
			var gotKey string
			var gotBy *uint
			var gotOrg uint
			svc := &mockPaymentService{RefundFunc: func(orgID, id uint, amount int64, key string, createdBy *uint) (*models.Payment, error) {
				called, gotOrg, gotKey, gotBy = true, orgID, key, createdBy
				return samplePayment(), nil
			}}
			req := httptest.NewRequest(http.MethodPost, "/payments/3/refund", bytes.NewReader([]byte(tt.body)))
			req.Header.Set("Content-Type", "application/json")
			if tt.header != "" {
				req.Header.Set("Idempotency-Key", tt.header)
			}
			w := httptest.NewRecorder()
			newPaymentRouter(svc).ServeHTTP(w, req)

			if w.Code != tt.wantCode {
				t.Fatalf("code = %d, want %d (%s)", w.Code, tt.wantCode, w.Body.String())
			}
			if called != tt.wantCalls {
				t.Fatalf("service called = %v, want %v", called, tt.wantCalls)
			}
			if tt.wantMsg != "" {
				if got := decodeBody(t, w)["error"]; got != tt.wantMsg {
					t.Errorf("error = %v, want %q", got, tt.wantMsg)
				}
				return
			}
			if gotKey != tt.wantKey {
				t.Errorf("key = %q, want %q", gotKey, tt.wantKey)
			}
			if gotOrg != owner.orgID {
				t.Errorf("org = %d, want %d", gotOrg, owner.orgID)
			}
			if gotBy == nil || *gotBy != owner.userID {
				t.Errorf("created_by = %v, want %d", gotBy, owner.userID)
			}
		})
	}
}

func TestPaymentHandler_Refund_KeyReusedIs409(t *testing.T) {
	for _, err := range []error{service.ErrIdempotencyKeyReused, fmt.Errorf("wrapped: %w", service.ErrIdempotencyKeyReused)} {
		svc := &mockPaymentService{RefundFunc: func(uint, uint, int64, string, *uint) (*models.Payment, error) { return nil, err }}
		w := doRequest(newPaymentRouter(svc), http.MethodPost, "/payments/3/refund", []byte(`{"amount_agorot":100,"idempotency_key":"k"}`))
		if w.Code != http.StatusConflict {
			t.Fatalf("code = %d, want 409", w.Code)
		}
		if got := decodeBody(t, w)["error"]; got != "Idempotency key already used for a different refund" {
			t.Errorf("error = %v", got)
		}
	}
}

// -----------------------------------------------------------------------
// DELETE /jobs/:id: jobs with payments can't be deleted
// -----------------------------------------------------------------------

type mockJobServiceForDelete struct {
	service.JobService
	DeleteFunc func(id, orgID uint) error
}

func (m *mockJobServiceForDelete) Delete(id, orgID uint) error { return m.DeleteFunc(id, orgID) }

func TestJobHandler_Delete(t *testing.T) {
	tests := []struct {
		name     string
		path     string
		err      error
		wantCode int
		wantMsg  string
	}{
		{name: "deleted", path: "/jobs/5", wantCode: http.StatusOK},
		{name: "job has payments", path: "/jobs/5", err: service.ErrJobHasPayments, wantCode: http.StatusConflict,
			wantMsg: "Job has payments and can't be deleted; cancel it instead"},
		{name: "wrapped has-payments error", path: "/jobs/5", err: fmt.Errorf("delete: %w", service.ErrJobHasPayments), wantCode: http.StatusConflict,
			wantMsg: "Job has payments and can't be deleted; cancel it instead"},
		{name: "not found", path: "/jobs/5", err: service.ErrJobNotFound, wantCode: http.StatusNotFound, wantMsg: "Job not found"},
		{name: "database error is a 500, not a 404", path: "/jobs/5", err: errors.New("db down"), wantCode: http.StatusInternalServerError,
			wantMsg: "Failed to delete job"},
		{name: "invalid id", path: "/jobs/x", wantCode: http.StatusBadRequest, wantMsg: "Invalid job ID"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var gotID, gotOrg uint
			svc := &mockJobServiceForDelete{DeleteFunc: func(id, orgID uint) error {
				gotID, gotOrg = id, orgID
				return tt.err
			}}
			r := gin.New()
			r.Use(func(c *gin.Context) { c.Set("organization_id", owner.orgID); c.Next() })
			r.DELETE("/jobs/:id", NewJobHandler(svc).Delete)

			w := doRequest(r, http.MethodDelete, tt.path, nil)
			if w.Code != tt.wantCode {
				t.Fatalf("code = %d, want %d (%s)", w.Code, tt.wantCode, w.Body.String())
			}
			if tt.wantMsg != "" && decodeBody(t, w)["error"] != tt.wantMsg {
				t.Errorf("body = %s", w.Body.String())
			}
			if tt.wantCode != http.StatusBadRequest && (gotID != 5 || gotOrg != owner.orgID) {
				t.Errorf("Delete(%d, %d), want (5, %d)", gotID, gotOrg, owner.orgID)
			}
		})
	}
}

// -----------------------------------------------------------------------
// GET /me: is_platform_admin
// -----------------------------------------------------------------------

type mockAuthServiceForProfile struct {
	service.AuthService
	err error
}

func (m *mockAuthServiceForProfile) GetUserProfile(userID uint) (*models.OrganizationUser, *models.Organization, error) {
	if m.err != nil {
		return nil, nil, m.err
	}
	return &models.OrganizationUser{ID: userID}, &models.Organization{ID: 10}, nil
}

func TestAuthHandler_GetProfile_IsPlatformAdmin(t *testing.T) {
	admins := middleware.ParsePlatformAdmins("admin@x.com")
	tests := []struct {
		name     string
		admins   middleware.PlatformAdmins
		userType string
		email    string
		want     bool
	}{
		{name: "listed organization user", admins: admins, userType: "organization_user", email: "admin@x.com", want: true},
		{name: "unlisted organization user", admins: admins, userType: "organization_user", email: "user@x.com", want: false},
		{name: "different case is not an admin", admins: admins, userType: "organization_user", email: "Admin@x.com", want: false},
		{name: "worker token with a listed email", admins: admins, userType: middleware.UserTypeWorker, email: "admin@x.com", want: false},
		{name: "no admins configured", admins: nil, userType: "organization_user", email: "admin@x.com", want: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			h := NewAuthHandler(&mockAuthServiceForProfile{})
			h.PlatformAdmins = tt.admins
			r := gin.New()
			r.Use(func(c *gin.Context) {
				c.Set("organization_user_id", uint(1))
				c.Set("user_type", tt.userType)
				c.Set("user_email", tt.email)
				c.Next()
			})
			r.GET("/me", h.GetProfile)

			w := doRequest(r, http.MethodGet, "/me", nil)
			if w.Code != http.StatusOK {
				t.Fatalf("code = %d (%s)", w.Code, w.Body.String())
			}
			body := decodeBody(t, w)
			got, ok := body["is_platform_admin"].(bool)
			if !ok || got != tt.want {
				t.Errorf("is_platform_admin = %v, want %v", body["is_platform_admin"], tt.want)
			}
			if body["user"] == nil || body["organization"] == nil {
				t.Errorf("profile body = %v", body)
			}
		})
	}
}

func TestAuthHandler_GetProfile_ServiceError(t *testing.T) {
	h := NewAuthHandler(&mockAuthServiceForProfile{err: errors.New("db down")})
	r := gin.New()
	r.GET("/me", h.GetProfile)
	if w := doRequest(r, http.MethodGet, "/me", nil); w.Code != http.StatusInternalServerError {
		t.Errorf("code = %d, want 500", w.Code)
	}
}

// "User not found" used to write a 404 and then a 500 into the same response.
func TestAuthHandler_GetProfile_UserNotFoundIsOnly404(t *testing.T) {
	h := NewAuthHandler(&mockAuthServiceForProfile{err: errors.New("User not found")})
	r := gin.New()
	r.GET("/me", h.GetProfile)
	w := doRequest(r, http.MethodGet, "/me", nil)
	if w.Code != http.StatusNotFound || w.Body.String() != `{"error":"User not found"}` {
		t.Errorf("code = %d body = %s, want only a 404", w.Code, w.Body.String())
	}
}
