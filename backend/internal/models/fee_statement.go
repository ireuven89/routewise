package models

import "time"

// FeeStatementStatus: a statement is open until RouteWise staff record that the
// organization paid it.
type FeeStatementStatus string

const (
	FeeStatementOpen FeeStatementStatus = "open"
	FeeStatementPaid FeeStatementStatus = "paid"
)

// FeeStatement bills an organization, for one Israel calendar month, the platform fee on
// payments it collected itself (collected_via = direct).
type FeeStatement struct {
	ID               uint               `json:"id"`
	OrganizationID   uint               `json:"organization_id"`
	OrganizationName string             `json:"organization_name,omitempty"`
	PeriodStart      time.Time          `json:"-"`
	PeriodEnd        time.Time          `json:"-"`
	Month            string             `json:"month"` // YYYY-MM
	Currency         string             `json:"currency"`
	CollectedAgorot  int64              `json:"collected_agorot"`
	FeeAgorot        int64              `json:"fee_agorot"`
	Status           FeeStatementStatus `json:"status"`
	PaidAt           *time.Time         `json:"paid_at"`
	PaidReference    *string            `json:"paid_reference"`
	MarkedPaidBy     *string            `json:"marked_paid_by,omitempty"`
	CreatedAt        time.Time          `json:"created_at"`

	Lines []FeeStatementLine `json:"lines,omitempty"`
}

type FeeStatementLineKind string

const (
	// FeeLineCharge bills the fee on one payment.
	FeeLineCharge FeeStatementLineKind = "charge"
	// FeeLineCredit gives back the fee on a refund of a payment billed on an earlier statement.
	FeeLineCredit FeeStatementLineKind = "credit"
)

// FeeStatementLine is a snapshot taken when the statement was issued.
type FeeStatementLine struct {
	ID           uint                 `json:"id"`
	StatementID  uint                 `json:"statement_id"`
	Kind         FeeStatementLineKind `json:"kind"`
	PaymentID    *uint                `json:"payment_id"`
	RefundID     *uint                `json:"refund_id"`
	JobTitle     string               `json:"job_title"`
	CustomerName string               `json:"customer_name"`
	Method       *string              `json:"method"`
	OccurredAt   *time.Time           `json:"occurred_at"`
	AmountAgorot int64                `json:"amount_agorot"`
	FeeAgorot    int64                `json:"fee_agorot"`
}

// UnpaidCompletedJob is an audit flag: a priced job completed a while ago with no payment
// recorded as paid. Either the customer hasn't paid, or the payment wasn't recorded.
type UnpaidCompletedJob struct {
	JobID            uint      `json:"job_id"`
	OrganizationID   uint      `json:"organization_id"`
	OrganizationName string    `json:"organization_name,omitempty"`
	Title            string    `json:"title"`
	CustomerName     string    `json:"customer_name"`
	PriceAgorot      int64     `json:"price_agorot"`
	CompletedAt      time.Time `json:"completed_at"`
	// The newest payment's status, if one was requested (pending, cancelled, failed).
	PaymentStatus *string `json:"payment_status"`
}

// PaymentRefund is one refund of a payment.
type PaymentRefund struct {
	ID              uint      `json:"id"`
	PaymentID       uint      `json:"payment_id"`
	AmountAgorot    int64     `json:"amount_agorot"`
	FeeCreditAgorot int64     `json:"fee_credit_agorot"`
	IdempotencyKey  *string   `json:"-"`
	CreatedBy       *uint     `json:"created_by"`
	CreatedAt       time.Time `json:"created_at"`
}

// FeeCheckoutStatus: a checkout is pending until the payment provider reports it paid or failed.
type FeeCheckoutStatus string

const (
	FeeCheckoutPending FeeCheckoutStatus = "pending"
	FeeCheckoutPaid    FeeCheckoutStatus = "paid"
	FeeCheckoutFailed  FeeCheckoutStatus = "failed"
)

// FeeCheckout is one attempt to pay a fee statement online, on the payment provider's page.
type FeeCheckout struct {
	ID             uint              `json:"id"`
	StatementID    uint              `json:"statement_id"`
	OrganizationID uint              `json:"organization_id"`
	Provider       string            `json:"provider"`
	ExternalID     *string           `json:"-"`
	CheckoutURL    *string           `json:"checkout_url"`
	AmountAgorot   int64             `json:"amount_agorot"`
	Currency       string            `json:"currency"`
	Status         FeeCheckoutStatus `json:"status"`
	CreatedBy      *uint             `json:"-"`
	CreatedAt      time.Time         `json:"created_at"`
	PaidAt         *time.Time        `json:"paid_at"`
}
