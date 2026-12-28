package handlers

import (
	"context"
	"net/http"
	"time"

	"github.com/getsentry/sentry-go"
	"github.com/gin-gonic/gin"
	"github.com/ireuven89/routewise/internal/models"
)

type adminDashboardService interface {
	Month(ctx context.Context, year int, month time.Month) (*models.AdminDashboard, error)
}

// AdminDashboardHandler serves the staff overview of all organizations' payments and jobs.
type AdminDashboardHandler struct {
	service adminDashboardService
}

func NewAdminDashboardHandler(svc adminDashboardService) *AdminDashboardHandler {
	return &AdminDashboardHandler{service: svc}
}

// Get handles GET /admin/dashboard?month=YYYY-MM (default: the current month in Israel).
func (h *AdminDashboardHandler) Get(c *gin.Context) {
	now := time.Now().In(models.BusinessZone)
	year, month := now.Year(), now.Month()
	if m := c.Query("month"); m != "" {
		var ok bool
		if year, month, ok = parseMonth(c, m); !ok {
			return
		}
	}
	d, err := h.service.Month(c.Request.Context(), year, month)
	if err != nil {
		sentry.CaptureException(err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load dashboard"})
		return
	}
	c.JSON(http.StatusOK, d)
}
