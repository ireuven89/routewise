package models

import "time"

// PaymentStatus is where a customer's payment for a job stands.
type PaymentStatus string

const (
	PaymentPending   PaymentStatus = "pending"   // requested, not paid yet
	PaymentPaid      PaymentStatus = "paid"      // paid (possibly partially refunded)
	PaymentFailed    PaymentStatus = "failed"    // the provider reported a failed charge
	PaymentCancelled PaymentStatus = "cancelled" // the organization withdrew the request
	PaymentRefunded  PaymentStatus = "refunded"  // fully refunded
)

// CollectedVia says who took the customer's money, which decides how RouteWise gets its fee.
type CollectedVia string

const (
	// CollectedViaGateway: paid through the payment provider, which splits off the fee.
	CollectedViaGateway CollectedVia = "gateway"
	// CollectedViaDirect: the organization collected it itself; the fee is owed and billed.
	CollectedViaDirect CollectedVia = "direct"
)

// PaymentMethod is how the customer paid.
type PaymentMethod string

const (
	MethodBit          PaymentMethod = "bit"
	MethodCard         PaymentMethod = "card"
	MethodCash         PaymentMethod = "cash"
	MethodBankTransfer PaymentMethod = "bank_transfer"
	MethodOther        PaymentMethod = "other"
)

var validPaymentMethods = map[PaymentMethod]bool{
	MethodBit: true, MethodCard: true, MethodCash: true, MethodBankTransfer: true, MethodOther: true,
}

func (m PaymentMethod) Valid() bool { return validPaymentMethods[m] }

// DefaultPlatformFeeBps is RouteWise's default fee: 500 basis points = 5%.
const DefaultPlatformFeeBps = 500

// Payment is a customer's payment to an organization for one job. Money is in agorot.
type Payment struct {
	ID             uint          `json:"id"`
	OrganizationID uint          `json:"organization_id"`
	JobID          uint          `json:"job_id"`
	CreatedBy      *uint         `json:"created_by,omitempty"`
	AmountAgorot   int64         `json:"amount_agorot"`
	Currency       string        `json:"currency"`
	PlatformFeeBps int           `json:"platform_fee_bps"`
	RefundedAgorot int64         `json:"refunded_agorot"`
	Status         PaymentStatus `json:"status"`
	Method         *string       `json:"method"`
	CollectedVia   *string       `json:"collected_via"`
	Provider       string        `json:"provider"`
	ExternalID     *string       `json:"external_id,omitempty"`
	PaymentURL     *string       `json:"payment_url"`
	PaidAt         *time.Time    `json:"paid_at"`
	CancelledAt    *time.Time    `json:"cancelled_at"`
	RefundedAt     *time.Time    `json:"refunded_at"`
	CreatedAt      time.Time     `json:"created_at"`
	UpdatedAt      time.Time     `json:"updated_at"`

	// Joined for display in lists.
	JobTitle     string `json:"job_title,omitempty"`
	CustomerName string `json:"customer_name,omitempty"`

	// Derived from the stored fields by Payment.WithSplit (not stored).
	PlatformFeeAgorot int64 `json:"platform_fee_agorot"`
	ProviderNetAgorot int64 `json:"provider_net_agorot"`
}

// PlatformFee is RouteWise's cut of an amount at a rate in basis points, rounded half-up to
// the nearest agora.
func PlatformFee(amountAgorot int64, feeBps int) int64 {
	if amountAgorot <= 0 || feeBps <= 0 {
		return 0
	}
	return (amountAgorot*int64(feeBps) + 5000) / 10000
}

// NetAmount is what the customer actually paid and kept paid: the amount less refunds.
func (p *Payment) NetAmount() int64 { return p.AmountAgorot - p.RefundedAgorot }

// WithSplit fills the derived fee / provider-net fields. The fee is charged on what the
// customer actually paid (refunds reduce it proportionally); unpaid payments carry the fee
// they *will* incur so the organization sees it up front.
func (p *Payment) WithSplit() *Payment {
	switch p.Status {
	case PaymentPending, PaymentPaid, PaymentRefunded:
		net := p.NetAmount()
		p.PlatformFeeAgorot = PlatformFee(net, p.PlatformFeeBps)
		p.ProviderNetAgorot = net - p.PlatformFeeAgorot
	default: // failed / cancelled: no money moved
		p.PlatformFeeAgorot, p.ProviderNetAgorot = 0, 0
	}
	return p
}

// PaymentSummary totals an organization's paid payments over a period.
type PaymentSummary struct {
	Currency string `json:"currency"`
	// What customers paid, less refunds.
	CollectedAgorot int64 `json:"collected_agorot"`
	// RouteWise's fee on that, split by how it reaches RouteWise.
	PlatformFeeAgorot  int64 `json:"platform_fee_agorot"`
	FeeCollectedAgorot int64 `json:"fee_collected_agorot"` // taken automatically by the gateway
	FeeOwedAgorot      int64 `json:"fee_owed_agorot"`      // on direct payments: billed to the org
	// What the organization keeps.
	ProviderNetAgorot int64 `json:"provider_net_agorot"`
	// Requests still waiting to be paid.
	PendingAgorot int64 `json:"pending_agorot"`
	PendingCount  int   `json:"pending_count"`
	PaidCount     int   `json:"paid_count"`
}
