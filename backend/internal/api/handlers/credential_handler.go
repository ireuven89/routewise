package handlers

import (
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/getsentry/sentry-go"
	"github.com/gin-gonic/gin"
	"github.com/ireuven89/routewise/internal/models"
	"github.com/ireuven89/routewise/internal/repository"
	"github.com/ireuven89/routewise/internal/service"
)

// CredentialHandler serves technicians' licences and certificates and the organization's
// insurance, and the RouteWise staff review of them.
type CredentialHandler struct {
	service *service.CredentialService
}

func NewCredentialHandler(svc *service.CredentialService) *CredentialHandler {
	return &CredentialHandler{service: svc}
}

type RejectCredentialRequest struct {
	Reason string `json:"reason"`
}

// maxCredentialBody leaves room for the form fields around the file.
const maxCredentialBody = service.MaxCredentialFileSize + 64<<10

// --- organization -----------------------------------------------------------

// List handles GET /credentials.
func (h *CredentialHandler) List(c *gin.Context) {
	list, err := h.service.ListForOrganization(c.Request.Context(), c.GetUint("organization_id"))
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"credentials": list})
}

// Upload handles POST /credentials (multipart: file, kind, and for a technician's document
// worker_id, trade, number, grade, expires_on).
func (h *CredentialHandler) Upload(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxCredentialBody)
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			h.fail(c, &service.CredentialValidationError{Code: "file_size", Message: "file is larger than 10 MB"})
			return
		}
		h.fail(c, &service.CredentialValidationError{Code: "file", Message: "file is required"})
		return
	}
	defer file.Close()
	content, err := io.ReadAll(file)
	if err != nil {
		h.fail(c, err)
		return
	}

	var workerID *uint
	if v := c.PostForm("worker_id"); v != "" {
		id, err := strconv.ParseUint(v, 10, 32)
		if err != nil {
			h.fail(c, &service.CredentialValidationError{Code: "worker", Message: "invalid worker_id"})
			return
		}
		w := uint(id)
		workerID = &w
	}

	createdBy := c.GetUint("organization_user_id")
	cred, err := h.service.Upload(c.Request.Context(), service.UploadCredentialInput{
		OrganizationID: c.GetUint("organization_id"),
		CreatedBy:      &createdBy,
		WorkerID:       workerID,
		Kind:           models.CredentialKind(c.PostForm("kind")),
		Trade:          c.PostForm("trade"),
		Number:         c.PostForm("number"),
		Grade:          c.PostForm("grade"),
		ExpiresOn:      c.PostForm("expires_on"),
		FileName:       header.Filename,
		Content:        content,
	})
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, cred)
}

// File handles GET /credentials/:id/file: a short-lived link to the document.
func (h *CredentialHandler) File(c *gin.Context) { h.file(c, c.GetUint("organization_id")) }

// Delete handles DELETE /credentials/:id.
func (h *CredentialHandler) Delete(c *gin.Context) {
	id, ok := uintParam(c, "id", "Invalid document ID")
	if !ok {
		return
	}
	if err := h.service.Delete(c.Request.Context(), id, c.GetUint("organization_id")); err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "document deleted"})
}

// --- platform admin ---------------------------------------------------------

// AdminList handles GET /admin/credentials?status=pending|approved|rejected.
func (h *CredentialHandler) AdminList(c *gin.Context) {
	status := models.CredentialStatus(c.DefaultQuery("status", string(models.CredentialPending)))
	list, err := h.service.ListByStatus(c.Request.Context(), status)
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"credentials": list})
}

// AdminFile handles GET /admin/credentials/:id/file.
func (h *CredentialHandler) AdminFile(c *gin.Context) { h.file(c, 0) }

// AdminApprove handles POST /admin/credentials/:id/approve.
func (h *CredentialHandler) AdminApprove(c *gin.Context) {
	id, ok := uintParam(c, "id", "Invalid document ID")
	if !ok {
		return
	}
	if err := h.service.Approve(c.Request.Context(), id, c.GetString("user_email")); err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "document approved"})
}

// AdminReject handles POST /admin/credentials/:id/reject. It also takes back an approval.
func (h *CredentialHandler) AdminReject(c *gin.Context) {
	id, ok := uintParam(c, "id", "Invalid document ID")
	if !ok {
		return
	}
	var req RejectCredentialRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request"})
		return
	}
	if err := h.service.Reject(c.Request.Context(), id, c.GetString("user_email"), req.Reason); err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "document rejected"})
}

func (h *CredentialHandler) file(c *gin.Context, orgID uint) {
	id, ok := uintParam(c, "id", "Invalid document ID")
	if !ok {
		return
	}
	url, err := h.service.FileURL(c.Request.Context(), id, orgID)
	if err != nil {
		h.fail(c, err)
		return
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{"url": url})
}

func (h *CredentialHandler) fail(c *gin.Context, err error) {
	var invalid *service.CredentialValidationError
	switch {
	case errors.As(err, &invalid):
		c.JSON(http.StatusBadRequest, gin.H{"error": invalid.Message, "code": invalid.Code})
	case errors.Is(err, repository.ErrCredentialNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "Document not found", "code": "not_found"})
	case errors.Is(err, repository.ErrCredentialStateChanged):
		c.JSON(http.StatusConflict, gin.H{"error": err.Error(), "code": "already_reviewed"})
	case errors.Is(err, service.ErrCredentialStorage):
		sentry.CaptureException(err)
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": err.Error(), "code": "storage"})
	default:
		sentry.CaptureException(err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Something went wrong"})
	}
}
