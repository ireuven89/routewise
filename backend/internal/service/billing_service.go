package service

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"time"

	"github.com/ireuven89/routewise/internal/models"
	"github.com/ireuven89/routewise/internal/repository"
)

var (
	ErrFeeStatementNotFound = repository.ErrFeeStatementNotFound
	// ErrFeeStatementAlreadyPaid: marking a statement paid twice.
	ErrFeeStatementAlreadyPaid = errors.New("fee statement is already paid")
	// ErrPeriodNotOver: statements are issued only for months that have ended.
	ErrPeriodNotOver = errors.New("the month has not ended yet")
)

// feeStatementStore is the part of the fee statement repository the billing service uses.
type feeStatementStore interface {
	OrganizationsWithUnbilledFees(ctx context.Context, end time.Time) ([]uint, error)
	IssueStatement(ctx context.Context, organizationID uint, period repository.FeePeriod) (*models.FeeStatement, error)
	UnbilledFee(ctx context.Context, organizationID uint, until time.Time) (int64, error)
	ListStatements(ctx context.Context, f repository.FeeStatementFilters) ([]*models.FeeStatement, error)
	FindStatement(ctx context.Context, id, organizationID uint) (*models.FeeStatement, error)
	MarkStatementPaid(ctx context.Context, id uint, reference *string, by string, at time.Time) error
	UnpaidCompletedJobs(ctx context.Context, f repository.UnpaidJobFilters) ([]models.UnpaidCompletedJob, error)
	feeCheckoutStore
}

// BillingConfig comes from the server's environment.
type BillingConfig struct {
	// UnpaidAfterDays: a completed job with no recorded payment is flagged after this many days.
	UnpaidAfterDays int
	// UnpaidSince: jobs completed before this aren't flagged (e.g. before payments launched).
	UnpaidSince *time.Time
	// PaymentInstructions tells organizations how to pay RouteWise (bank details, Bit number).
	PaymentInstructions string
	// Checkout lets organizations pay statements online ("Pay now"); nil turns it off.
	Checkout FeeCheckoutGateway
	// CheckoutReturnURL is where the provider sends the payer back after paying.
	CheckoutReturnURL string
}

const DefaultUnpaidAfterDays = 7

// OrganizationFees is an organization's view of what it owes RouteWise.
type OrganizationFees struct {
	Currency            string                 `json:"currency"`
	Statements          []*models.FeeStatement `json:"statements"`
	OpenFeeAgorot       int64                  `json:"open_fee_agorot"`     // issued, not yet paid
	UnbilledFeeAgorot   int64                  `json:"unbilled_fee_agorot"` // not on a statement yet
	PaymentInstructions string                 `json:"payment_instructions"`
	// OnlinePayment: open statements can be paid online ("Pay now").
	OnlinePayment bool `json:"online_payment"`
}

// UnpaidJobs is the audit list plus the threshold that produced it.
type UnpaidJobs struct {
	AfterDays int                         `json:"after_days"`
	Jobs      []models.UnpaidCompletedJob `json:"jobs"`
}

type BillingService interface {
	// IssueStatements bills every organization with unbilled fees up to the end of the month
	// (Israel time). Organizations already billed for that month are skipped, so it can run
	// again safely.
	IssueStatements(ctx context.Context, year int, month time.Month) ([]*models.FeeStatement, error)
	ListStatements(ctx context.Context, f repository.FeeStatementFilters) ([]*models.FeeStatement, error)
	// GetStatement: organizationID 0 means any organization (platform admins).
	GetStatement(ctx context.Context, id, organizationID uint) (*models.FeeStatement, error)
	MarkStatementPaid(ctx context.Context, id uint, reference, by string) (*models.FeeStatement, error)
	OrganizationFees(ctx context.Context, organizationID uint) (*OrganizationFees, error)
	// UnpaidJobs: organizationID 0 means every organization (platform admins).
	UnpaidJobs(ctx context.Context, organizationID uint) (*UnpaidJobs, error)
	// StartCheckout opens the payment provider's page for an open statement ("Pay now").
	StartCheckout(ctx context.Context, organizationID, statementID uint, createdBy *uint, payerEmail string) (*models.FeeCheckout, error)
	// HandleCheckoutWebhook applies the provider's callback; "paid" marks the statement paid.
	HandleCheckoutWebhook(ctx context.Context, provider string, header http.Header, body []byte) error
}

type BillingSvc struct {
	store feeStatementStore
	cfg   BillingConfig
	now   func() time.Time
}

func NewBillingService(store feeStatementStore, cfg BillingConfig) *BillingSvc {
	if cfg.UnpaidAfterDays <= 0 {
		cfg.UnpaidAfterDays = DefaultUnpaidAfterDays
	}
	return &BillingSvc{store: store, cfg: cfg, now: time.Now}
}

// MonthPeriod is the Israel calendar month as a statement period.
func MonthPeriod(year int, month time.Month) repository.FeePeriod {
	start := time.Date(year, month, 1, 0, 0, 0, 0, models.BusinessZone)
	end := start.AddDate(0, 1, 0)
	return repository.FeePeriod{
		Start: start, End: end,
		StartDate: start.Format("2006-01-02"), EndDate: end.Format("2006-01-02"),
	}
}

func (s *BillingSvc) IssueStatements(ctx context.Context, year int, month time.Month) ([]*models.FeeStatement, error) {
	period := MonthPeriod(year, month)
	if s.now().Before(period.End) {
		return nil, ErrPeriodNotOver
	}
	orgs, err := s.store.OrganizationsWithUnbilledFees(ctx, period.End)
	if err != nil {
		return nil, err
	}
	issued := []*models.FeeStatement{}
	for _, orgID := range orgs {
		st, err := s.store.IssueStatement(ctx, orgID, period)
		if err != nil {
			// The rest are independent; report what was issued and fail after.
			return issued, fmt.Errorf("issuing %s statement for organization %d: %w", period.StartDate, orgID, err)
		}
		if st != nil {
			issued = append(issued, st)
		}
	}
	log.Printf("billing: issued %d fee statements for %s", len(issued), period.StartDate[:7])
	return issued, nil
}

func (s *BillingSvc) ListStatements(ctx context.Context, f repository.FeeStatementFilters) ([]*models.FeeStatement, error) {
	return s.store.ListStatements(ctx, f)
}

func (s *BillingSvc) GetStatement(ctx context.Context, id, organizationID uint) (*models.FeeStatement, error) {
	return s.store.FindStatement(ctx, id, organizationID)
}

func (s *BillingSvc) MarkStatementPaid(ctx context.Context, id uint, reference, by string) (*models.FeeStatement, error) {
	if _, err := s.store.FindStatement(ctx, id, 0); err != nil {
		return nil, err
	}
	var ref *string
	if reference != "" {
		ref = &reference
	}
	if err := s.store.MarkStatementPaid(ctx, id, ref, by, s.now()); err != nil {
		if errors.Is(err, repository.ErrFeeStatementStateChanged) {
			return nil, ErrFeeStatementAlreadyPaid
		}
		return nil, err
	}
	return s.store.FindStatement(ctx, id, 0)
}

func (s *BillingSvc) OrganizationFees(ctx context.Context, organizationID uint) (*OrganizationFees, error) {
	statements, err := s.store.ListStatements(ctx, repository.FeeStatementFilters{OrganizationID: organizationID})
	if err != nil {
		return nil, err
	}
	unbilled, err := s.store.UnbilledFee(ctx, organizationID, s.now())
	if err != nil {
		return nil, err
	}
	out := &OrganizationFees{
		Currency: "ILS", Statements: statements, UnbilledFeeAgorot: unbilled,
		PaymentInstructions: s.cfg.PaymentInstructions,
		OnlinePayment:       s.cfg.Checkout != nil,
	}
	for _, st := range statements {
		if st.Status == models.FeeStatementOpen {
			out.OpenFeeAgorot += st.FeeAgorot
		}
	}
	return out, nil
}

func (s *BillingSvc) UnpaidJobs(ctx context.Context, organizationID uint) (*UnpaidJobs, error) {
	jobs, err := s.store.UnpaidCompletedJobs(ctx, repository.UnpaidJobFilters{
		OrganizationID:  organizationID,
		CompletedBefore: s.now().AddDate(0, 0, -s.cfg.UnpaidAfterDays),
		CompletedSince:  s.cfg.UnpaidSince,
	})
	if err != nil {
		return nil, err
	}
	return &UnpaidJobs{AfterDays: s.cfg.UnpaidAfterDays, Jobs: jobs}, nil
}
