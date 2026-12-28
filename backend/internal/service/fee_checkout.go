package service

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"time"

	"github.com/getsentry/sentry-go"
	"github.com/ireuven89/routewise/internal/models"
	"github.com/ireuven89/routewise/internal/repository"
)

// FeeCheckoutGateway is RouteWise's own merchant account at a payment provider (e.g. PayMe),
// through which organizations pay their fee statements online by card or Bit. Unlike
// PaymentGateway it collects money for RouteWise itself: there is no split and no seller.
type FeeCheckoutGateway interface {
	// Name is stored on each checkout ("payme", ...) and routes webhooks.
	Name() string
	// CreateFeeCheckout opens a payment page for the amount and returns its id and URL.
	CreateFeeCheckout(ctx context.Context, req FeeCheckoutRequest) (*GatewayPayment, error)
	// ParseWebhook verifies and decodes a callback; ExternalPaymentID is the checkout's id.
	ParseWebhook(header http.Header, body []byte) (*GatewayEvent, error)
}

// FeeCheckoutRequest is what the provider needs to open the payment page.
type FeeCheckoutRequest struct {
	CheckoutID     uint // our reference, sent to the provider
	StatementID    uint
	OrganizationID uint
	AmountAgorot   int64
	Currency       string
	Description    string
	PayerEmail     string
	// ReturnURL is where the provider sends the payer back after paying.
	ReturnURL string
}

var (
	// ErrOnlinePaymentUnavailable: no payment provider is set up for fee statements.
	ErrOnlinePaymentUnavailable = errors.New("online payment is not available")
	// ErrUnknownFeeCheckoutProvider: a webhook for a provider this server doesn't run.
	ErrUnknownFeeCheckoutProvider = errors.New("unknown fee checkout provider")
)

// checkoutReuseWindow: a second "Pay now" within this time reopens the same payment page
// instead of opening a second charge.
const checkoutReuseWindow = 30 * time.Minute

// feeCheckoutStore is the part of the fee statement repository "Pay now" uses.
type feeCheckoutStore interface {
	CreateCheckout(ctx context.Context, c *models.FeeCheckout) error
	SetCheckoutRef(ctx context.Context, id uint, externalID, checkoutURL string) error
	FindReusableCheckout(ctx context.Context, statementID uint, provider string, amountAgorot int64, since time.Time) (*models.FeeCheckout, error)
	FindCheckoutByExternalID(ctx context.Context, provider, externalID string) (*models.FeeCheckout, error)
	ApplyCheckoutWebhook(ctx context.Context, w repository.CheckoutWebhookRecord) (bool, error)
}

// StartCheckout opens (or reopens) the provider's payment page for an open statement of the
// organization.
func (s *BillingSvc) StartCheckout(ctx context.Context, organizationID, statementID uint, createdBy *uint, payerEmail string) (*models.FeeCheckout, error) {
	gw := s.cfg.Checkout
	if gw == nil {
		return nil, ErrOnlinePaymentUnavailable
	}
	st, err := s.store.FindStatement(ctx, statementID, organizationID)
	if err != nil {
		return nil, err
	}
	if st.Status != models.FeeStatementOpen {
		return nil, ErrFeeStatementAlreadyPaid
	}

	if c, err := s.store.FindReusableCheckout(ctx, st.ID, gw.Name(), st.FeeAgorot, s.now().Add(-checkoutReuseWindow)); err != nil {
		return nil, err
	} else if c != nil {
		return c, nil
	}

	c := &models.FeeCheckout{
		StatementID: st.ID, OrganizationID: organizationID, Provider: gw.Name(),
		AmountAgorot: st.FeeAgorot, Currency: st.Currency, CreatedBy: createdBy,
	}
	if err := s.store.CreateCheckout(ctx, c); err != nil {
		return nil, err
	}
	page, err := gw.CreateFeeCheckout(ctx, FeeCheckoutRequest{
		CheckoutID: c.ID, StatementID: st.ID, OrganizationID: organizationID,
		AmountAgorot: c.AmountAgorot, Currency: c.Currency,
		Description: fmt.Sprintf("RouteWise fee %s", st.Month),
		PayerEmail:  payerEmail,
		ReturnURL:   s.cfg.CheckoutReturnURL,
	})
	if err != nil {
		return nil, fmt.Errorf("opening %s checkout: %w", gw.Name(), err)
	}
	if page == nil || page.ExternalID == "" || page.PaymentURL == "" {
		return nil, fmt.Errorf("opening %s checkout: provider returned no payment page", gw.Name())
	}
	if err := s.store.SetCheckoutRef(ctx, c.ID, page.ExternalID, page.PaymentURL); err != nil {
		return nil, err
	}
	c.ExternalID, c.CheckoutURL = &page.ExternalID, &page.PaymentURL
	return c, nil
}

// HandleCheckoutWebhook applies the provider's callback for a fee checkout. Like payment
// webhooks, the event is recorded and applied in one transaction; redeliveries and unknown
// checkouts are acknowledged so the provider stops retrying.
func (s *BillingSvc) HandleCheckoutWebhook(ctx context.Context, provider string, header http.Header, body []byte) error {
	gw := s.cfg.Checkout
	if gw == nil || provider != gw.Name() {
		return ErrUnknownFeeCheckoutProvider
	}
	ev, err := gw.ParseWebhook(header, body)
	if err != nil {
		return err
	}

	rec := repository.CheckoutWebhookRecord{
		Provider: provider, EventID: ev.EventID, EventType: string(ev.Type), Payload: ev.Payload, At: s.now(),
	}
	c, err := s.store.FindCheckoutByExternalID(ctx, provider, ev.ExternalPaymentID)
	switch {
	case err == nil:
		rec.CheckoutID = &c.ID
	case !errors.Is(err, repository.ErrFeeCheckoutNotFound):
		return err
	}

	switch ev.Type {
	case GatewayEventPaid:
		if c != nil && ev.AmountAgorot > 0 && ev.AmountAgorot != c.AmountAgorot {
			// Never mark a statement paid for a different amount than it was opened for.
			s.alert(fmt.Sprintf("billing: %s event %s paid %d agorot on checkout %d opened for %d; recorded only",
				provider, ev.EventID, ev.AmountAgorot, c.ID, c.AmountAgorot))
		} else {
			rec.Action = repository.WebhookMarkPaid
		}
	case GatewayEventFailed:
		rec.Action = repository.WebhookMarkFailed
	}

	fresh, err := s.store.ApplyCheckoutWebhook(ctx, rec)
	switch {
	case errors.Is(err, repository.ErrFeeStatementStateChanged):
		// Paid after the statement was paid another way (by hand, or through a second
		// checkout): the organization paid twice and is owed a refund.
		s.alert(fmt.Sprintf("billing: %s event %s: checkout %d was paid but statement %d was already paid; refund the organization",
			provider, ev.EventID, c.ID, c.StatementID))
		return nil
	case errors.Is(err, repository.ErrFeeCheckoutStateChanged):
		// e.g. a second "paid" event for the same checkout, or "failed" after it was paid.
		log.Printf("billing: %s event %s (%s) ignored, checkout %d is %s", provider, ev.EventID, ev.Type, c.ID, c.Status)
		return nil
	case err != nil:
		return err
	}
	if fresh && c == nil {
		log.Printf("billing: %s webhook %s for unknown checkout %q", provider, ev.EventID, ev.ExternalPaymentID)
	}
	return nil
}

// alert logs a billing problem staff must act on, and reports it to Sentry.
func (s *BillingSvc) alert(msg string) {
	log.Print(msg)
	sentry.CaptureMessage(msg)
}
