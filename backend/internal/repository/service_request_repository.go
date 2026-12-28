package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/ireuven89/routewise/internal/models"
)

var (
	ErrServiceRequestNotFound = errors.New("service request not found")
	ErrServiceRequestNotOpen  = errors.New("service request is not open")
	ErrBidLocked              = errors.New("bid can no longer be modified")
	ErrBidNotFound            = errors.New("bid not found")
	// ErrProviderNotCancelled: a request can only be reopened after the provider cancelled.
	ErrProviderNotCancelled = errors.New("the provider has not cancelled")
	// ErrIdempotencyKeyTaken: the key belongs to another customer's request.
	ErrIdempotencyKeyTaken = errors.New("idempotency key was used for a different request")
)

type ServiceRequestRepository struct {
	db           *sql.DB
	customerRepo *CustomerRepository
	jobRepo      *JobRepository
}

func NewServiceRequestRepository(db *sql.DB, customerRepo *CustomerRepository, jobRepo *JobRepository) *ServiceRequestRepository {
	return &ServiceRequestRepository{db: db, customerRepo: customerRepo, jobRepo: jobRepo}
}

// AwardResult is what AwardBid hands back to the service layer: who won/lost (for
// notifications) and the customer/job it created in the winning organization's account.
type AwardResult struct {
	WinnerOrgID     uint
	LoserOrgIDs     []uint
	CustomerID      uint
	CustomerCreated bool
	JobID           uint
}

// MatchedOrg is the fan-out target view of an organization matched to a new service request.
type MatchedOrg struct {
	ID    uint
	Name  string
	Phone string
}

// Create inserts sr. false means it was already sent under the same idempotency key: sr is then
// the original request.
func (r *ServiceRequestRepository) Create(ctx context.Context, sr *models.ServiceRequest) (bool, error) {
	query := `
		INSERT INTO service_requests
			(access_token, service_type, description, customer_name, customer_phone,
			 latitude, longitude, address, preferred_time, status, language, idempotency_key, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW(), NOW())
		ON CONFLICT (idempotency_key) DO NOTHING
		RETURNING id, created_at, updated_at
	`
	err := r.db.QueryRowContext(ctx, query,
		sr.AccessToken, sr.ServiceType, sr.Description, sr.CustomerName, sr.CustomerPhone,
		sr.Latitude, sr.Longitude, sr.Address, sr.PreferredTime, sr.Status, sr.Language, sr.IdempotencyKey,
	).Scan(&sr.ID, &sr.CreatedAt, &sr.UpdatedAt)
	if !errors.Is(err, sql.ErrNoRows) || sr.IdempotencyKey == nil {
		return err == nil, err
	}

	original, err := r.scanServiceRequest(r.db.QueryRowContext(ctx, serviceRequestSelect+` WHERE sr.idempotency_key = $1`, *sr.IdempotencyKey))
	if err != nil {
		return false, err
	}
	// The answer carries the access token, so never hand it to somebody else.
	if original.CustomerPhone != sr.CustomerPhone {
		return false, ErrIdempotencyKeyTaken
	}
	*sr = *original
	return false, nil
}

// serviceRequestSelect reports an awarded request whose job the business cancelled or deleted
// as provider_cancelled.
const serviceRequestSelect = `
	SELECT sr.id, sr.access_token, sr.service_type, sr.description, sr.customer_name, sr.customer_phone,
	       sr.latitude, sr.longitude, sr.address, sr.preferred_time,
	       CASE WHEN sr.status = 'awarded' AND (sr.provider_cancelled_at IS NOT NULL OR j.status = 'cancelled')
	            THEN 'provider_cancelled' ELSE sr.status END,
	       sr.awarded_bid_id, sr.created_at, sr.updated_at, sr.language
	FROM service_requests sr
	LEFT JOIN jobs j ON j.id = sr.job_id
`

func (r *ServiceRequestRepository) FindByToken(ctx context.Context, token string) (*models.ServiceRequest, error) {
	return r.scanServiceRequest(r.db.QueryRowContext(ctx, serviceRequestSelect+` WHERE sr.access_token = $1`, token))
}

func (r *ServiceRequestRepository) FindByID(ctx context.Context, id uint) (*models.ServiceRequest, error) {
	return r.scanServiceRequest(r.db.QueryRowContext(ctx, serviceRequestSelect+` WHERE sr.id = $1`, id))
}

func (r *ServiceRequestRepository) scanServiceRequest(row *sql.Row) (*models.ServiceRequest, error) {
	sr := &models.ServiceRequest{}
	var preferredTime sql.NullTime
	var awardedBidID sql.NullInt64

	err := row.Scan(
		&sr.ID, &sr.AccessToken, &sr.ServiceType, &sr.Description, &sr.CustomerName, &sr.CustomerPhone,
		&sr.Latitude, &sr.Longitude, &sr.Address, &preferredTime, &sr.Status, &awardedBidID,
		&sr.CreatedAt, &sr.UpdatedAt, &sr.Language,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrServiceRequestNotFound
	}
	if err != nil {
		return nil, err
	}

	if preferredTime.Valid {
		sr.PreferredTime = &preferredTime.Time
	}
	if awardedBidID.Valid {
		id := uint(awardedBidID.Int64)
		sr.AwardedBidID = &id
	}
	return sr, nil
}

// FindMatchingOrganizations returns every organization (up to cap) whose service area
// covers (lat, lng) and whose industry matches serviceType, adapting the Haversine pattern
// from OrganizationRepository.FindProvidersInArea. Unlike that customer-facing search
// (which caps results for UX), a broadcast should reach every eligible org in range.
func (r *ServiceRequestRepository) FindMatchingOrganizations(ctx context.Context, lat, lng float64, serviceType string, cap int) ([]*MatchedOrg, error) {
	query := `
		SELECT id, name, phone
		FROM (
		    SELECT id, name, phone, service_radius_km,
		           (6371 * acos(
		               LEAST(1.0,
		                   cos(radians($1)) * cos(radians(latitude)) *
		                   cos(radians(longitude) - radians($2)) +
		                   sin(radians($1)) * sin(radians(latitude))
		               )
		           )) AS distance_km
		    FROM organizations
		    WHERE latitude IS NOT NULL
		      AND longitude IS NOT NULL
		      AND industry = $3
		      AND phone <> ''
		) sub
		WHERE distance_km <= service_radius_km
		ORDER BY distance_km ASC
		LIMIT $4
	`
	rows, err := r.db.QueryContext(ctx, query, lat, lng, serviceType, cap)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var matches []*MatchedOrg
	for rows.Next() {
		m := &MatchedOrg{}
		if err := rows.Scan(&m.ID, &m.Name, &m.Phone); err != nil {
			return nil, err
		}
		matches = append(matches, m)
	}
	return matches, rows.Err()
}

// FindOpenRequestsForOrg returns open requests within orgID's own service area/industry,
// paired index-aligned with orgID's own bid on each (nil where it hasn't bid yet), avoiding
// an N+1 query from the service layer.
func (r *ServiceRequestRepository) FindOpenRequestsForOrg(ctx context.Context, orgID uint) ([]*models.ServiceRequest, []*models.ServiceRequestBid, error) {
	query := `
		SELECT sr.id, sr.access_token, sr.service_type, sr.description, sr.customer_name, sr.customer_phone,
		       sr.latitude, sr.longitude, sr.address, sr.preferred_time, sr.status, sr.awarded_bid_id,
		       sr.created_at, sr.updated_at,
		       b.id, b.price, b.eta_minutes, b.message, b.status, b.created_at, b.updated_at
		FROM service_requests sr
		JOIN organizations o ON o.id = $1
		LEFT JOIN service_request_bids b ON b.service_request_id = sr.id AND b.organization_id = $1
		WHERE sr.status = 'open'
		  AND b.status IS DISTINCT FROM 'withdrawn' -- this business already cancelled on the customer
		  AND sr.service_type = o.industry
		  AND o.latitude IS NOT NULL AND o.longitude IS NOT NULL
		  AND (6371 * acos(
		          LEAST(1.0,
		              cos(radians(o.latitude)) * cos(radians(sr.latitude)) *
		              cos(radians(sr.longitude) - radians(o.longitude)) +
		              sin(radians(o.latitude)) * sin(radians(sr.latitude))
		          )
		      )) <= o.service_radius_km
		ORDER BY sr.created_at DESC
	`
	rows, err := r.db.QueryContext(ctx, query, orgID)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()

	var requests []*models.ServiceRequest
	var bids []*models.ServiceRequestBid
	for rows.Next() {
		sr := &models.ServiceRequest{}
		var preferredTime sql.NullTime
		var awardedBidID sql.NullInt64
		var bidID sql.NullInt64
		var bidPrice sql.NullFloat64
		var bidEta sql.NullInt64
		var bidMessage sql.NullString
		var bidStatus sql.NullString
		var bidCreatedAt, bidUpdatedAt sql.NullTime

		if err := rows.Scan(
			&sr.ID, &sr.AccessToken, &sr.ServiceType, &sr.Description, &sr.CustomerName, &sr.CustomerPhone,
			&sr.Latitude, &sr.Longitude, &sr.Address, &preferredTime, &sr.Status, &awardedBidID,
			&sr.CreatedAt, &sr.UpdatedAt,
			&bidID, &bidPrice, &bidEta, &bidMessage, &bidStatus, &bidCreatedAt, &bidUpdatedAt,
		); err != nil {
			return nil, nil, err
		}

		if preferredTime.Valid {
			sr.PreferredTime = &preferredTime.Time
		}
		if awardedBidID.Valid {
			id := uint(awardedBidID.Int64)
			sr.AwardedBidID = &id
		}
		requests = append(requests, sr)

		if bidID.Valid {
			bid := &models.ServiceRequestBid{
				ID:               uint(bidID.Int64),
				ServiceRequestID: sr.ID,
				OrganizationID:   orgID,
				Price:            bidPrice.Float64,
				Message:          bidMessage.String,
				Status:           models.BidStatus(bidStatus.String),
				CreatedAt:        bidCreatedAt.Time,
				UpdatedAt:        bidUpdatedAt.Time,
			}
			if bidEta.Valid {
				eta := int(bidEta.Int64)
				bid.EtaMinutes = &eta
			}
			bids = append(bids, bid)
		} else {
			bids = append(bids, nil)
		}
	}
	return requests, bids, rows.Err()
}

// ListResultsForOrg returns orgID's decided bids: unacknowledged wins first (however old), then
// the last 30 days, newest first. The customer's details leave the database only for wins.
func (r *ServiceRequestRepository) ListResultsForOrg(ctx context.Context, orgID uint) ([]*models.LeadResult, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, service_type, description, address, preferred_time,
		       outcome = 'won', outcome, price, outcome <> 'won' OR result_seen_at IS NOT NULL AS seen, decided_at,
		       CASE WHEN outcome = 'won' THEN customer_name ELSE '' END,
		       CASE WHEN outcome = 'won' THEN customer_phone ELSE '' END,
		       CASE WHEN outcome = 'won' THEN job_id END
		FROM (
			SELECT sr.id, sr.service_type, COALESCE(sr.description, '') AS description, COALESCE(sr.address, '') AS address,
			       sr.preferred_time, sr.customer_name, sr.customer_phone, sr.job_id,
			       b.id AS bid_id, b.price, b.result_seen_at, b.updated_at AS decided_at,
			       CASE
			           WHEN b.status = 'rejected' THEN 'not_chosen'
			           WHEN b.status = 'closed' THEN 'customer_cancelled'
			           WHEN b.status = 'withdrawn' OR sr.provider_cancelled_at IS NOT NULL OR j.status = 'cancelled' THEN 'cancelled_by_us'
			           ELSE 'won'
			       END AS outcome
			FROM service_request_bids b
			JOIN service_requests sr ON sr.id = b.service_request_id
			LEFT JOIN jobs j ON j.id = sr.job_id
			WHERE b.organization_id = $1 AND b.status IN ('awarded', 'rejected', 'withdrawn', 'closed')
		) results
		WHERE (outcome = 'won' AND result_seen_at IS NULL) OR decided_at > NOW() - INTERVAL '30 days'
		ORDER BY seen, decided_at DESC, bid_id DESC
		LIMIT 50`, orgID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	results := []*models.LeadResult{}
	for rows.Next() {
		l := &models.LeadResult{}
		var preferredTime sql.NullTime
		var jobID sql.NullInt64
		if err := rows.Scan(
			&l.RequestID, &l.ServiceType, &l.Description, &l.Address, &preferredTime,
			&l.Won, &l.Outcome, &l.Price, &l.Seen, &l.DecidedAt, &l.CustomerName, &l.CustomerPhone, &jobID,
		); err != nil {
			return nil, err
		}
		if preferredTime.Valid {
			l.PreferredTime = &preferredTime.Time
		}
		if jobID.Valid {
			id := uint(jobID.Int64)
			l.JobID = &id
		}
		results = append(results, l)
	}
	return results, rows.Err()
}

// AcknowledgeWin records that orgID saw it won the request. Repeating it changes nothing.
func (r *ServiceRequestRepository) AcknowledgeWin(ctx context.Context, orgID, requestID uint) error {
	res, err := r.db.ExecContext(ctx, `
		UPDATE service_request_bids SET result_seen_at = COALESCE(result_seen_at, NOW())
		WHERE service_request_id = $1 AND organization_id = $2 AND status = 'awarded'`, requestID, orgID)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return ErrBidNotFound
	}
	return nil
}

// UpsertBid inserts a new bid, or updates the org's existing one while it can still change
// (submitted, or expired because the request was reopened). It locks the request against a
// simultaneous award or cancellation; no row back means it's too late, surfaced as ErrBidLocked.
func (r *ServiceRequestRepository) UpsertBid(ctx context.Context, bid *models.ServiceRequestBid) error {
	query := `
		INSERT INTO service_request_bids (service_request_id, organization_id, price, eta_minutes, message, status, created_at, updated_at)
		SELECT sr.id, $2::int, $3::numeric, $4::int, $5::text, 'submitted', NOW(), NOW()
		FROM service_requests sr WHERE sr.id = $1 AND sr.status = 'open'
		FOR SHARE
		ON CONFLICT (service_request_id, organization_id) DO UPDATE
		SET price = EXCLUDED.price, eta_minutes = EXCLUDED.eta_minutes, message = EXCLUDED.message,
		    status = 'submitted', updated_at = NOW()
		WHERE service_request_bids.status IN ('submitted', 'expired')
		RETURNING id, status, created_at, updated_at
	`
	err := r.db.QueryRowContext(ctx, query,
		bid.ServiceRequestID, bid.OrganizationID, bid.Price, bid.EtaMinutes, bid.Message,
	).Scan(&bid.ID, &bid.Status, &bid.CreatedAt, &bid.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrBidLocked
	}
	return err
}

func (r *ServiceRequestRepository) ListBidsForRequest(ctx context.Context, requestID uint) ([]*models.ServiceRequestBid, error) {
	query := `
		SELECT b.id, b.service_request_id, b.organization_id, o.name, o.phone,
		       b.price, b.eta_minutes, b.message, b.status, b.created_at, b.updated_at,
		       ` + organizationBadgeSQL + `
		FROM service_request_bids b
		JOIN organizations o ON o.id = b.organization_id
		WHERE b.service_request_id = $1 AND b.status IN ('submitted', 'awarded', 'rejected')
		ORDER BY b.price ASC
	`
	rows, err := r.db.QueryContext(ctx, query, requestID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var bids []*models.ServiceRequestBid
	for rows.Next() {
		b := &models.ServiceRequestBid{}
		var eta sql.NullInt64
		if err := rows.Scan(
			&b.ID, &b.ServiceRequestID, &b.OrganizationID, &b.OrganizationName, &b.OrganizationPhone,
			&b.Price, &eta, &b.Message, &b.Status, &b.CreatedAt, &b.UpdatedAt, &b.OrganizationBadge,
		); err != nil {
			return nil, err
		}
		if eta.Valid {
			v := int(eta.Int64)
			b.EtaMinutes = &v
		}
		bids = append(bids, b)
	}
	return bids, rows.Err()
}

// AwardBid atomically marks sr awarded with bidID as the winner, marks that bid awarded,
// rejects every other still-submitted bid, and hands the lead over to the winning
// organization: its customer (matched by phone, or created from the request) and a
// scheduled job priced at the winning bid. Everything commits together, so an award never
// exists without the job the winner is expected to show up for.
func (r *ServiceRequestRepository) AwardBid(ctx context.Context, sr *models.ServiceRequest, bidID uint) (*AwardResult, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var status string
	err = tx.QueryRowContext(ctx, `SELECT status FROM service_requests WHERE id = $1 FOR UPDATE`, sr.ID).Scan(&status)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrServiceRequestNotFound
	}
	if err != nil {
		return nil, err
	}
	if status != string(models.ServiceRequestStatusOpen) {
		return nil, ErrServiceRequestNotOpen
	}

	res := &AwardResult{}
	var price float64
	var eta sql.NullInt64
	err = tx.QueryRowContext(ctx,
		`SELECT organization_id, price, eta_minutes FROM service_request_bids WHERE id = $1 AND service_request_id = $2 AND status = 'submitted'`,
		bidID, sr.ID,
	).Scan(&res.WinnerOrgID, &price, &eta)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrBidNotFound
	}
	if err != nil {
		return nil, err
	}

	if _, err = tx.ExecContext(ctx,
		`UPDATE service_requests SET status = 'awarded', awarded_bid_id = $1, updated_at = NOW() WHERE id = $2`,
		bidID, sr.ID,
	); err != nil {
		return nil, err
	}

	if _, err = tx.ExecContext(ctx,
		`UPDATE service_request_bids SET status = 'awarded', updated_at = NOW() WHERE id = $1`, bidID,
	); err != nil {
		return nil, err
	}

	rows, err := tx.QueryContext(ctx,
		`UPDATE service_request_bids SET status = 'rejected', updated_at = NOW()
		 WHERE service_request_id = $1 AND id <> $2 AND status = 'submitted'
		 RETURNING organization_id`,
		sr.ID, bidID,
	)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var loserID uint
		if err = rows.Scan(&loserID); err != nil {
			rows.Close()
			return nil, err
		}
		res.LoserOrgIDs = append(res.LoserOrgIDs, loserID)
	}
	if cerr := rows.Close(); cerr != nil {
		return nil, cerr
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}

	customer, err := r.customerRepo.FindByPhoneTx(ctx, tx, res.WinnerOrgID, sr.CustomerPhone)
	if errors.Is(err, CustomerNotFoundError) {
		lat, lng := sr.Latitude, sr.Longitude
		customer = &models.Customer{
			OrganizationID: res.WinnerOrgID,
			Name:           sr.CustomerName,
			Phone:          sr.CustomerPhone,
			Address:        sr.Address,
			Latitude:       &lat,
			Longitude:      &lng,
		}
		if err = r.customerRepo.CreateTx(ctx, tx, customer); err != nil {
			return nil, fmt.Errorf("could not create customer: %w", err)
		}
		res.CustomerCreated = true
	} else if err != nil {
		return nil, fmt.Errorf("could not find customer: %w", err)
	}
	res.CustomerID = customer.ID

	job := &models.Job{
		OrganizationID:  res.WinnerOrgID,
		CustomerID:      customer.ID,
		Title:           fmt.Sprintf("%s request", sr.ServiceType),
		Description:     sr.Description,
		Status:          models.StatusScheduled,
		ScheduledAt:     awardedJobScheduledAt(sr, eta, time.Now().UTC()),
		DurationMinutes: 60,
		Price:           &price,
		Metadata:        models.JSON{"source": "service_request", "service_request_id": sr.ID},
	}
	if _, err = r.jobRepo.CreateTx(ctx, tx, job); err != nil {
		return nil, fmt.Errorf("could not create job: %w", err)
	}
	res.JobID = job.ID

	if _, err = tx.ExecContext(ctx,
		`UPDATE service_requests SET job_id = $1 WHERE id = $2`, job.ID, sr.ID,
	); err != nil {
		return nil, err
	}

	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return res, nil
}

// CancelByCustomer closes a request nobody was chosen for yet. Repeating it changes nothing.
func (r *ServiceRequestRepository) CancelByCustomer(ctx context.Context, requestID uint) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	var status models.ServiceRequestStatus
	if err := tx.QueryRowContext(ctx, `SELECT status FROM service_requests WHERE id = $1 FOR UPDATE`, requestID).Scan(&status); err != nil {
		return err
	}
	if status == models.ServiceRequestStatusCancelled {
		return nil
	}
	if status != models.ServiceRequestStatusOpen {
		return ErrServiceRequestNotOpen
	}
	if _, err := tx.ExecContext(ctx, `UPDATE service_requests SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, requestID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE service_request_bids SET status = 'closed', updated_at = NOW()
		WHERE service_request_id = $1 AND status = 'submitted'`, requestID); err != nil {
		return err
	}
	return tx.Commit()
}

// Reopen puts a request back in front of providers after the chosen one cancelled. That
// business can't offer again or bring its job back; the others may send a new offer. false means
// the request was already open (a repeated click).
func (r *ServiceRequestRepository) Reopen(ctx context.Context, requestID uint) (bool, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer tx.Rollback()

	var status models.ServiceRequestStatus
	var jobID sql.NullInt64
	var jobDeleted bool
	if err := tx.QueryRowContext(ctx,
		`SELECT status, job_id, provider_cancelled_at IS NOT NULL FROM service_requests WHERE id = $1 FOR UPDATE`, requestID,
	).Scan(&status, &jobID, &jobDeleted); err != nil {
		return false, err
	}
	if status == models.ServiceRequestStatusOpen {
		return false, nil
	}
	if status != models.ServiceRequestStatusAwarded {
		return false, ErrProviderNotCancelled
	}
	if !jobDeleted {
		// Marking the job itself settles the race with the business bringing it back.
		res, err := tx.ExecContext(ctx,
			`UPDATE jobs SET customer_released_at = NOW() WHERE id = $1 AND status = 'cancelled'`, jobID)
		if err != nil {
			return false, err
		}
		if n, err := res.RowsAffected(); err != nil {
			return false, err
		} else if n == 0 {
			return false, ErrProviderNotCancelled
		}
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE service_request_bids
		SET status = CASE status WHEN 'awarded' THEN 'withdrawn' ELSE 'expired' END, updated_at = NOW()
		WHERE service_request_id = $1 AND status IN ('awarded', 'rejected')`, requestID); err != nil {
		return false, err
	}
	// A preferred time that has passed would schedule the next job in the past.
	if _, err := tx.ExecContext(ctx, `
		UPDATE service_requests
		SET status = 'open', awarded_bid_id = NULL, job_id = NULL, provider_cancelled_at = NULL, updated_at = NOW(),
		    preferred_time = CASE WHEN preferred_time > $2 THEN preferred_time END
		WHERE id = $1`, requestID, time.Now().UTC()); err != nil {
		return false, err
	}
	return true, tx.Commit()
}

// OrgsThatCancelled lists the businesses that won this request and then cancelled.
func (r *ServiceRequestRepository) OrgsThatCancelled(ctx context.Context, requestID uint) (map[uint]bool, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT organization_id FROM service_request_bids WHERE service_request_id = $1 AND status = 'withdrawn'`, requestID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	orgs := map[uint]bool{}
	for rows.Next() {
		var id uint
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		orgs[id] = true
	}
	return orgs, rows.Err()
}

// awardedJobScheduledAt uses the customer's preferred time when they gave one, otherwise
// the winner's promised ETA from now, otherwise now. now must be UTC: scheduled_at is a
// timestamp without time zone holding UTC wall time, like the rest of the app's jobs.
func awardedJobScheduledAt(sr *models.ServiceRequest, eta sql.NullInt64, now time.Time) time.Time {
	if sr.PreferredTime != nil {
		return *sr.PreferredTime
	}
	if eta.Valid {
		return now.Add(time.Duration(eta.Int64) * time.Minute)
	}
	return now
}
