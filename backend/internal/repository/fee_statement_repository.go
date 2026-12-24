package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/ireuven89/routewise/internal/models"
	"github.com/lib/pq"
)

var (
	ErrFeeStatementNotFound = errors.New("fee statement not found")
	// ErrFeeStatementStateChanged: marking paid matched nothing because it's already paid.
	ErrFeeStatementStateChanged = errors.New("fee statement state changed")
)

// FeeStatementRepository bills organizations the platform fee on payments they collected
// themselves (collected_via = 'direct'). Gateway payments are never billed here: the gateway
// split RouteWise's fee off already.
type FeeStatementRepository struct {
	db *sql.DB
}

func NewFeeStatementRepository(db *sql.DB) *FeeStatementRepository {
	return &FeeStatementRepository{db: db}
}

// FeePeriod is one statement period: [Start, End) as instants, plus the dates stored on the
// statement.
type FeePeriod struct {
	Start, End         time.Time
	StartDate, EndDate string // YYYY-MM-DD
}

// What is billable, before a statement claims it:
//   - a charge: a direct payment, paid (or since refunded) before the period ended, not yet
//     on a statement. Its fee is taken on the amount net of every refund so far.
//   - a credit: a refund, made before the period ended, of a direct payment that an earlier
//     statement already billed. Refunds of not-yet-billed payments need no credit, the charge
//     is already net of them.
const (
	unbilledChargesWhere = `
		p.organization_id = $1 AND p.collected_via = 'direct' AND p.status IN ('paid', 'refunded')
		AND p.fee_statement_id IS NULL AND p.paid_at < $2`
	unbilledCreditsWhere = `
		p.organization_id = $1 AND p.collected_via = 'direct' AND p.fee_statement_id IS NOT NULL
		AND r.fee_statement_id IS NULL AND r.created_at < $2`
)

// OrganizationsWithUnbilledFees lists the organizations that have charges or credits not yet on
// a statement, up to end.
func (r *FeeStatementRepository) OrganizationsWithUnbilledFees(ctx context.Context, end time.Time) ([]uint, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT organization_id FROM payments
		WHERE collected_via = 'direct' AND status IN ('paid', 'refunded')
		  AND fee_statement_id IS NULL AND paid_at < $1
		UNION
		SELECT p.organization_id FROM payment_refunds r JOIN payments p ON p.id = r.payment_id
		WHERE p.collected_via = 'direct' AND p.fee_statement_id IS NOT NULL
		  AND r.fee_statement_id IS NULL AND r.created_at < $1
		ORDER BY 1`, end)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []uint
	for rows.Next() {
		var id uint
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// IssueStatement bills an organization everything unbilled up to the period's end, in one
// transaction. It returns nil (and issues nothing) when the organization already has a
// statement for the period, or when nothing positive is owed; in the latter case charges and
// credits roll forward to the next period.
func (r *FeeStatementRepository) IssueStatement(ctx context.Context, organizationID uint, period FeePeriod) (*models.FeeStatement, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after Commit

	// One issuer per organization at a time.
	if _, err := tx.ExecContext(ctx, `SELECT id FROM organizations WHERE id = $1 FOR UPDATE`, organizationID); err != nil {
		return nil, err
	}
	var exists bool
	if err := tx.QueryRowContext(ctx,
		`SELECT EXISTS (SELECT 1 FROM fee_statements WHERE organization_id = $1 AND period_start = $2)`,
		organizationID, period.StartDate).Scan(&exists); err != nil {
		return nil, err
	}
	if exists {
		return nil, nil
	}

	var lines []models.FeeStatementLine
	var chargedIDs, creditedIDs []int64
	var fee, collected int64

	// Locking the payments holds off refunds on them until the statement is saved, so a refund
	// is either already in the net amount below or arrives after (and is credited later).
	rows, err := tx.QueryContext(ctx, `
		SELECT p.id, p.amount_agorot, p.refunded_agorot, p.platform_fee_bps, p.method, p.paid_at,
		       COALESCE(j.title, ''), COALESCE(c.name, '')
		FROM payments p
		LEFT JOIN jobs j ON j.id = p.job_id
		LEFT JOIN customers c ON c.id = j.customer_id
		WHERE `+unbilledChargesWhere+`
		ORDER BY p.paid_at, p.id
		FOR UPDATE OF p`, organizationID, period.End)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var l models.FeeStatementLine
		var id, amount, refunded int64
		var bps int
		if err := rows.Scan(&id, &amount, &refunded, &bps, &l.Method, &l.OccurredAt, &l.JobTitle, &l.CustomerName); err != nil {
			rows.Close()
			return nil, err
		}
		pid := uint(id)
		l.Kind, l.PaymentID = models.FeeLineCharge, &pid
		l.AmountAgorot = amount - refunded
		l.FeeAgorot = models.PlatformFee(l.AmountAgorot, bps)
		fee += l.FeeAgorot
		collected += l.AmountAgorot
		lines = append(lines, l)
		chargedIDs = append(chargedIDs, id)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}

	rows, err = tx.QueryContext(ctx, `
		SELECT r.id, r.payment_id, r.amount_agorot, r.fee_credit_agorot, r.created_at, p.method,
		       COALESCE(j.title, ''), COALESCE(c.name, '')
		FROM payment_refunds r
		JOIN payments p ON p.id = r.payment_id
		LEFT JOIN jobs j ON j.id = p.job_id
		LEFT JOIN customers c ON c.id = j.customer_id
		WHERE `+unbilledCreditsWhere+`
		ORDER BY r.created_at, r.id
		FOR UPDATE OF r`, organizationID, period.End)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var l models.FeeStatementLine
		var rid, pid, credit int64
		var at time.Time
		if err := rows.Scan(&rid, &pid, &l.AmountAgorot, &credit, &at, &l.Method, &l.JobTitle, &l.CustomerName); err != nil {
			rows.Close()
			return nil, err
		}
		refundID, paymentID := uint(rid), uint(pid)
		l.Kind, l.RefundID, l.PaymentID, l.OccurredAt = models.FeeLineCredit, &refundID, &paymentID, &at
		l.FeeAgorot = -credit
		fee -= credit
		collected -= l.AmountAgorot
		lines = append(lines, l)
		creditedIDs = append(creditedIDs, rid)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}

	if fee <= 0 {
		return nil, nil
	}

	st := &models.FeeStatement{
		OrganizationID: organizationID, Currency: "ILS", Status: models.FeeStatementOpen,
		CollectedAgorot: collected, FeeAgorot: fee,
	}
	err = tx.QueryRowContext(ctx, `
		INSERT INTO fee_statements (organization_id, period_start, period_end, currency, collected_agorot, fee_agorot)
		VALUES ($1, $2, $3, 'ILS', $4, $5)
		RETURNING id, period_start, period_end, created_at`,
		organizationID, period.StartDate, period.EndDate, collected, fee,
	).Scan(&st.ID, &st.PeriodStart, &st.PeriodEnd, &st.CreatedAt)
	if err != nil {
		return nil, err
	}
	st.Month = st.PeriodStart.Format("2006-01")

	for i := range lines {
		l := &lines[i]
		l.StatementID = st.ID
		if err := tx.QueryRowContext(ctx, `
			INSERT INTO fee_statement_lines
				(statement_id, kind, payment_id, refund_id, job_title, customer_name, method, occurred_at, amount_agorot, fee_agorot)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
			RETURNING id`,
			st.ID, l.Kind, l.PaymentID, l.RefundID, l.JobTitle, l.CustomerName, l.Method, l.OccurredAt,
			l.AmountAgorot, l.FeeAgorot).Scan(&l.ID); err != nil {
			return nil, err
		}
	}

	if len(chargedIDs) > 0 {
		if _, err := tx.ExecContext(ctx,
			`UPDATE payments SET fee_statement_id = $1 WHERE id = ANY($2)`, st.ID, pq.Array(chargedIDs)); err != nil {
			return nil, err
		}
	}
	// Refunds are settled by this statement if it credited them, or if it billed their payment
	// (whose net amount already reflects them).
	if _, err := tx.ExecContext(ctx, `
		UPDATE payment_refunds SET fee_statement_id = $1
		WHERE fee_statement_id IS NULL AND (payment_id = ANY($2) OR id = ANY($3))`,
		st.ID, pq.Array(chargedIDs), pq.Array(creditedIDs)); err != nil {
		return nil, err
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	st.Lines = lines
	return st, nil
}

// UnbilledFee is what an organization owes that no statement has claimed yet.
func (r *FeeStatementRepository) UnbilledFee(ctx context.Context, organizationID uint, until time.Time) (int64, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT p.amount_agorot - p.refunded_agorot, p.platform_fee_bps FROM payments p
		WHERE `+unbilledChargesWhere, organizationID, until)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	var fee int64
	for rows.Next() {
		var net int64
		var bps int
		if err := rows.Scan(&net, &bps); err != nil {
			return 0, err
		}
		fee += models.PlatformFee(net, bps)
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}
	var credits int64
	err = r.db.QueryRowContext(ctx, `
		SELECT COALESCE(SUM(r.fee_credit_agorot), 0)
		FROM payment_refunds r JOIN payments p ON p.id = r.payment_id
		WHERE `+unbilledCreditsWhere, organizationID, until).Scan(&credits)
	return fee - credits, err
}

// FeeStatementFilters narrows ListStatements. Zero values mean "any".
type FeeStatementFilters struct {
	OrganizationID uint
	Status         models.FeeStatementStatus
	PeriodStart    string // YYYY-MM-DD
}

const feeStatementSelect = `
	SELECT s.id, s.organization_id, COALESCE(o.name, ''), s.period_start, s.period_end, s.currency,
	       s.collected_agorot, s.fee_agorot, s.status, s.paid_at, s.paid_reference, s.marked_paid_by,
	       s.created_at
	FROM fee_statements s
	LEFT JOIN organizations o ON o.id = s.organization_id
`

func scanFeeStatement(row rowScanner) (*models.FeeStatement, error) {
	s := &models.FeeStatement{}
	err := row.Scan(&s.ID, &s.OrganizationID, &s.OrganizationName, &s.PeriodStart, &s.PeriodEnd,
		&s.Currency, &s.CollectedAgorot, &s.FeeAgorot, &s.Status, &s.PaidAt, &s.PaidReference,
		&s.MarkedPaidBy, &s.CreatedAt)
	if err != nil {
		return nil, err
	}
	s.Month = s.PeriodStart.Format("2006-01")
	return s, nil
}

func (r *FeeStatementRepository) ListStatements(ctx context.Context, f FeeStatementFilters) ([]*models.FeeStatement, error) {
	query := feeStatementSelect + ` WHERE TRUE`
	var args []interface{}
	add := func(cond string, v interface{}) {
		args = append(args, v)
		query += fmt.Sprintf(" AND "+cond, len(args))
	}
	if f.OrganizationID != 0 {
		add("s.organization_id = $%d", f.OrganizationID)
	}
	if f.Status != "" {
		add("s.status = $%d", f.Status)
	}
	if f.PeriodStart != "" {
		add("s.period_start = $%d", f.PeriodStart)
	}
	query += ` ORDER BY s.period_start DESC, o.name, s.id`

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*models.FeeStatement{}
	for rows.Next() {
		s, err := scanFeeStatement(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// FindStatement loads a statement with its lines. organizationID 0 means any organization
// (platform admins).
func (r *FeeStatementRepository) FindStatement(ctx context.Context, id, organizationID uint) (*models.FeeStatement, error) {
	query := feeStatementSelect + ` WHERE s.id = $1`
	args := []interface{}{id}
	if organizationID != 0 {
		query += ` AND s.organization_id = $2`
		args = append(args, organizationID)
	}
	s, err := scanFeeStatement(r.db.QueryRowContext(ctx, query, args...))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrFeeStatementNotFound
	}
	if err != nil {
		return nil, err
	}

	rows, err := r.db.QueryContext(ctx, `
		SELECT id, statement_id, kind, payment_id, refund_id, job_title, customer_name, method,
		       occurred_at, amount_agorot, fee_agorot
		FROM fee_statement_lines WHERE statement_id = $1 ORDER BY id`, s.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	s.Lines = []models.FeeStatementLine{}
	for rows.Next() {
		var l models.FeeStatementLine
		var paymentID, refundID sql.NullInt64
		if err := rows.Scan(&l.ID, &l.StatementID, &l.Kind, &paymentID, &refundID, &l.JobTitle,
			&l.CustomerName, &l.Method, &l.OccurredAt, &l.AmountAgorot, &l.FeeAgorot); err != nil {
			return nil, err
		}
		if paymentID.Valid {
			v := uint(paymentID.Int64)
			l.PaymentID = &v
		}
		if refundID.Valid {
			v := uint(refundID.Int64)
			l.RefundID = &v
		}
		s.Lines = append(s.Lines, l)
	}
	return s, rows.Err()
}

// MarkStatementPaid records that RouteWise received the organization's payment.
func (r *FeeStatementRepository) MarkStatementPaid(ctx context.Context, id uint, reference *string, by string, at time.Time) error {
	res, err := r.db.ExecContext(ctx, `
		UPDATE fee_statements SET status = 'paid', paid_at = $1, paid_reference = $2, marked_paid_by = $3
		WHERE id = $4 AND status = 'open'`, at, reference, by, id)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrFeeStatementStateChanged
	}
	return nil
}

// UnpaidJobFilters selects the audit flags. CompletedBefore is required.
type UnpaidJobFilters struct {
	OrganizationID  uint       // 0: every organization
	CompletedBefore time.Time  // flag only jobs completed before this
	CompletedSince  *time.Time // ignore jobs completed before this (e.g. before payments launched)
	Limit           int
}

// UnpaidCompletedJobs lists priced, completed jobs that have no paid (or refunded) payment.
//
// jobs.completed_at is a TIMESTAMP without time zone holding the server's local wall clock,
// so the bounds are passed in time.Local to compare like with like.
func (r *FeeStatementRepository) UnpaidCompletedJobs(ctx context.Context, f UnpaidJobFilters) ([]models.UnpaidCompletedJob, error) {
	query := `
		SELECT j.id, j.organization_id, COALESCE(o.name, ''), j.title, COALESCE(c.name, ''),
		       j.price, j.completed_at,
		       (SELECT p.status FROM payments p WHERE p.job_id = j.id ORDER BY p.created_at DESC, p.id DESC LIMIT 1)
		FROM jobs j
		JOIN organizations o ON o.id = j.organization_id
		LEFT JOIN customers c ON c.id = j.customer_id
		WHERE j.status = 'completed' AND j.price > 0 AND j.completed_at IS NOT NULL
		  AND j.completed_at < $1
		  AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.job_id = j.id AND p.status IN ('paid', 'refunded'))`
	args := []interface{}{f.CompletedBefore.In(time.Local)}
	if f.OrganizationID != 0 {
		args = append(args, f.OrganizationID)
		query += fmt.Sprintf(" AND j.organization_id = $%d", len(args))
	}
	if f.CompletedSince != nil {
		args = append(args, f.CompletedSince.In(time.Local))
		query += fmt.Sprintf(" AND j.completed_at >= $%d", len(args))
	}
	limit := f.Limit
	if limit <= 0 {
		limit = 500
	}
	args = append(args, limit)
	query += fmt.Sprintf(" ORDER BY j.completed_at, j.id LIMIT $%d", len(args))

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.UnpaidCompletedJob{}
	for rows.Next() {
		var j models.UnpaidCompletedJob
		var price float64
		if err := rows.Scan(&j.JobID, &j.OrganizationID, &j.OrganizationName, &j.Title, &j.CustomerName,
			&price, &j.CompletedAt, &j.PaymentStatus); err != nil {
			return nil, err
		}
		j.PriceAgorot = int64(math.Round(price * 100))
		out = append(out, j)
	}
	return out, rows.Err()
}
