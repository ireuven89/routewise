package service

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/getsentry/sentry-go"
	"github.com/google/uuid"
	"github.com/ireuven89/routewise/internal/models"
)

const (
	MaxCredentialFileSize = 10 << 20
	// credentialLinkTTL is short: these links open personal documents without a login.
	credentialLinkTTL = 5 * time.Minute

	maxCredentialNumber   = 100
	maxCredentialFileName = 200
	maxRejectReason       = 500
)

var ErrCredentialStorage = errors.New("document storage is not available")

// CredentialValidationError is a problem the user can fix. Code is stable, for the web app to
// translate.
type CredentialValidationError struct{ Code, Message string }

func (e *CredentialValidationError) Error() string { return e.Message }

func invalidCredential(code, message string) error {
	return &CredentialValidationError{Code: code, Message: message}
}

// credentialFileTypes are the accepted files, by their actual content.
var credentialFileTypes = map[string]string{
	"application/pdf": ".pdf",
	"image/jpeg":      ".jpg",
	"image/png":       ".png",
	"image/webp":      ".webp",
}

var credentialTrades = map[string]bool{"hvac": true, "plumbing": true, models.TradeElectrical: true, "gas": true}

// electricianGrades are the licence types in the Israeli Electricity (Licences) Regulations.
var electricianGrades = map[string]bool{
	"assistant": true, "practical": true, "qualified": true, "chief": true,
	"technician": true, "practical_engineer": true, "engineer": true,
}

type CredentialRepository interface {
	WorkerInOrganization(ctx context.Context, workerID, orgID uint) (bool, error)
	Create(ctx context.Context, c *models.Credential) error
	ListForOrganization(ctx context.Context, orgID uint) ([]*models.Credential, error)
	ListByStatus(ctx context.Context, status models.CredentialStatus) ([]*models.Credential, error)
	Get(ctx context.Context, id, orgID uint) (*models.Credential, error)
	Delete(ctx context.Context, id, orgID uint) error
	Approve(ctx context.Context, id uint, reviewer string) error
	Reject(ctx context.Context, id uint, reviewer, reason string) error
}

// DocumentStore keeps the private files (S3 in production).
type DocumentStore interface {
	PutDocument(ctx context.Context, key, contentType string, content []byte) error
	DocumentURL(ctx context.Context, key string, ttl time.Duration) (string, error)
	DeleteFile(ctx context.Context, key string) error
}

// CredentialService handles technicians' licences and certificates and the organization's
// insurance: upload by the organization, review by RouteWise staff.
type CredentialService struct {
	repo  CredentialRepository
	store DocumentStore // nil when storage isn't configured
	now   func() time.Time
}

func NewCredentialService(repo CredentialRepository, store DocumentStore) *CredentialService {
	return &CredentialService{repo: repo, store: store, now: time.Now}
}

type UploadCredentialInput struct {
	OrganizationID uint
	CreatedBy      *uint
	WorkerID       *uint
	Kind           models.CredentialKind
	Trade          string
	Number         string
	Grade          string
	ExpiresOn      string // YYYY-MM-DD, or empty when the document has no expiry
	FileName       string
	Content        []byte
}

func (s *CredentialService) Upload(ctx context.Context, in UploadCredentialInput) (*models.Credential, error) {
	c, err := s.validate(in)
	if err != nil {
		return nil, err
	}
	if s.store == nil {
		return nil, ErrCredentialStorage
	}
	if c.WorkerID != nil {
		ok, err := s.repo.WorkerInOrganization(ctx, *c.WorkerID, c.OrganizationID)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, invalidCredential("worker", "technician not found")
		}
	}

	if err := s.store.PutDocument(ctx, c.S3Key, c.MimeType, in.Content); err != nil {
		return nil, fmt.Errorf("store credential: %w", err)
	}
	if err := s.repo.Create(ctx, c); err != nil {
		s.deleteFile(ctx, c.S3Key)
		return nil, err
	}
	c.State = c.StateAt(s.now())
	return c, nil
}

func (s *CredentialService) validate(in UploadCredentialInput) (*models.Credential, error) {
	c := &models.Credential{
		OrganizationID: in.OrganizationID,
		CreatedBy:      in.CreatedBy,
		WorkerID:       in.WorkerID,
		Kind:           in.Kind,
		Trade:          in.Trade,
		Number:         strings.TrimSpace(in.Number),
		Grade:          in.Grade,
		FileSize:       int64(len(in.Content)),
	}

	switch in.Kind {
	case models.CredentialInsurance:
		// The organization's own document: no technician, no trade.
		c.WorkerID, c.Trade, c.Grade = nil, "", ""
	case models.CredentialLicense, models.CredentialDiploma, models.CredentialCertificate:
		if in.WorkerID == nil {
			return nil, invalidCredential("worker", "technician is required")
		}
		if !credentialTrades[in.Trade] {
			return nil, invalidCredential("trade", "unknown trade")
		}
		if in.Kind == models.CredentialLicense && in.Trade == models.TradeElectrical {
			if !electricianGrades[in.Grade] {
				return nil, invalidCredential("grade", "electrician licence type is required")
			}
		} else {
			c.Grade = ""
		}
	default:
		return nil, invalidCredential("kind", "unknown document type")
	}

	if in.Kind == models.CredentialLicense && c.Number == "" {
		return nil, invalidCredential("number", "licence number is required")
	}
	if utf8.RuneCountInString(c.Number) > maxCredentialNumber {
		return nil, invalidCredential("number", "number is too long")
	}

	if in.ExpiresOn == "" {
		if in.Kind == models.CredentialInsurance {
			return nil, invalidCredential("expires_on", "insurance expiry date is required")
		}
	} else {
		if _, err := time.Parse(time.DateOnly, in.ExpiresOn); err != nil {
			return nil, invalidCredential("expires_on", "expiry date must be YYYY-MM-DD")
		}
		if in.ExpiresOn < s.now().In(models.BusinessZone).Format(time.DateOnly) {
			return nil, invalidCredential("expired", "document has already expired")
		}
		c.ExpiresOn = &in.ExpiresOn
	}

	if len(in.Content) == 0 {
		return nil, invalidCredential("file", "file is required")
	}
	if len(in.Content) > MaxCredentialFileSize {
		return nil, invalidCredential("file_size", "file is larger than 10 MB")
	}
	c.MimeType = http.DetectContentType(in.Content)
	ext, ok := credentialFileTypes[c.MimeType]
	if !ok {
		return nil, invalidCredential("file_type", "file must be a PDF, JPG, PNG or WebP")
	}
	c.FileName = cleanFileName(in.FileName)
	c.S3Key = fmt.Sprintf("organizations/%d/credentials/%s%s", in.OrganizationID, uuid.NewString(), ext)
	return c, nil
}

func cleanFileName(name string) string {
	name = strings.ToValidUTF8(filepath.Base(strings.ReplaceAll(name, "\\", "/")), "")
	name = strings.ReplaceAll(name, "\x00", "") // Postgres text can't hold it
	if r := []rune(name); len(r) > maxCredentialFileName {
		name = string(r[:maxCredentialFileName])
	}
	return name
}

func (s *CredentialService) ListForOrganization(ctx context.Context, orgID uint) ([]*models.Credential, error) {
	list, err := s.repo.ListForOrganization(ctx, orgID)
	return s.withState(list), err
}

func (s *CredentialService) ListByStatus(ctx context.Context, status models.CredentialStatus) ([]*models.Credential, error) {
	switch status {
	case models.CredentialPending, models.CredentialApproved, models.CredentialRejected:
	default:
		return nil, invalidCredential("status", "unknown status")
	}
	list, err := s.repo.ListByStatus(ctx, status)
	return s.withState(list), err
}

func (s *CredentialService) withState(list []*models.Credential) []*models.Credential {
	now := s.now()
	for _, c := range list {
		c.State = c.StateAt(now)
	}
	return list
}

// FileURL returns a short-lived link to the document; orgID 0 means staff (any organization).
func (s *CredentialService) FileURL(ctx context.Context, id, orgID uint) (string, error) {
	c, err := s.repo.Get(ctx, id, orgID)
	if err != nil {
		return "", err
	}
	if s.store == nil {
		return "", ErrCredentialStorage
	}
	return s.store.DocumentURL(ctx, c.S3Key, credentialLinkTTL)
}

func (s *CredentialService) Delete(ctx context.Context, id, orgID uint) error {
	c, err := s.repo.Get(ctx, id, orgID)
	if err != nil {
		return err
	}
	if err := s.repo.Delete(ctx, id, orgID); err != nil {
		return err
	}
	s.deleteFile(ctx, c.S3Key)
	return nil
}

// WorkerFiles lists a technician's stored files. Deleting the technician removes the rows, so
// the caller reads this first and passes it to DeleteFiles afterwards.
func (s *CredentialService) WorkerFiles(ctx context.Context, workerID, orgID uint) ([]string, error) {
	list, err := s.repo.ListForOrganization(ctx, orgID)
	if err != nil {
		return nil, err
	}
	var keys []string
	for _, c := range list {
		if c.WorkerID != nil && *c.WorkerID == workerID {
			keys = append(keys, c.S3Key)
		}
	}
	return keys, nil
}

func (s *CredentialService) DeleteFiles(ctx context.Context, keys []string) {
	for _, k := range keys {
		s.deleteFile(ctx, k)
	}
}

// deleteFile reports a failure instead of returning it: the row is already gone, so there is
// nothing for the user to retry.
func (s *CredentialService) deleteFile(ctx context.Context, key string) {
	if s.store == nil {
		return
	}
	if err := s.store.DeleteFile(context.WithoutCancel(ctx), key); err != nil {
		sentry.CaptureException(fmt.Errorf("delete credential file %s: %w", key, err))
	}
}

func (s *CredentialService) Approve(ctx context.Context, id uint, reviewer string) error {
	c, err := s.repo.Get(ctx, id, 0)
	if err != nil {
		return err
	}
	if c.ExpiresOn != nil && *c.ExpiresOn < s.now().In(models.BusinessZone).Format(time.DateOnly) {
		return invalidCredential("expired", "document has already expired")
	}
	return s.repo.Approve(ctx, id, reviewer)
}

func (s *CredentialService) Reject(ctx context.Context, id uint, reviewer, reason string) error {
	reason = strings.TrimSpace(reason)
	if reason == "" {
		return invalidCredential("reason", "a reason is required")
	}
	if utf8.RuneCountInString(reason) > maxRejectReason {
		return invalidCredential("reason", "reason is too long")
	}
	if _, err := s.repo.Get(ctx, id, 0); err != nil {
		return err
	}
	return s.repo.Reject(ctx, id, reviewer, reason)
}
