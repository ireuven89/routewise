package handlers

import (
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/getsentry/sentry-go"
	"github.com/gin-gonic/gin"
	"github.com/ireuven89/routewise/internal/api/middleware"
	"github.com/ireuven89/routewise/internal/models"
	"github.com/ireuven89/routewise/internal/repository"
	"github.com/ireuven89/routewise/internal/service"
)

// BillingHandler serves RouteWise's platform fee: organizations see their monthly fee
// statements and the audit flags; platform admins issue statements and record payments.
type BillingHandler struct {
	service service.BillingService
	// Admins gates the /admin routes and the is_platform_admin flag on /me.
	Admins middleware.PlatformAdmins
}

func NewBillingHandler(svc service.BillingService, admins middleware.PlatformAdmins) *BillingHandler {
	return &BillingHandler{service: svc, Admins: admins}
}

type IssueStatementsRequest struct {
	Month string `json:"month" binding:"required"` // YYYY-MM
}

type MarkStatementPaidRequest struct {
	Reference string `json:"reference"` // e.g. the bank transfer number
}

// maxPaidReference matches fee_statements.paid_reference.
const maxPaidReference = 255

// --- organization -----------------------------------------------------------

// OrganizationFees handles GET /payments/fees: statements, what's open and what's not
// billed yet, and how to pay RouteWise.
func (h *BillingHandler) OrganizationFees(c *gin.Context) {
	fees, err := h.service.OrganizationFees(c.Request.Context(), c.GetUint("organization_id"))
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, fees)
}

// OrganizationStatement handles GET /payments/fees/statements/:id (with lines).
func (h *BillingHandler) OrganizationStatement(c *gin.Context) {
	id, ok := uintParam(c, "id", "Invalid statement ID")
	if !ok {
		return
	}
	st, err := h.service.GetStatement(c.Request.Context(), id, c.GetUint("organization_id"))
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, st)
}

// StartCheckout handles POST /payments/fees/statements/:id/checkout ("Pay now"): opens the
// payment provider's page for an open statement and returns its URL.
func (h *BillingHandler) StartCheckout(c *gin.Context) {
	id, ok := uintParam(c, "id", "Invalid statement ID")
	if !ok {
		return
	}
	createdBy := c.GetUint("organization_user_id")
	co, err := h.service.StartCheckout(c.Request.Context(), c.GetUint("organization_id"), id, &createdBy, c.GetString("user_email"))
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, co)
}

// CheckoutWebhook handles POST /public/billing/webhooks/:provider (called by the payment
// provider when a fee checkout is paid or fails).
func (h *BillingHandler) CheckoutWebhook(c *gin.Context) {
	body, err := io.ReadAll(io.LimitReader(c.Request.Body, maxWebhookBody))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "unreadable body"})
		return
	}
	err = h.service.HandleCheckoutWebhook(c.Request.Context(), c.Param("provider"), c.Request.Header, body)
	switch {
	case err == nil:
		c.JSON(http.StatusOK, gin.H{"received": true})
	case errors.Is(err, service.ErrUnknownFeeCheckoutProvider):
		c.JSON(http.StatusNotFound, gin.H{"error": "Unknown payment provider"})
	default:
		// 5xx makes the provider retry, which is what we want for transient failures.
		sentry.CaptureException(err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to process webhook"})
	}
}

// OrganizationUnpaidJobs handles GET /payments/unpaid-jobs: completed jobs with no payment.
func (h *BillingHandler) OrganizationUnpaidJobs(c *gin.Context) {
	h.unpaidJobs(c, c.GetUint("organization_id"))
}

// --- platform admin ---------------------------------------------------------

// AdminListStatements handles GET /admin/fee-statements?status=&month=YYYY-MM.
func (h *BillingHandler) AdminListStatements(c *gin.Context) {
	f := repository.FeeStatementFilters{Status: models.FeeStatementStatus(c.Query("status"))}
	if m := c.Query("month"); m != "" {
		year, month, ok := parseMonth(c, m)
		if !ok {
			return
		}
		f.PeriodStart = service.MonthPeriod(year, month).StartDate
	}
	statements, err := h.service.ListStatements(c.Request.Context(), f)
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, statements)
}

// AdminIssueStatements handles POST /admin/fee-statements/issue {month: YYYY-MM}.
func (h *BillingHandler) AdminIssueStatements(c *gin.Context) {
	var req IssueStatementsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "month is required (YYYY-MM)"})
		return
	}
	year, month, ok := parseMonth(c, req.Month)
	if !ok {
		return
	}
	issued, err := h.service.IssueStatements(c.Request.Context(), year, month)
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"issued": issued})
}

// AdminGetStatement handles GET /admin/fee-statements/:id.
func (h *BillingHandler) AdminGetStatement(c *gin.Context) {
	id, ok := uintParam(c, "id", "Invalid statement ID")
	if !ok {
		return
	}
	st, err := h.service.GetStatement(c.Request.Context(), id, 0)
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, st)
}

// AdminMarkStatementPaid handles POST /admin/fee-statements/:id/mark-paid {reference?}.
func (h *BillingHandler) AdminMarkStatementPaid(c *gin.Context) {
	id, ok := uintParam(c, "id", "Invalid statement ID")
	if !ok {
		return
	}
	var req MarkStatementPaidRequest
	// The body is optional; an empty one (including a chunked request with no bytes) is fine.
	if err := c.ShouldBindJSON(&req); err != nil && !errors.Is(err, io.EOF) {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if len(req.Reference) > maxPaidReference {
		c.JSON(http.StatusBadRequest, gin.H{"error": "reference is too long"})
		return
	}
	st, err := h.service.MarkStatementPaid(c.Request.Context(), id, req.Reference, c.GetString("user_email"))
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, st)
}

// AdminUnpaidJobs handles GET /admin/unpaid-jobs (every organization).
func (h *BillingHandler) AdminUnpaidJobs(c *gin.Context) {
	h.unpaidJobs(c, 0)
}

// ---------------------------------------------------------------------------

func (h *BillingHandler) unpaidJobs(c *gin.Context, organizationID uint) {
	jobs, err := h.service.UnpaidJobs(c.Request.Context(), organizationID)
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, jobs)
}

func (h *BillingHandler) fail(c *gin.Context, err error) {
	switch {
	case errors.Is(err, service.ErrFeeStatementNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "Fee statement not found"})
	case errors.Is(err, service.ErrFeeStatementAlreadyPaid):
		c.JSON(http.StatusConflict, gin.H{"error": "Fee statement is already paid"})
	case errors.Is(err, service.ErrOnlinePaymentUnavailable):
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "Online payment isn't available"})
	case errors.Is(err, service.ErrPeriodNotOver):
		c.JSON(http.StatusBadRequest, gin.H{"error": "Statements can only be issued for a month that has ended"})
	default:
		sentry.CaptureException(err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Billing request failed"})
	}
}

// parseMonth reads YYYY-MM.
func parseMonth(c *gin.Context, s string) (int, time.Month, bool) {
	t, err := time.Parse("2006-01", s)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "month must be YYYY-MM"})
		return 0, 0, false
	}
	return t.Year(), t.Month(), true
}
