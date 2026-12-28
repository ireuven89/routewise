package service

import (
	"strings"
	"testing"

	"github.com/ireuven89/routewise/internal/models"
)

func TestCustomerMessagesFollowLanguage(t *testing.T) {
	const url = "https://app.test/r/1"
	for _, tt := range []struct{ language, service, chose string }{
		{models.LanguageHebrew, "אינסטלציה", "בחרתם"},
		{"", "אינסטלציה", "בחרתם"},
		{models.LanguageEnglish, "plumbing", "You chose"},
	} {
		sr := &models.ServiceRequest{ServiceType: "plumbing", CustomerName: "Dana", Language: tt.language}
		link, confirmation := buildTrackingLinkSMS(sr, url), buildAwardConfirmationSMS(sr, "Acme", url)
		for _, msg := range []string{link, confirmation} {
			if !strings.Contains(msg, tt.service) || !strings.HasSuffix(msg, url) {
				t.Errorf("language %q: %q", tt.language, msg)
			}
		}
		if !strings.Contains(confirmation, tt.chose) || !strings.Contains(confirmation, "Acme") {
			t.Errorf("language %q: %q", tt.language, confirmation)
		}
	}
}

func TestProviderMessages(t *testing.T) {
	sr := &models.ServiceRequest{ServiceType: "hvac", CustomerName: "Dana", CustomerPhone: "+972501234567", Address: "Herzl 1"}

	won := buildBidAwardedMessage(sr)
	for _, want := range []string{"מיזוג אוויר", "Dana", "\u200e+972501234567", "Herzl 1"} {
		if !strings.Contains(won, want) {
			t.Errorf("won message lacks %q: %q", want, won)
		}
	}
	// Before and after losing, a provider must not learn who the customer is.
	for _, msg := range []string{buildNewLeadMessage(sr), buildBidRejectedMessage(sr)} {
		if strings.Contains(msg, "Dana") || strings.Contains(msg, "501234567") {
			t.Errorf("message leaks customer details: %q", msg)
		}
	}
	// Missing details leave no empty lines or labels behind.
	if msg := buildNewLeadMessage(&models.ServiceRequest{ServiceType: "roofing"}); strings.Contains(msg, "כתובת") || strings.Contains(msg, "\n\n") || !strings.Contains(msg, "roofing") {
		t.Errorf("got %q", msg)
	}
}
