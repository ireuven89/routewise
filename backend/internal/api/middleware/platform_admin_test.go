package middleware

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestParsePlatformAdmins(t *testing.T) {
	tests := []struct {
		name string
		list string
		want []string
	}{
		{name: "empty string is nobody", list: "", want: nil},
		{name: "only separators and spaces", list: " , ,, ", want: nil},
		{name: "single email", list: "admin@routewise.co.il", want: []string{"admin@routewise.co.il"}},
		{name: "entries are trimmed", list: "  a@x.com ,\tb@x.com\n", want: []string{"a@x.com", "b@x.com"}},
		{name: "duplicates collapse", list: "a@x.com,a@x.com, a@x.com", want: []string{"a@x.com"}},
		{name: "case is kept as written", list: "Admin@X.com", want: []string{"Admin@X.com"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := ParsePlatformAdmins(tt.list)
			if len(got) != len(tt.want) {
				t.Fatalf("admins = %v, want %v", got, tt.want)
			}
			for _, e := range tt.want {
				if _, ok := got[e]; !ok {
					t.Errorf("missing %q in %v", e, got)
				}
			}
		})
	}
}

func TestPlatformAdmins_Has(t *testing.T) {
	admins := ParsePlatformAdmins("admin@x.com, Boss@Y.com")
	tests := []struct {
		name   string
		admins PlatformAdmins
		email  string
		want   bool
	}{
		{name: "listed email", admins: admins, email: "admin@x.com", want: true},
		{name: "listed email with surrounding spaces", admins: admins, email: "  admin@x.com ", want: true},
		{name: "mixed-case listed email exact", admins: admins, email: "Boss@Y.com", want: true},
		// Exact match on purpose: registration doesn't fold case, so a look-alike account
		// with different case must not become an admin.
		{name: "different case is not an admin", admins: admins, email: "Admin@x.com", want: false},
		{name: "lower-cased variant of a mixed-case admin", admins: admins, email: "boss@y.com", want: false},
		{name: "unlisted email", admins: admins, email: "someone@x.com", want: false},
		{name: "empty email", admins: admins, email: "", want: false},
		{name: "empty set allows nobody", admins: PlatformAdmins{}, email: "admin@x.com", want: false},
		{name: "nil set allows nobody", admins: nil, email: "admin@x.com", want: false},
		{name: "empty email against nil set", admins: nil, email: "", want: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := tt.admins.Has(tt.email); got != tt.want {
				t.Errorf("Has(%q) = %v, want %v", tt.email, got, tt.want)
			}
		})
	}
}

func TestRequirePlatformAdmin(t *testing.T) {
	admins := ParsePlatformAdmins("admin@x.com")
	tests := []struct {
		name        string
		admins      PlatformAdmins
		userType    string
		email       string
		setEmail    bool
		wantStatus  int
		wantReached bool
	}{
		{name: "listed organization user passes", admins: admins, userType: "organization_user", email: "admin@x.com", setEmail: true, wantStatus: http.StatusOK, wantReached: true},
		{name: "legacy token without user type passes", admins: admins, userType: "", email: "admin@x.com", setEmail: true, wantStatus: http.StatusOK, wantReached: true},
		{name: "worker token with a listed email is blocked", admins: admins, userType: UserTypeWorker, email: "admin@x.com", setEmail: true, wantStatus: http.StatusForbidden},
		{name: "unlisted email is blocked", admins: admins, userType: "organization_user", email: "user@x.com", setEmail: true, wantStatus: http.StatusForbidden},
		{name: "different case is blocked", admins: admins, userType: "organization_user", email: "ADMIN@x.com", setEmail: true, wantStatus: http.StatusForbidden},
		{name: "no email in context is blocked", admins: admins, userType: "organization_user", wantStatus: http.StatusForbidden},
		{name: "empty admin set blocks everyone", admins: PlatformAdmins{}, userType: "organization_user", email: "admin@x.com", setEmail: true, wantStatus: http.StatusForbidden},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			reached := false
			r := gin.New()
			r.GET("/admin", func(c *gin.Context) {
				c.Set("user_type", tt.userType)
				if tt.setEmail {
					c.Set("user_email", tt.email)
				}
				c.Next()
			}, RequirePlatformAdmin(tt.admins), func(c *gin.Context) {
				reached = true
				c.Status(http.StatusOK)
			})
			w := httptest.NewRecorder()
			r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/admin", nil))

			if w.Code != tt.wantStatus {
				t.Fatalf("status = %d, want %d", w.Code, tt.wantStatus)
			}
			if reached != tt.wantReached {
				t.Fatalf("handler reached = %v, want %v", reached, tt.wantReached)
			}
			if !tt.wantReached {
				var body map[string]string
				if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
					t.Fatalf("decode body: %v", err)
				}
				if body["error"] != "Platform admins only" {
					t.Errorf("error = %q", body["error"])
				}
			}
		})
	}
}
