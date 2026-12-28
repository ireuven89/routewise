package models

import (
	"testing"
	"time"
)

func TestCredentialStateAt(t *testing.T) {
	// 23:30 UTC on 9 March is already 10 March in Israel.
	now := time.Date(2027, 3, 9, 23, 30, 0, 0, time.UTC)
	date := func(s string) *string { return &s }

	tests := []struct {
		name    string
		status  CredentialStatus
		expires *string
		want    CredentialState
	}{
		{"pending ignores expiry", CredentialPending, date("2020-01-01"), CredentialStatePending},
		{"rejected ignores expiry", CredentialRejected, date("2030-01-01"), CredentialStateRejected},
		{"no expiry", CredentialApproved, nil, CredentialStateValid},
		{"expired yesterday in Israel", CredentialApproved, date("2027-03-09"), CredentialStateExpired},
		{"last valid day", CredentialApproved, date("2027-03-10"), CredentialStateExpiring},
		{"30 days left", CredentialApproved, date("2027-04-09"), CredentialStateExpiring},
		{"31 days left", CredentialApproved, date("2027-04-10"), CredentialStateValid},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c := &Credential{Status: tt.status, ExpiresOn: tt.expires}
			if got := c.StateAt(now); got != tt.want {
				t.Errorf("got %q, want %q", got, tt.want)
			}
		})
	}
}
