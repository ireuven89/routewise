package models

import "time"

type CredentialKind string

const (
	CredentialLicense     CredentialKind = "license"
	CredentialDiploma     CredentialKind = "diploma"
	CredentialCertificate CredentialKind = "certificate"
	CredentialInsurance   CredentialKind = "insurance"
)

type CredentialStatus string

const (
	CredentialPending  CredentialStatus = "pending"
	CredentialApproved CredentialStatus = "approved"
	CredentialRejected CredentialStatus = "rejected"
)

// CredentialState is what a document is worth today: its review status, with approved
// documents split by their expiry date.
type CredentialState string

const (
	CredentialStatePending  CredentialState = "pending"
	CredentialStateRejected CredentialState = "rejected"
	CredentialStateValid    CredentialState = "valid"
	CredentialStateExpiring CredentialState = "expiring"
	CredentialStateExpired  CredentialState = "expired"
)

// CredentialExpiryWarningDays is how long before expiry a document is flagged for renewal.
const CredentialExpiryWarningDays = 30

const TradeElectrical = "electrical"

// Badges customers see next to an organization. Only electricians are "licensed" (the law
// requires it); an approved document in any other trade is "certified".
const (
	BadgeLicensed  = "licensed"
	BadgeCertified = "certified"
)

// Credential is a professional document reviewed by RouteWise staff.
type Credential struct {
	ID               uint             `json:"id"`
	OrganizationID   uint             `json:"organization_id"`
	OrganizationName string           `json:"organization_name,omitempty"` // joined in for the admin review list
	WorkerID         *uint            `json:"worker_id"`
	WorkerName       string           `json:"worker_name,omitempty"`
	Kind             CredentialKind   `json:"kind"`
	Trade            string           `json:"trade,omitempty"`
	Number           string           `json:"number"`
	Grade            string           `json:"grade"`
	ExpiresOn        *string          `json:"expires_on"` // YYYY-MM-DD, the last valid day
	S3Key            string           `json:"-"`
	FileName         string           `json:"file_name"`
	MimeType         string           `json:"mime_type"`
	FileSize         int64            `json:"file_size"`
	Status           CredentialStatus `json:"status"`
	State            CredentialState  `json:"state"`
	RejectReason     string           `json:"reject_reason,omitempty"`
	ReviewedBy       *string          `json:"-"`
	ReviewedAt       *time.Time       `json:"reviewed_at,omitempty"`
	CreatedBy        *uint            `json:"-"`
	CreatedAt        time.Time        `json:"created_at"`
}

// StateAt is the credential's state on now's date in Israel.
func (c *Credential) StateAt(now time.Time) CredentialState {
	switch c.Status {
	case CredentialPending:
		return CredentialStatePending
	case CredentialRejected:
		return CredentialStateRejected
	}
	if c.ExpiresOn == nil {
		return CredentialStateValid
	}
	// YYYY-MM-DD strings order the same way as the dates.
	today := now.In(BusinessZone)
	switch {
	case *c.ExpiresOn < today.Format(time.DateOnly):
		return CredentialStateExpired
	case *c.ExpiresOn <= today.AddDate(0, 0, CredentialExpiryWarningDays).Format(time.DateOnly):
		return CredentialStateExpiring
	}
	return CredentialStateValid
}
