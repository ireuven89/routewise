package service

import (
	"context"
	"errors"
	"net/http"

	"github.com/ireuven89/routewise/internal/models"
)

// PaymentGateway is a payment provider that can charge a customer on an organization's
// behalf and split RouteWise's fee off automatically (e.g. PayMe's marketplace API). Each
// provider gets one implementation; ManualGateway is the stand-in until one is chosen.
type PaymentGateway interface {
	// Name is stored on each payment ("manual", "payme", ...) and routes webhooks.
	Name() string
	// CreatePayment opens a charge for the payment and returns the link the customer pays
	// through. A gateway without links returns an empty result.
	CreatePayment(ctx context.Context, req GatewayPaymentRequest) (*GatewayPayment, error)
	// Refund returns money to the customer for a payment the gateway collected.
	Refund(ctx context.Context, p *models.Payment, amountAgorot int64) error
	// ParseWebhook verifies and decodes a callback from the gateway.
	ParseWebhook(header http.Header, body []byte) (*GatewayEvent, error)
}

// GatewayPaymentRequest is everything a gateway needs to charge the customer and split the fee.
type GatewayPaymentRequest struct {
	PaymentID         uint
	OrganizationID    uint
	AmountAgorot      int64
	PlatformFeeAgorot int64
	Currency          string
	Description       string
	CustomerName      string
	CustomerPhone     string
}

// GatewayPayment is what the gateway created: its own id and the customer's payment link.
type GatewayPayment struct {
	ExternalID string
	PaymentURL string
}

// GatewayEventType is the normalized kind of a webhook event.
type GatewayEventType string

const (
	GatewayEventPaid     GatewayEventType = "paid"
	GatewayEventFailed   GatewayEventType = "failed"
	GatewayEventRefunded GatewayEventType = "refunded"
)

// GatewayEvent is a webhook translated into RouteWise terms.
type GatewayEvent struct {
	EventID           string // the gateway's id for this event (idempotency key)
	ExternalPaymentID string
	Type              GatewayEventType
	Method            models.PaymentMethod // for paid events, when the gateway says
	AmountAgorot      int64                // for refunded events: the amount refunded
	Payload           []byte               // raw body, kept for audit
}

// ErrWebhooksUnsupported: the gateway has no webhooks (ManualGateway).
var ErrWebhooksUnsupported = errors.New("this payment provider has no webhooks")

// ManualGateway issues no payment links: the organization collects the money itself and
// marks the payment paid. Every such payment is "direct", so RouteWise's fee is owed.
type ManualGateway struct{}

func (ManualGateway) Name() string { return "manual" }

func (ManualGateway) CreatePayment(context.Context, GatewayPaymentRequest) (*GatewayPayment, error) {
	return &GatewayPayment{}, nil
}

// Refund is a no-op: the organization returned the money itself.
func (ManualGateway) Refund(context.Context, *models.Payment, int64) error { return nil }

func (ManualGateway) ParseWebhook(http.Header, []byte) (*GatewayEvent, error) {
	return nil, ErrWebhooksUnsupported
}
