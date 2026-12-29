package models

import "time"

// FeeState says whether RouteWise has its fee on a payment yet.
type FeeState string

const (
	// FeeReceived: the gateway split it off, or the statement billing it is paid.
	FeeReceived FeeState = "received"
	// FeeOwed: not billed yet, or on a statement that is still open.
	FeeOwed FeeState = "owed"
)

// AdminPayment is one customer payment as RouteWise staff see it.
type AdminPayment struct {
	ID               uint   `json:"id"`
	OrganizationID   uint   `json:"organization_id"`
	OrganizationName string `json:"organization_name"`
	JobID            uint   `json:"job_id"`
	JobTitle         string `json:"job_title"`
	// FromRequest: won through a customer request, whose generated title the web app translates.
	FromRequest    bool          `json:"from_request"`
	CustomerName   string        `json:"customer_name"`
	AmountAgorot   int64         `json:"amount_agorot"`
	RefundedAgorot int64         `json:"refunded_agorot"`
	FeeAgorot      int64         `json:"fee_agorot"`
	FeeState       *FeeState     `json:"fee_state"` // nil until the customer has paid
	Status         PaymentStatus `json:"status"`
	Method         *string       `json:"method"`
	Date           time.Time     `json:"date"` // when paid, or requested if it wasn't
}

// AdminTotals adds up the payments customers made in the month.
type AdminTotals struct {
	PaymentCount      int   `json:"payment_count"`
	CollectedAgorot   int64 `json:"collected_agorot"` // less refunds
	RefundedAgorot    int64 `json:"refunded_agorot"`
	FeeAgorot         int64 `json:"fee_agorot"`
	FeeReceivedAgorot int64 `json:"fee_received_agorot"`
	FeeOwedAgorot     int64 `json:"fee_owed_agorot"`
	JobsCompleted     int   `json:"jobs_completed"`
	// BalanceAgorot is everything owed to RouteWise now, from every month.
	BalanceAgorot int64 `json:"balance_agorot"`
}

// AdminProvider is one organization's row. A negative balance is credit from refunds.
type AdminProvider struct {
	OrganizationID   uint   `json:"organization_id"`
	OrganizationName string `json:"organization_name"`
	AdminTotals
}

type ServiceJobCount struct {
	ServiceType string `json:"service_type"`
	Count       int    `json:"count"`
}

// AdminDashboard is one Israel calendar month across every organization.
type AdminDashboard struct {
	Month         string            `json:"month"` // YYYY-MM
	Totals        AdminTotals       `json:"totals"`
	JobsByService []ServiceJobCount `json:"jobs_by_service"`
	Providers     []AdminProvider   `json:"providers"`
	Payments      []AdminPayment    `json:"payments"`
}

// CompletedJobs counts an organization's completed jobs of one service type.
type CompletedJobs struct {
	OrganizationID   uint
	OrganizationName string
	ServiceType      string
	Count            int
}

// FeeBalance is what an organization owes RouteWise now, over all months.
type FeeBalance struct {
	OrganizationID   uint
	OrganizationName string
	Agorot           int64
}
