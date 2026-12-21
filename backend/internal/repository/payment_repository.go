package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/ireuven89/routewise/internal/models"
	"github.com/lib/pq"
)

var (
	ErrPaymentNotFound = errors.New("payment not found")
	// ErrOpenPaymentExists: the job already has a pending or paid payment.
	ErrOpenPaymentExists = errors.New("job already has an open payment")
	// ErrPaymentStateChanged: a guarded update matched nothing because the payment moved on.
	ErrPaymentStateChanged = errors.New("payment state changed")
)

type PaymentRepository struct {
	db *sql.DB
}

func NewPaymentRepository(db *sql.DB) *PaymentRepository {
	return &PaymentRepository{db: db}
}

// PaymentFilters narrows List. Zero values mean "any".
type PaymentFilters struct {
	JobID  uint
	Status models.PaymentStatus
	From   *time.Time // created_at >= From
	To     *time.Time // created_at <  To
}

const paymentSelect = `
	SELECT p.id, p.organization_id, p.job_id, p.created_by, p.amount_agorot, p.currency,
	       p.platform_fee_bps, p.refunded_agorot, p.status, p.method, p.collected_via,
	       p.provider, p.external_id, p.payment_url, p.paid_at, p.cancelled_at, p.refunded_at,
	       p.created_at, p.updated_at,
	       COALESCE(j.title, ''), COALESCE(c.name, '')
	FROM payments p
	LEFT JOIN jobs j ON j.id = p.job_id
	LEFT JOIN customers c ON c.id = j.customer_id
`

func scanPayment(row rowScanner) (*models.Payment, error) {
	p := &models.Payment{}
	var createdBy sql.NullInt64
	err := row.Scan(
		&p.ID, &p.OrganizationID, &p.JobID, &createdBy, &p.AmountAgorot, &p.Currency,
		&p.PlatformFeeBps, &p.RefundedAgorot, &p.Status, &p.Method, &p.CollectedVia,
		&p.Provider, &p.ExternalID, &p.PaymentURL, &p.PaidAt, &p.CancelledAt, &p.RefundedAt,
		&p.CreatedAt, &p.UpdatedAt,
		&p.JobTitle, &p.CustomerName,
	)
	if err != nil {
		return nil, err
	}
	if createdBy.Valid {
		v := uint(createdBy.Int64)
		p.CreatedBy = &v
	}
	return p.WithSplit(), nil
}

// FeeBpsForOrganization returns the organization's platform fee rate.
func (r *PaymentRepository) FeeBpsForOrganization(ctx context.Context, organizationID uint) (int, error) {
	var bps int
	err := r.db.QueryRowContext(ctx,
		`SELECT platform_fee_bps FROM organizations WHERE id = $1`, organizationID).Scan(&bps)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, fmt.Errorf("organization %d not found", organizationID)
	}
	return bps, err
}

// Create inserts a pending payment. A second open payment for the same job is rejected by
// the payments_one_open_per_job index and reported as ErrOpenPaymentExists.
func (r *PaymentRepository) Create(ctx context.Context, p *models.Payment) error {
	err := r.db.QueryRowContext(ctx, `
		INSERT INTO payments
			(organization_id, job_id, created_by, amount_agorot, currency, platform_fee_bps,
			 status, provider, external_id, payment_url)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		RETURNING id, created_at, updated_at`,
		p.OrganizationID, p.JobID, p.CreatedBy, p.AmountAgorot, p.Currency, p.PlatformFeeBps,
		p.Status, p.Provider, p.ExternalID, p.PaymentURL,
	).Scan(&p.ID, &p.CreatedAt, &p.UpdatedAt)
	if isUniqueViolation(err, "payments_one_open_per_job") {
		return ErrOpenPaymentExists
	}
	return err
}

// SetGatewayRef stores the provider's id and payment link once the gateway created them.
func (r *PaymentRepository) SetGatewayRef(ctx context.Context, id uint, externalID, paymentURL *string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE payments SET external_id = $1, payment_url = $2, updated_at = NOW() WHERE id = $3`,
		externalID, paymentURL, id)
	return err
}

func (r *PaymentRepository) FindByID(ctx context.Context, id, organizationID uint) (*models.Payment, error) {
	p, err := scanPayment(r.db.QueryRowContext(ctx,
		paymentSelect+` WHERE p.id = $1 AND p.organization_id = $2`, id, organizationID))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrPaymentNotFound
	}
	return p, err
}

// FindByExternalID looks a payment up by the provider's id (used by webhooks, which carry no
// organization).
func (r *PaymentRepository) FindByExternalID(ctx context.Context, provider, externalID string) (*models.Payment, error) {
	p, err := scanPayment(r.db.QueryRowContext(ctx,
		paymentSelect+` WHERE p.provider = $1 AND p.external_id = $2`, provider, externalID))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrPaymentNotFound
	}
	return p, err
}

func (r *PaymentRepository) List(ctx context.Context, organizationID uint, f PaymentFilters) ([]*models.Payment, error) {
	query := paymentSelect + ` WHERE p.organization_id = $1`
	args := []interface{}{organizationID}
	add := func(cond string, v interface{}) {
		args = append(args, v)
		query += fmt.Sprintf(" AND "+cond, len(args))
	}
	if f.JobID != 0 {
		add("p.job_id = $%d", f.JobID)
	}
	if f.Status != "" {
		add("p.status = $%d", f.Status)
	}
	if f.From != nil {
		add("p.created_at >= $%d", *f.From)
	}
	if f.To != nil {
		add("p.created_at < $%d", *f.To)
	}
	query += ` ORDER BY p.created_at DESC, p.id DESC`

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	payments := []*models.Payment{}
	for rows.Next() {
		p, err := scanPayment(rows)
		if err != nil {
			return nil, err
		}
		payments = append(payments, p)
	}
	return payments, rows.Err()
}

// MarkPaid moves a pending payment to paid. It only matches a pending payment, so a racing
// webhook and a manual "mark paid" can't both apply.
func (r *PaymentRepository) MarkPaid(ctx context.Context, id uint, method *string, via models.CollectedVia, at time.Time) error {
	return r.guardedUpdate(ctx, `
		UPDATE payments
		SET status = 'paid', method = COALESCE($1, method), collected_via = $2, paid_at = $3, updated_at = $3
		WHERE id = $4 AND status = 'pending'`,
		method, via, at, id)
}

// MarkFailed records a failed charge on a pending payment.
func (r *PaymentRepository) MarkFailed(ctx context.Context, id uint, at time.Time) error {
	return r.guardedUpdate(ctx,
		`UPDATE payments SET status = 'failed', updated_at = $1 WHERE id = $2 AND status = 'pending'`, at, id)
}

// Cancel withdraws a pending payment request.
func (r *PaymentRepository) Cancel(ctx context.Context, id, organizationID uint, at time.Time) error {
	return r.guardedUpdate(ctx, `
		UPDATE payments SET status = 'cancelled', cancelled_at = $1, updated_at = $1
		WHERE id = $2 AND organization_id = $3 AND status = 'pending'`,
		at, id, organizationID)
}

// AddRefund adds a refund to a paid payment. The guard re-checks the remaining amount in SQL so
// two concurrent refunds can't exceed what was paid; a full refund flips the status.
func (r *PaymentRepository) AddRefund(ctx context.Context, id uint, amountAgorot int64, at time.Time) error {
	return r.guardedUpdate(ctx, `
		UPDATE payments
		SET refunded_agorot = refunded_agorot + $1,
		    status = CASE WHEN refunded_agorot + $1 = amount_agorot THEN 'refunded' ELSE status END,
		    refunded_at = $2, updated_at = $2
		WHERE id = $3 AND status = 'paid' AND refunded_agorot + $1 <= amount_agorot`,
		amountAgorot, at, id)
}

// RecordEvent stores a webhook event. It reports false when the event was already recorded
// (a redelivery), so the caller applies each event once.
func (r *PaymentRepository) RecordEvent(ctx context.Context, paymentID *uint, provider, externalEventID, eventType string, payload []byte) (bool, error) {
	var jsonPayload interface{}
	if len(payload) > 0 {
		jsonPayload = payload
	}
	res, err := r.db.ExecContext(ctx, `
		INSERT INTO payment_events (payment_id, provider, external_event_id, event_type, payload)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (provider, external_event_id) DO NOTHING`,
		paymentID, provider, externalEventID, eventType, jsonPayload)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

func (r *PaymentRepository) guardedUpdate(ctx context.Context, query string, args ...interface{}) error {
	res, err := r.db.ExecContext(ctx, query, args...)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrPaymentStateChanged
	}
	return nil
}

func isUniqueViolation(err error, constraint string) bool {
	var pqErr *pq.Error
	return errors.As(err, &pqErr) && pqErr.Code == "23505" && pqErr.Constraint == constraint
}
