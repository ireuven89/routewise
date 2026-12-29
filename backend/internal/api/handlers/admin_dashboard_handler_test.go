package handlers

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/ireuven89/routewise/internal/models"
)

type stubAdminDashboard struct {
	month string
	err   error
}

func (s *stubAdminDashboard) Month(_ context.Context, year int, month time.Month) (*models.AdminDashboard, error) {
	s.month = time.Date(year, month, 1, 0, 0, 0, 0, time.UTC).Format("2006-01")
	return &models.AdminDashboard{Month: s.month}, s.err
}

func TestAdminDashboardHandler_Get(t *testing.T) {
	thisMonth := time.Now().In(models.BusinessZone).Format("2006-01")
	for _, tc := range []struct {
		name, query, wantMonth string
		err                    error
		wantCode               int
	}{
		{"chosen month", "?month=2026-11", "2026-11", nil, http.StatusOK},
		{"defaults to this month", "", thisMonth, nil, http.StatusOK},
		{"bad month", "?month=11/2026", "", nil, http.StatusBadRequest},
		{"failure", "?month=2026-11", "2026-11", errors.New("boom"), http.StatusInternalServerError},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc := &stubAdminDashboard{err: tc.err}
			r := gin.New()
			r.GET("/admin/dashboard", NewAdminDashboardHandler(svc).Get)
			w := httptest.NewRecorder()
			r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/admin/dashboard"+tc.query, nil))
			if w.Code != tc.wantCode || svc.month != tc.wantMonth {
				t.Errorf("status %d month %q, want %d %q", w.Code, svc.month, tc.wantCode, tc.wantMonth)
			}
		})
	}
}
