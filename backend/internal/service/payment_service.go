package service

import (
	"context"
	"errors"
	"fmt"
	"log"
	"math"
	"net/http"
	"time"

	"github.com/ireuven89/routewise/internal/models"
	"github.com/ireuven89/routewise/internal/repository"
)

var (
	ErrPaymentNotFound = repository.ErrPaymentNotFound
	// ErrOpenPaymentExists: the job already has a pending or paid payment.
	ErrOpenPaymentExists = repository.ErrOpenPaymentExists
	// ErrInvalidAmount: missing, non-positive, or (for refunds) more than is left to refund.
	ErrInvalidAmount = errors.New("invalid amount")
	// ErrInvalidPaymentMethod: not one of bit, card, cash, bank_transfer, other.
	ErrInvalidPaymentMethod = errors.New("invalid payment method")
	// ErrInvalidPaymentState: e.g. marking a cancelled payment paid, refunding a pending one.
	ErrInvalidPaymentState = errors.New("payment is not in a state that allows this")
	// ErrJobNotBillable: a cancelled job can't be charged.
	ErrJobNotBillable = errors.New("job cannot be charged")
	// ErrUnknownPaymentProvider: a webhook for a provider this server doesn't run.
	ErrUnknownPaymentProvider = errors.New("unknown payment provider")
)

// paymentStore is the part of the payment repository the service uses.
type paymentStore interface {
	FeeBpsForOrganization(ctx context.Context, organizationID uint) (int, error)
	Create(ctx context.Context, p *models.Payment) error
	SetGatewayRef(ctx context.Context, id uint, externalID, paymentURL *string) error
	FindByID(ctx context.Context, id, organizationID uint) (*models.Payment, error)
	FindByExternalID(ctx context.Context, provider, externalID string) (*models.Payment, error)
	List(ctx context.Context, organizationID uint, f repository.PaymentFilters) ([]*models.Payment, error)
	MarkPaid(ctx context.Context, id uint, method *string, via models.CollectedVia, at time.Time) error
	MarkFailed(ctx context.Context, id uint, at time.Time) error
	Cancel(ctx context.Context, id, organizationID uint, at time.Time) error
	AddRefund(ctx context.Context, id uint, amountAgorot int64, at time.Time) error
	RecordEvent(ctx context.Context, paymentID *uint, provider, externalEventID, eventType string, payload []byte) (bool, error)
}

// jobFinder is the part of the job repository the payment service uses.
type jobFinder interface {
	FindByID(id uint, organizationID uint) (*models.Job, error)
}

type PaymentService interface {
	// RequestPayment opens a payment for a job. amountAgorot nil means the job's price.
	RequestPayment(ctx context.Context, organizationID, jobID uint, createdBy *uint, amountAgorot *int64) (*models.Payment, error)
	Get(ctx context.Context, organizationID, id uint) (*models.Payment, error)
	List(ctx context.Context, organizationID uint, f repository.PaymentFilters) ([]*models.Payment, error)
	Summary(ctx context.Context, organizationID uint, from, to *time.Time) (*models.PaymentSummary, error)
	// MarkPaid records money the organization collected itself (cash, Bit to its own phone...).
	MarkPaid(ctx context.Context, organizationID, id uint, method string) (*models.Payment, error)
	Cancel(ctx context.Context, organizationID, id uint) (*models.Payment, error)
	Refund(ctx context.Context, organizationID, id uint, amountAgorot int64) (*models.Payment, error)
	HandleWebhook(ctx context.Context, provider string, header http.Header, body []byte) error
}

type PaymentSvc struct {
	store   paymentStore
	jobs    jobFinder
	gateway PaymentGateway
	now     func() time.Time
}

func NewPaymentService(store paymentStore, jobs jobFinder, gateway PaymentGateway) *PaymentSvc {
	if gateway == nil {
		gateway = ManualGateway{}
	}
	return &PaymentSvc{store: store, jobs: jobs, gateway: gateway, now: time.Now}
}

// priceToAgorot converts a job's decimal shekel price to agorot.
func priceToAgorot(price float64) int64 { return int64(math.Round(price * 100)) }

func (s *PaymentSvc) RequestPayment(ctx context.Context, organizationID, jobID uint, createdBy *uint, amountAgorot *int64) (*models.Payment, error) {
	job, err := s.jobs.FindByID(jobID, organizationID)
	if err != nil {
		if errors.Is(err, repository.ErrJobNotFound) {
			return nil, ErrJobNotFound
		}
		return nil, err
	}
	if job.Status == models.StatusCancelled {
		return nil, ErrJobNotBillable
	}

	var amount int64
	switch {
	case amountAgorot != nil:
		amount = *amountAgorot
	case job.Price != nil:
		amount = priceToAgorot(*job.Price)
	}
	if amount <= 0 {
		return nil, ErrInvalidAmount
	}

	feeBps, err := s.store.FeeBpsForOrganization(ctx, organizationID)
	if err != nil {
		return nil, err
	}

	p := &models.Payment{
		OrganizationID: organizationID,
		JobID:          jobID,
		CreatedBy:      createdBy,
		AmountAgorot:   amount,
		Currency:       "ILS",
		PlatformFeeBps: feeBps,
		Status:         models.PaymentPending,
		Provider:       s.gateway.Name(),
	}
	if err := s.store.Create(ctx, p); err != nil {
		return nil, err
	}

	gp, err := s.gateway.CreatePayment(ctx, GatewayPaymentRequest{
		PaymentID:         p.ID,
		OrganizationID:    organizationID,
		AmountAgorot:      amount,
		PlatformFeeAgorot: models.PlatformFee(amount, feeBps),
		Currency:          p.Currency,
		Description:       job.Title,
		CustomerName:      job.Customer.Name,
		CustomerPhone:     job.Customer.Phone,
	})
	if err != nil {
		// Don't leave a pending payment nobody can pay; the organization can request again.
		if mErr := s.store.MarkFailed(ctx, p.ID, s.now()); mErr != nil {
			log.Printf("payments: marking payment %d failed after gateway error: %v", p.ID, mErr)
		}
		return nil, fmt.Errorf("payment provider: %w", err)
	}
	if gp != nil && (gp.ExternalID != "" || gp.PaymentURL != "") {
		if err := s.store.SetGatewayRef(ctx, p.ID, nonEmpty(gp.ExternalID), nonEmpty(gp.PaymentURL)); err != nil {
			return nil, err
		}
	}
	return s.store.FindByID(ctx, p.ID, organizationID)
}

func (s *PaymentSvc) Get(ctx context.Context, organizationID, id uint) (*models.Payment, error) {
	return s.store.FindByID(ctx, id, organizationID)
}

func (s *PaymentSvc) List(ctx context.Context, organizationID uint, f repository.PaymentFilters) ([]*models.Payment, error) {
	return s.store.List(ctx, organizationID, f)
}

// Summary totals the payments created in [from, to). Fees are summed per payment so the
// totals match what each payment shows.
func (s *PaymentSvc) Summary(ctx context.Context, organizationID uint, from, to *time.Time) (*models.PaymentSummary, error) {
	payments, err := s.store.List(ctx, organizationID, repository.PaymentFilters{From: from, To: to})
	if err != nil {
		return nil, err
	}
	sum := &models.PaymentSummary{Currency: "ILS"}
	for _, p := range payments {
		switch p.Status {
		case models.PaymentPending:
			sum.PendingAgorot += p.AmountAgorot
			sum.PendingCount++
		case models.PaymentPaid, models.PaymentRefunded:
			sum.PaidCount++
			sum.CollectedAgorot += p.NetAmount()
			sum.PlatformFeeAgorot += p.PlatformFeeAgorot
			sum.ProviderNetAgorot += p.ProviderNetAgorot
			if p.CollectedVia != nil && *p.CollectedVia == string(models.CollectedViaGateway) {
				sum.FeeCollectedAgorot += p.PlatformFeeAgorot
			} else {
				sum.FeeOwedAgorot += p.PlatformFeeAgorot
			}
		}
	}
	return sum, nil
}

func (s *PaymentSvc) MarkPaid(ctx context.Context, organizationID, id uint, method string) (*models.Payment, error) {
	m := models.PaymentMethod(method)
	if !m.Valid() {
		return nil, ErrInvalidPaymentMethod
	}
	if _, err := s.store.FindByID(ctx, id, organizationID); err != nil {
		return nil, err
	}
	if err := s.store.MarkPaid(ctx, id, &method, models.CollectedViaDirect, s.now()); err != nil {
		return nil, stateErr(err)
	}
	return s.store.FindByID(ctx, id, organizationID)
}

func (s *PaymentSvc) Cancel(ctx context.Context, organizationID, id uint) (*models.Payment, error) {
	if _, err := s.store.FindByID(ctx, id, organizationID); err != nil {
		return nil, err
	}
	if err := s.store.Cancel(ctx, id, organizationID, s.now()); err != nil {
		return nil, stateErr(err)
	}
	return s.store.FindByID(ctx, id, organizationID)
}

func (s *PaymentSvc) Refund(ctx context.Context, organizationID, id uint, amountAgorot int64) (*models.Payment, error) {
	p, err := s.store.FindByID(ctx, id, organizationID)
	if err != nil {
		return nil, err
	}
	if p.Status != models.PaymentPaid {
		return nil, ErrInvalidPaymentState
	}
	if amountAgorot <= 0 || amountAgorot > p.NetAmount() {
		return nil, ErrInvalidAmount
	}
	// Money the gateway collected goes back through the gateway; direct payments were
	// refunded by the organization itself and are only recorded here.
	if p.CollectedVia != nil && *p.CollectedVia == string(models.CollectedViaGateway) {
		if p.Provider != s.gateway.Name() {
			return nil, fmt.Errorf("payment %d was collected by %q, which this server doesn't run", p.ID, p.Provider)
		}
		// TODO(payme): reserve the refund in the DB before calling the gateway (and release it
		// if the gateway fails), so two concurrent refunds can't both reach the gateway when
		// only one fits. Harmless with ManualGateway, which never collects money.
		if err := s.gateway.Refund(ctx, p, amountAgorot); err != nil {
			return nil, fmt.Errorf("payment provider: %w", err)
		}
	}
	if err := s.store.AddRefund(ctx, id, amountAgorot, s.now()); err != nil {
		return nil, stateErr(err)
	}
	return s.store.FindByID(ctx, id, organizationID)
}

// HandleWebhook applies a gateway callback. Every event is recorded once (redeliveries are
// acknowledged and ignored). Unknown payments are recorded and acknowledged too, so the
// gateway doesn't retry forever.
func (s *PaymentSvc) HandleWebhook(ctx context.Context, provider string, header http.Header, body []byte) error {
	if provider != s.gateway.Name() {
		return ErrUnknownPaymentProvider
	}
	ev, err := s.gateway.ParseWebhook(header, body)
	if err != nil {
		return err
	}

	var paymentID *uint
	p, err := s.store.FindByExternalID(ctx, provider, ev.ExternalPaymentID)
	switch {
	case err == nil:
		paymentID = &p.ID
	case !errors.Is(err, ErrPaymentNotFound):
		return err
	}

	fresh, err := s.store.RecordEvent(ctx, paymentID, provider, ev.EventID, string(ev.Type), ev.Payload)
	if err != nil {
		return err
	}
	if !fresh || p == nil {
		if p == nil {
			log.Printf("payments: %s webhook %s for unknown payment %q", provider, ev.EventID, ev.ExternalPaymentID)
		}
		return nil
	}

	now := s.now()
	switch ev.Type {
	case GatewayEventPaid:
		var method *string
		if ev.Method != "" {
			m := string(ev.Method)
			method = &m
		}
		err = s.store.MarkPaid(ctx, p.ID, method, models.CollectedViaGateway, now)
	case GatewayEventFailed:
		err = s.store.MarkFailed(ctx, p.ID, now)
	case GatewayEventRefunded:
		// Refunds are started from RouteWise (Refund), which records them already; the
		// gateway's confirmation is kept in payment_events for audit only, so it isn't
		// counted twice.
		return nil
	}
	if errors.Is(err, repository.ErrPaymentStateChanged) {
		// e.g. "paid" arrives after the organization cancelled or marked it paid by hand.
		log.Printf("payments: %s event %s (%s) ignored, payment %d is %s", provider, ev.EventID, ev.Type, p.ID, p.Status)
		return nil
	}
	return err
}

func stateErr(err error) error {
	if errors.Is(err, repository.ErrPaymentStateChanged) {
		return ErrInvalidPaymentState
	}
	return err
}

func nonEmpty(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
