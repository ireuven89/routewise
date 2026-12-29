package repository

import (
	"context"
	"database/sql"
	"time"

	"github.com/ireuven89/routewise/internal/models"
)

// AdminDashboardRepository reads across every organization, for RouteWise staff only.
type AdminDashboardRepository struct {
	db *sql.DB
}

func NewAdminDashboardRepository(db *sql.DB) *AdminDashboardRepository {
	return &AdminDashboardRepository{db: db}
}

// Payments lists payments paid in [from, to), plus unpaid ones requested in it, newest first.
func (r *AdminDashboardRepository) Payments(ctx context.Context, from, to time.Time) ([]models.AdminPayment, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT p.id, p.organization_id, o.name, p.job_id, COALESCE(j.title, ''),
		       COALESCE(j.metadata->>'source' = 'service_request', FALSE), COALESCE(c.name, ''),
		       p.amount_agorot, p.refunded_agorot, p.platform_fee_bps, p.status, p.method,
		       COALESCE(p.paid_at, p.created_at),
		       COALESCE(p.collected_via = 'gateway' OR s.status = 'paid', FALSE)
		FROM payments p
		JOIN organizations o ON o.id = p.organization_id
		LEFT JOIN jobs j ON j.id = p.job_id
		LEFT JOIN customers c ON c.id = j.customer_id
		LEFT JOIN fee_statements s ON s.id = p.fee_statement_id
		WHERE COALESCE(p.paid_at, p.created_at) >= $1 AND COALESCE(p.paid_at, p.created_at) < $2
		ORDER BY COALESCE(p.paid_at, p.created_at) DESC, p.id DESC`, from, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.AdminPayment{}
	for rows.Next() {
		var p models.AdminPayment
		var bps int
		var received bool
		if err := rows.Scan(&p.ID, &p.OrganizationID, &p.OrganizationName, &p.JobID, &p.JobTitle, &p.FromRequest, &p.CustomerName,
			&p.AmountAgorot, &p.RefundedAgorot, &bps, &p.Status, &p.Method, &p.Date, &received); err != nil {
			return nil, err
		}
		if p.Status == models.PaymentPaid || p.Status == models.PaymentRefunded {
			p.FeeAgorot = models.PlatformFee(p.AmountAgorot-p.RefundedAgorot, bps)
			state := models.FeeOwed
			if received {
				state = models.FeeReceived
			}
			p.FeeState = &state
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// CompletedJobs counts jobs completed in [from, to) by organization and service. A job won
// through a customer request has that request's service; any other job has its organization's
// trade.
//
// jobs.completed_at holds the server's local wall clock without a zone (see
// UnpaidCompletedJobs), so the bounds are passed in time.Local.
func (r *AdminDashboardRepository) CompletedJobs(ctx context.Context, from, to time.Time) ([]models.CompletedJobs, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT organization_id, name, service, COUNT(*)
		FROM (
			SELECT j.organization_id, o.name,
			       LOWER(COALESCE(
			           (SELECT sr.service_type FROM service_requests sr WHERE sr.job_id = j.id ORDER BY sr.id DESC LIMIT 1),
			           NULLIF(o.industry, ''), 'other')) AS service
			FROM jobs j
			JOIN organizations o ON o.id = j.organization_id
			WHERE j.status = 'completed' AND j.completed_at >= $1 AND j.completed_at < $2
		) done
		GROUP BY organization_id, name, service
		ORDER BY organization_id, service`, from.In(time.Local), to.In(time.Local))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []models.CompletedJobs
	for rows.Next() {
		var j models.CompletedJobs
		if err := rows.Scan(&j.OrganizationID, &j.OrganizationName, &j.ServiceType, &j.Count); err != nil {
			return nil, err
		}
		out = append(out, j)
	}
	return out, rows.Err()
}

// FeeBalances is what each organization owes now: open statements, plus direct payments no
// statement has billed, less refund credits no statement has given. Organizations at zero are
// left out. The fee is rounded per payment, as models.PlatformFee does.
func (r *AdminDashboardRepository) FeeBalances(ctx context.Context) ([]models.FeeBalance, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT o.id, o.name, SUM(owed.agorot)::BIGINT
		FROM (
			SELECT organization_id, fee_agorot AS agorot FROM fee_statements WHERE status = 'open'
			UNION ALL
			SELECT organization_id, ((amount_agorot - refunded_agorot) * platform_fee_bps + 5000) / 10000
			FROM payments
			WHERE collected_via = 'direct' AND status IN ('paid', 'refunded') AND fee_statement_id IS NULL
			UNION ALL
			SELECT p.organization_id, -r.fee_credit_agorot
			FROM payment_refunds r JOIN payments p ON p.id = r.payment_id
			WHERE p.collected_via = 'direct' AND p.fee_statement_id IS NOT NULL AND r.fee_statement_id IS NULL
		) owed
		JOIN organizations o ON o.id = owed.organization_id
		GROUP BY o.id, o.name
		HAVING SUM(owed.agorot) <> 0
		ORDER BY o.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []models.FeeBalance
	for rows.Next() {
		var b models.FeeBalance
		if err := rows.Scan(&b.OrganizationID, &b.OrganizationName, &b.Agorot); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}
