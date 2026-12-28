package repository

import (
	"context"
	"database/sql"
	"errors"

	"github.com/ireuven89/routewise/internal/models"
)

var (
	ErrCredentialNotFound = errors.New("credential not found")
	// ErrCredentialStateChanged: the review matched nothing because the document was already
	// reviewed (or is no longer in a state this decision applies to).
	ErrCredentialStateChanged = errors.New("credential was already reviewed")
)

// organizationBadgeSQL yields the badge ('licensed', 'certified' or ”) of the organization
// aliased o. It counts approved, unexpired documents, in the organization's own trade, of
// technicians who are still active. In the electrical trade only a licence counts.
const organizationBadgeSQL = `
	CASE WHEN EXISTS (
		SELECT 1 FROM credentials c JOIN workers w ON w.id = c.worker_id
		WHERE c.organization_id = o.id AND w.is_active AND c.trade = o.industry
		  AND c.status = 'approved'
		  AND (c.expires_on IS NULL OR c.expires_on >= (NOW() AT TIME ZONE 'Asia/Jerusalem')::date)
		  AND (o.industry <> 'electrical' OR c.kind = 'license')
	) THEN CASE WHEN o.industry = 'electrical' THEN 'licensed' ELSE 'certified' END
	ELSE '' END`

type CredentialRepository struct {
	db *sql.DB
}

func NewCredentialRepository(db *sql.DB) *CredentialRepository {
	return &CredentialRepository{db: db}
}

const credentialSelect = `
	SELECT c.id, c.organization_id, o.name, c.worker_id, COALESCE(w.name, ''), c.kind, COALESCE(c.trade, ''),
	       c.number, c.grade, to_char(c.expires_on, 'YYYY-MM-DD'), c.s3_key, c.file_name, c.mime_type,
	       c.file_size, c.status, c.reject_reason, c.reviewed_by, c.reviewed_at, c.created_at
	FROM credentials c
	JOIN organizations o ON o.id = c.organization_id
	LEFT JOIN workers w ON w.id = c.worker_id`

func scanCredential(scan func(...interface{}) error) (*models.Credential, error) {
	c := &models.Credential{}
	var workerID sql.NullInt64
	var expiresOn, reviewedBy sql.NullString
	var reviewedAt sql.NullTime
	if err := scan(
		&c.ID, &c.OrganizationID, &c.OrganizationName, &workerID, &c.WorkerName, &c.Kind, &c.Trade,
		&c.Number, &c.Grade, &expiresOn, &c.S3Key, &c.FileName, &c.MimeType,
		&c.FileSize, &c.Status, &c.RejectReason, &reviewedBy, &reviewedAt, &c.CreatedAt,
	); err != nil {
		return nil, err
	}
	if workerID.Valid {
		id := uint(workerID.Int64)
		c.WorkerID = &id
	}
	if expiresOn.Valid {
		c.ExpiresOn = &expiresOn.String
	}
	if reviewedBy.Valid {
		c.ReviewedBy = &reviewedBy.String
	}
	if reviewedAt.Valid {
		c.ReviewedAt = &reviewedAt.Time
	}
	return c, nil
}

func (r *CredentialRepository) list(ctx context.Context, tail string, args ...interface{}) ([]*models.Credential, error) {
	rows, err := r.db.QueryContext(ctx, credentialSelect+tail, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*models.Credential{}
	for rows.Next() {
		c, err := scanCredential(rows.Scan)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// WorkerInOrganization reports whether the technician belongs to the organization.
func (r *CredentialRepository) WorkerInOrganization(ctx context.Context, workerID, orgID uint) (bool, error) {
	var ok bool
	err := r.db.QueryRowContext(ctx,
		`SELECT EXISTS (SELECT 1 FROM workers WHERE id = $1 AND organization_id = $2)`, workerID, orgID).Scan(&ok)
	return ok, err
}

func (r *CredentialRepository) Create(ctx context.Context, c *models.Credential) error {
	return r.db.QueryRowContext(ctx, `
		INSERT INTO credentials (organization_id, worker_id, kind, trade, number, grade, expires_on,
		                         s3_key, file_name, mime_type, file_size, created_by)
		VALUES ($1, $2, $3, NULLIF($4, ''), $5, $6, $7, $8, $9, $10, $11, $12)
		RETURNING id, status, created_at`,
		c.OrganizationID, c.WorkerID, c.Kind, c.Trade, c.Number, c.Grade, c.ExpiresOn,
		c.S3Key, c.FileName, c.MimeType, c.FileSize, c.CreatedBy,
	).Scan(&c.ID, &c.Status, &c.CreatedAt)
}

func (r *CredentialRepository) ListForOrganization(ctx context.Context, orgID uint) ([]*models.Credential, error) {
	return r.list(ctx, ` WHERE c.organization_id = $1 ORDER BY c.created_at DESC, c.id DESC`, orgID)
}

// ListByStatus is the staff review list, oldest first so nobody waits behind newer uploads.
func (r *CredentialRepository) ListByStatus(ctx context.Context, status models.CredentialStatus) ([]*models.Credential, error) {
	return r.list(ctx, ` WHERE c.status = $1 ORDER BY c.created_at, c.id LIMIT 200`, status)
}

// Get returns a credential; orgID 0 means any organization (staff).
func (r *CredentialRepository) Get(ctx context.Context, id, orgID uint) (*models.Credential, error) {
	c, err := scanCredential(r.db.QueryRowContext(ctx,
		credentialSelect+` WHERE c.id = $1 AND ($2 = 0 OR c.organization_id = $2)`, id, orgID).Scan)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrCredentialNotFound
	}
	return c, err
}

func (r *CredentialRepository) Delete(ctx context.Context, id, orgID uint) error {
	res, err := r.db.ExecContext(ctx, `DELETE FROM credentials WHERE id = $1 AND organization_id = $2`, id, orgID)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return ErrCredentialNotFound
	}
	return nil
}

// Approve applies to a document waiting for review.
func (r *CredentialRepository) Approve(ctx context.Context, id uint, reviewer string) error {
	return r.review(ctx, `
		UPDATE credentials SET status = 'approved', reject_reason = '', reviewed_by = $2, reviewed_at = NOW()
		WHERE id = $1 AND status = 'pending'`, id, reviewer)
}

// Reject applies to a document waiting for review, or takes back an earlier approval.
func (r *CredentialRepository) Reject(ctx context.Context, id uint, reviewer, reason string) error {
	return r.review(ctx, `
		UPDATE credentials SET status = 'rejected', reject_reason = $3, reviewed_by = $2, reviewed_at = NOW()
		WHERE id = $1 AND status IN ('pending', 'approved')`, id, reviewer, reason)
}

func (r *CredentialRepository) review(ctx context.Context, query string, args ...interface{}) error {
	res, err := r.db.ExecContext(ctx, query, args...)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return ErrCredentialStateChanged
	}
	return nil
}
