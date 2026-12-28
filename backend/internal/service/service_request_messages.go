package service

import (
	"fmt"
	"strings"

	"github.com/ireuven89/routewise/internal/models"
)

// Texts sent over WhatsApp (to organizations, always Hebrew) and SMS (to the customer, in the
// language they used).

var serviceNames = map[string]struct{ he, en string }{
	"hvac":         {"מיזוג אוויר", "air conditioning"},
	"plumbing":     {"אינסטלציה", "plumbing"},
	"electrical":   {"חשמל", "electrical"},
	"construction": {"בנייה", "construction"},
}

func serviceName(serviceType, language string) string {
	n, ok := serviceNames[serviceType]
	switch {
	case !ok:
		return serviceType
	case language == models.LanguageEnglish:
		return n.en
	}
	return n.he
}

// ltr keeps a phone number's leading + on the left inside Hebrew text.
func ltr(s string) string { return "\u200e" + s }

// messageLines joins the non-empty lines.
func messageLines(lines ...string) string {
	kept := lines[:0]
	for _, l := range lines {
		if strings.TrimSpace(l) != "" {
			kept = append(kept, l)
		}
	}
	return strings.Join(kept, "\n")
}

func labeled(label, value string) string {
	if strings.TrimSpace(value) == "" {
		return ""
	}
	return label + ": " + value
}

func buildNewLeadMessage(sr *models.ServiceRequest) string {
	return messageLines(
		fmt.Sprintf("ליד חדש באזור שלכם: %s", serviceName(sr.ServiceType, models.LanguageHebrew)),
		sr.Description,
		labeled("כתובת", sr.Address),
		"היכנסו ל-RouteWise כדי לשלוח הצעה.",
	)
}

func buildBidAwardedMessage(sr *models.ServiceRequest) string {
	return messageLines(
		fmt.Sprintf("זכיתם בעבודה! %s", serviceName(sr.ServiceType, models.LanguageHebrew)),
		labeled("לקוח", sr.CustomerName),
		labeled("טלפון", ltr(sr.CustomerPhone)),
		labeled("כתובת", sr.Address),
		"הלקוח מחכה שתיצרו קשר. העבודה נוספה ליומן שלכם ב-RouteWise.",
	)
}

func buildBidRejectedMessage(sr *models.ServiceRequest) string {
	return messageLines(
		fmt.Sprintf("הלקוח בחר בספק אחר לעבודה: %s", serviceName(sr.ServiceType, models.LanguageHebrew)),
		labeled("כתובת", sr.Address),
	)
}

func buildTrackingLinkSMS(sr *models.ServiceRequest, url string) string {
	service := serviceName(sr.ServiceType, sr.Language)
	if sr.Language == models.LanguageEnglish {
		return fmt.Sprintf("Hi %s, your %s request was sent to nearby providers. See offers and choose one: %s",
			sr.CustomerName, service, url)
	}
	return fmt.Sprintf("שלום %s, הבקשה שלכם (%s) נשלחה לספקים באזור. לצפייה בהצעות ולבחירה: %s",
		sr.CustomerName, service, url)
}

func buildAwardConfirmationSMS(sr *models.ServiceRequest, orgName, url string) string {
	service := serviceName(sr.ServiceType, sr.Language)
	if sr.Language == models.LanguageEnglish {
		return fmt.Sprintf("You chose %s for your %s job. They'll be in touch. Details: %s", orgName, service, url)
	}
	return fmt.Sprintf("בחרתם ב-%s לעבודה (%s). הם ייצרו איתכם קשר. פרטים: %s", orgName, service, url)
}
