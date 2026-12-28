package repository

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/ireuven89/routewise/internal/models"
)

var (
	ErrFeeCheckoutNotFound = errors.New("fee checkout not found")
	// ErrFeeCheckoutStateChanged: a webhook's change no longer fits the checkout (e.g. it was
	// already paid). The event is still recorded.
	ErrFeeCheckoutStateChanged = errors.New("fee checkout state changed")
)

const feeCheckoutSelect = `
	SELECT id, statement_id, organization_id, provider, external_id, checkout_url, amount_agorot,
	       currency, status, created_by, created_at, paid_at
	FROM fee_checkouts
`

func scanFeeCheckout(row rowScanner) (*models.FeeCheckout, error) {
	c := &models.FeeCheckout{}
	var createdBy sql.NullInt64
	err := row.Scan(&c.ID, &c.StatementID, &c.OrganizationID, &c.Provider, &c.ExternalID,
		&c.CheckoutURL, &c.AmountAgorot, &c.Currency, &c.Status, &createdBy, &c.CreatedAt, &c.PaidAt)
	if err != nil {
		return nil, err
	}
	if createdBy.Valid {
		v := uint(createdBy.Int64)
		c.CreatedBy = &v
	}
	return c, nil
}

// CreateCheckout records a checkout before it is opened at the payment provider.
func (r *FeeStatementRepository) CreateCheckout(ctx context.Context, c *models.FeeCheckout) error {
	if c.Currency == "" {
		c.Currency = "ILS"
	}
	if c.Status == "" {
		c.Status = models.FeeCheckoutPending
	}
	return r.db.QueryRowContext(ctx, `
		INSERT INTO fee_checkouts (statement_id, organization_id, provider, amount_agorot, currency, status, created_by)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		RETURNING id, created_at`,
		c.StatementID, c.OrganizationID, c.Provider, c.AmountAgorot, c.Currency, c.Status, c.CreatedBy,
	).Scan(&c.ID, &c.CreatedAt)
}

// SetCheckoutRef stores the provider's id and payment page for a checkout.
func (r *FeeStatementRepository) SetCheckoutRef(ctx context.Context, id uint, externalID, checkoutURL string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE fee_checkouts SET external_id = $1, checkout_url = $2 WHERE id = $3`,
		externalID, checkoutURL, id)
	return err
}

// FindReusableCheckout returns the newest pending checkout of a statement, opened at the
// provider since the given time for the given amount, or nil when there is none. Reusing it
// keeps a second click on "Pay now" from opening a second charge.
func (r *FeeStatementRepository) FindReusableCheckout(ctx context.Context, statementID uint, provider string, amountAgorot int64, since time.Time) (*models.FeeCheckout, error) {
	c, err := scanFeeCheckout(r.db.QueryRowContext(ctx, feeCheckoutSelect+`
		WHERE statement_id = $1 AND provider = $2 AND amount_agorot = $3 AND created_at >= $4
		  AND status = 'pending' AND checkout_url IS NOT NULL
		ORDER BY created_at DESC, id DESC LIMIT 1`,
		statementID, provider, amountAgorot, since))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return c, err
}

// FindCheckoutByExternalID finds the checkout a provider webhook is about.
func (r *FeeStatementRepository) FindCheckoutByExternalID(ctx context.Context, provider, externalID string) (*models.FeeCheckout, error) {
	c, err := scanFeeCheckout(r.db.QueryRowContext(ctx,
		feeCheckoutSelect+` WHERE provider = $1 AND external_id = $2`, provider, externalID))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrFeeCheckoutNotFound
	}
	return c, err
}

// CheckoutWebhookRecord is a provider webhook about a fee checkout and what it changes.
type CheckoutWebhookRecord struct {
	CheckoutID *uint // nil when the webhook names no checkout we know: recorded only
	Provider   string
	EventID    string
	EventType  string
	Payload    []byte
	// Action: WebhookMarkPaid marks the checkout and its statement paid, WebhookMarkFailed
	// marks the checkout failed, WebhookRecordOnly records the event.
	Action WebhookAction
	At     time.Time
}

// ApplyCheckoutWebhook records a webhook event and applies its action in one transaction,
// like PaymentRepository.ApplyWebhook: an event is never marked handled unless its change was
// saved too.
//
// fresh is false for a redelivery of an event already applied. When the change no longer fits,
// the event (and whatever did fit) is still saved and an error says what didn't:
// ErrFeeCheckoutStateChanged when the checkout was already paid (or, for "failed", is no
// longer pending), ErrFeeStatementStateChanged when the checkout was paid but its statement
// had been paid another way, so the organization paid twice.
func (r *FeeStatementRepository) ApplyCheckoutWebhook(ctx context.Context, w CheckoutWebhookRecord) (fresh bool, err error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after Commit

	var payload interface{}
	if len(w.Payload) > 0 {
		payload = w.Payload
	}
	res, err := tx.ExecContext(ctx, `
		INSERT INTO fee_checkout_events (checkout_id, provider, external_event_id, event_type, payload)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (provider, external_event_id) DO NOTHING`,
		w.CheckoutID, w.Provider, w.EventID, w.EventType, payload)
	if err != nil {
		return false, err
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return false, err
	}

	var applyErr error
	if w.CheckoutID != nil {
		switch w.Action {
		case WebhookMarkPaid:
			applyErr = markCheckoutPaid(ctx, tx, *w.CheckoutID, w.Provider, w.At)
		case WebhookMarkFailed:
			applyErr = guardedUpdate(ctx, tx,
				`UPDATE fee_checkouts SET status = 'failed' WHERE id = $1 AND status = 'pending'`, *w.CheckoutID)
			if errors.Is(applyErr, ErrPaymentStateChanged) {
				applyErr = ErrFeeCheckoutStateChanged
			}
		}
	}
	if applyErr != nil && !errors.Is(applyErr, ErrFeeCheckoutStateChanged) && !errors.Is(applyErr, ErrFeeStatementStateChanged) {
		return false, applyErr
	}
	if err := tx.Commit(); err != nil {
		return false, err
	}
	return true, applyErr
}

// markCheckoutPaid marks the checkout paid (a failed attempt can still succeed on the
// provider's page), then its statement, recording the provider and its checkout id as who
// marked it and the reference.
func markCheckoutPaid(ctx context.Context, tx *sql.Tx, checkoutID uint, provider string, at time.Time) error {
	var statementID uint
	var externalID sql.NullString
	err := tx.QueryRowContext(ctx, `
		UPDATE fee_checkouts SET status = 'paid', paid_at = $1
		WHERE id = $2 AND status <> 'paid'
		RETURNING statement_id, external_id`, at, checkoutID).Scan(&statementID, &externalID)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrFeeCheckoutStateChanged
	}
	if err != nil {
		return err
	}
	var ref *string
	if externalID.Valid {
		ref = &externalID.String
	}
	err = guardedUpdate(ctx, tx, `
		UPDATE fee_statements SET status = 'paid', paid_at = $1, paid_reference = $2, marked_paid_by = $3
		WHERE id = $4 AND status = 'open'`, at, ref, provider, statementID)
	if errors.Is(err, ErrPaymentStateChanged) {
		return ErrFeeStatementStateChanged
	}
	return err
}
