package handlers

import (
	"errors"
	"io"
	"net/http"
	"strconv"
	"time"

	"github.com/getsentry/sentry-go"
	"github.com/gin-gonic/gin"
	"github.com/ireuven89/routewise/internal/models"
	"github.com/ireuven89/routewise/internal/repository"
	"github.com/ireuven89/routewise/internal/service"
)

type PaymentHandler struct {
	service service.PaymentService
}

func NewPaymentHandler(svc service.PaymentService) *PaymentHandler {
	return &PaymentHandler{service: svc}
}

type RequestPaymentRequest struct {
	// Optional; defaults to the job's price.
	AmountAgorot *int64 `json:"amount_agorot"`
}

type MarkPaidRequest struct {
	Method string `json:"method" binding:"required"`
}

type RefundRequest struct {
	AmountAgorot int64 `json:"amount_agorot" binding:"required"`
	// Optional; the Idempotency-Key header works too. Same key, same refund: applied once.
	IdempotencyKey string `json:"idempotency_key"`
}

// maxIdempotencyKey matches payment_refunds.idempotency_key.
const maxIdempotencyKey = 100

// maxWebhookBody caps webhook bodies; provider callbacks are small.
const maxWebhookBody = 1 << 20

// RequestForJob handles POST /jobs/:id/payments {amount_agorot?}.
func (h *PaymentHandler) RequestForJob(c *gin.Context) {
	jobID, ok := uintParam(c, "id", "Invalid job ID")
	if !ok {
		return
	}
	var req RequestPaymentRequest
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
	}
	createdBy := c.GetUint("organization_user_id")
	p, err := h.service.RequestPayment(c.Request.Context(), c.GetUint("organization_id"), jobID, &createdBy, req.AmountAgorot)
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, p)
}

// ListForJob handles GET /jobs/:id/payments.
func (h *PaymentHandler) ListForJob(c *gin.Context) {
	jobID, ok := uintParam(c, "id", "Invalid job ID")
	if !ok {
		return
	}
	payments, err := h.service.List(c.Request.Context(), c.GetUint("organization_id"), repository.PaymentFilters{JobID: jobID})
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, payments)
}

// List handles GET /payments?status=&from=YYYY-MM-DD&to=YYYY-MM-DD (to is inclusive).
func (h *PaymentHandler) List(c *gin.Context) {
	from, to, ok := dateRange(c)
	if !ok {
		return
	}
	f := repository.PaymentFilters{Status: models.PaymentStatus(c.Query("status")), From: from, To: to}
	payments, err := h.service.List(c.Request.Context(), c.GetUint("organization_id"), f)
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, payments)
}

// Summary handles GET /payments/summary?from=&to=.
func (h *PaymentHandler) Summary(c *gin.Context) {
	from, to, ok := dateRange(c)
	if !ok {
		return
	}
	sum, err := h.service.Summary(c.Request.Context(), c.GetUint("organization_id"), from, to)
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, sum)
}

// Get handles GET /payments/:id.
func (h *PaymentHandler) Get(c *gin.Context) {
	h.act(c, func(orgID, id uint) (*models.Payment, error) {
		return h.service.Get(c.Request.Context(), orgID, id)
	})
}

// MarkPaid handles POST /payments/:id/mark-paid {method}: the organization collected it itself.
func (h *PaymentHandler) MarkPaid(c *gin.Context) {
	var req MarkPaidRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "method is required"})
		return
	}
	h.act(c, func(orgID, id uint) (*models.Payment, error) {
		return h.service.MarkPaid(c.Request.Context(), orgID, id, req.Method)
	})
}

// Cancel handles POST /payments/:id/cancel.
func (h *PaymentHandler) Cancel(c *gin.Context) {
	h.act(c, func(orgID, id uint) (*models.Payment, error) {
		return h.service.Cancel(c.Request.Context(), orgID, id)
	})
}

// Refund handles POST /payments/:id/refund {amount_agorot, idempotency_key?}. The key may
// also come as an Idempotency-Key header.
func (h *PaymentHandler) Refund(c *gin.Context) {
	var req RefundRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "amount_agorot is required"})
		return
	}
	key := req.IdempotencyKey
	if key == "" {
		key = c.GetHeader("Idempotency-Key")
	}
	if len(key) > maxIdempotencyKey {
		c.JSON(http.StatusBadRequest, gin.H{"error": "idempotency key is too long"})
		return
	}
	createdBy := c.GetUint("organization_user_id")
	h.act(c, func(orgID, id uint) (*models.Payment, error) {
		return h.service.Refund(c.Request.Context(), orgID, id, req.AmountAgorot, key, &createdBy)
	})
}

// Webhook handles POST /public/payments/webhooks/:provider (called by the payment provider).
func (h *PaymentHandler) Webhook(c *gin.Context) {
	body, err := io.ReadAll(io.LimitReader(c.Request.Body, maxWebhookBody))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "unreadable body"})
		return
	}
	err = h.service.HandleWebhook(c.Request.Context(), c.Param("provider"), c.Request.Header, body)
	switch {
	case err == nil:
		c.JSON(http.StatusOK, gin.H{"received": true})
	case errors.Is(err, service.ErrUnknownPaymentProvider), errors.Is(err, service.ErrWebhooksUnsupported):
		c.JSON(http.StatusNotFound, gin.H{"error": "Unknown payment provider"})
	default:
		// 5xx makes the provider retry, which is what we want for transient failures.
		sentry.CaptureException(err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to process webhook"})
	}
}

func (h *PaymentHandler) act(c *gin.Context, fn func(orgID, id uint) (*models.Payment, error)) {
	id, ok := uintParam(c, "id", "Invalid payment ID")
	if !ok {
		return
	}
	p, err := fn(c.GetUint("organization_id"), id)
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, p)
}

func (h *PaymentHandler) fail(c *gin.Context, err error) {
	switch {
	case errors.Is(err, service.ErrPaymentNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "Payment not found"})
	case errors.Is(err, service.ErrJobNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "Job not found"})
	case errors.Is(err, service.ErrInvalidAmount):
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid amount"})
	case errors.Is(err, service.ErrInvalidPaymentMethod):
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid payment method"})
	case errors.Is(err, service.ErrOpenPaymentExists):
		c.JSON(http.StatusConflict, gin.H{"error": "Job already has an open payment"})
	case errors.Is(err, service.ErrInvalidPaymentState):
		c.JSON(http.StatusConflict, gin.H{"error": "Payment status does not allow this"})
	case errors.Is(err, service.ErrIdempotencyKeyReused):
		c.JSON(http.StatusConflict, gin.H{"error": "Idempotency key already used for a different refund"})
	case errors.Is(err, service.ErrJobNotBillable):
		c.JSON(http.StatusConflict, gin.H{"error": "A cancelled job cannot be charged"})
	default:
		sentry.CaptureException(err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Payment request failed"})
	}
}

func uintParam(c *gin.Context, name, msg string) (uint, bool) {
	v, err := strconv.ParseUint(c.Param(name), 10, 32)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": msg})
		return 0, false
	}
	return uint(v), true
}

// businessZone is where organizations' days start and end, for date filters.
var businessZone = models.BusinessZone

// dateRange parses ?from=YYYY-MM-DD&to=YYYY-MM-DD as Israel dates; "to" is inclusive, so it
// becomes the next day's midnight for the repository's exclusive upper bound.
func dateRange(c *gin.Context) (from, to *time.Time, ok bool) {
	parse := func(key string) (*time.Time, bool) {
		s := c.Query(key)
		if s == "" {
			return nil, true
		}
		t, err := time.ParseInLocation("2006-01-02", s, businessZone)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": key + " must be YYYY-MM-DD"})
			return nil, false
		}
		return &t, true
	}
	if from, ok = parse("from"); !ok {
		return nil, nil, false
	}
	if to, ok = parse("to"); !ok {
		return nil, nil, false
	}
	if to != nil {
		next := to.AddDate(0, 0, 1)
		to = &next
	}
	return from, to, true
}
