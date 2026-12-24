package middleware

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// PlatformAdmins is the set of RouteWise staff emails (PLATFORM_ADMIN_EMAILS, comma
// separated). Staff log in with an ordinary organization account; their email is what
// opens the platform admin endpoints.
//
// Email addresses aren't verified at registration, so each listed address must already be
// registered by its owner before it is added here; otherwise anyone could register it.
// Matching is exact (case included): registration doesn't fold case, so "Admin@x.com" and
// "admin@x.com" are different accounts, and case-insensitive matching would let someone
// register a look-alike of an admin's address.
type PlatformAdmins map[string]struct{}

func ParsePlatformAdmins(list string) PlatformAdmins {
	admins := PlatformAdmins{}
	for _, e := range strings.Split(list, ",") {
		if e = normalizeEmail(e); e != "" {
			admins[e] = struct{}{}
		}
	}
	return admins
}

func (a PlatformAdmins) Has(email string) bool {
	if len(a) == 0 {
		return false
	}
	_, ok := a[normalizeEmail(email)]
	return ok
}

func normalizeEmail(e string) string { return strings.TrimSpace(e) }

// RequirePlatformAdmin allows only organization users whose email is in admins. Use after
// AuthMiddleware.
func RequirePlatformAdmin(admins PlatformAdmins) gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.GetString("user_type") == UserTypeWorker || !admins.Has(c.GetString("user_email")) {
			c.JSON(http.StatusForbidden, gin.H{"error": "Platform admins only"})
			c.Abort()
			return
		}
		c.Next()
	}
}
