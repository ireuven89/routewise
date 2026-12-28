package handlers

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/ireuven89/routewise/internal/models"
	"github.com/ireuven89/routewise/internal/service"
)

type mockAuthServiceForLogin struct {
	service.AuthService
	err error
}

func (m *mockAuthServiceForLogin) Login(context.Context, string, string) (*models.OrganizationUser, *models.Organization, string, error) {
	if m.err != nil {
		return nil, nil, "", m.err
	}
	return &models.OrganizationUser{ID: 1}, &models.Organization{ID: 2}, "tok", nil
}

func TestAuthHandler_LoginStatus(t *testing.T) {
	tests := []struct {
		name     string
		err      error
		wantCode int
		wantBody string
	}{
		{"success", nil, http.StatusOK, `"token":"tok"`},
		{"wrong email or password is 401", service.ErrInvalidCredentials, http.StatusUnauthorized, "Invalid credentials"},
		{"wrapped invalid credentials is 401", fmt.Errorf("login: %w", service.ErrInvalidCredentials), http.StatusUnauthorized, "Invalid credentials"},
		{"other errors are 500 without internals", errors.New("pq: connection refused"), http.StatusInternalServerError, "Login failed"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := gin.New()
			r.POST("/login", NewAuthHandler(&mockAuthServiceForLogin{err: tt.err}).Login)
			w := doRequest(r, http.MethodPost, "/login", []byte(`{"email":"a@b.co","password":"secret123"}`))
			if w.Code != tt.wantCode {
				t.Fatalf("code = %d, want %d (%s)", w.Code, tt.wantCode, w.Body.String())
			}
			if !strings.Contains(w.Body.String(), tt.wantBody) {
				t.Errorf("body = %s, want it to contain %q", w.Body.String(), tt.wantBody)
			}
			if strings.Contains(w.Body.String(), "pq:") {
				t.Errorf("body leaks the internal error: %s", w.Body.String())
			}
		})
	}
}
