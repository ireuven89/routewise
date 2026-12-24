//go:build integration

package integration

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"testing"

	"github.com/ireuven89/routewise/internal/models"
	"github.com/ireuven89/routewise/internal/service"
)

// testCheckoutGateway stands in for RouteWise's merchant account at a payment provider. Its
// checkout ids are "tp-<our checkout id>" and its webhooks are plain JSON:
// {"event_id", "checkout", "type", "amount_agorot"}.
type testCheckoutGateway struct {
	mu     sync.Mutex
	opened []service.FeeCheckoutRequest
}

var testCheckout = &testCheckoutGateway{}

func (g *testCheckoutGateway) Name() string { return "testpay" }

func (g *testCheckoutGateway) CreateFeeCheckout(_ context.Context, req service.FeeCheckoutRequest) (*service.GatewayPayment, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.opened = append(g.opened, req)
	id := fmt.Sprintf("tp-%d", req.CheckoutID)
	return &service.GatewayPayment{ExternalID: id, PaymentURL: "https://pay.test/" + id}, nil
}

func (g *testCheckoutGateway) openedFor(statementID uint) int {
	g.mu.Lock()
	defer g.mu.Unlock()
	n := 0
	for _, r := range g.opened {
		if r.StatementID == statementID {
			n++
		}
	}
	return n
}

type testCheckoutEvent struct {
	EventID      string `json:"event_id"`
	Checkout     string `json:"checkout"`
	Type         string `json:"type"`
	AmountAgorot int64  `json:"amount_agorot"`
}

func (g *testCheckoutGateway) ParseWebhook(_ http.Header, body []byte) (*service.GatewayEvent, error) {
	var e testCheckoutEvent
	if err := json.Unmarshal(body, &e); err != nil {
		return nil, errors.New("bad webhook body")
	}
	return &service.GatewayEvent{
		EventID: e.EventID, ExternalPaymentID: e.Checkout, Type: service.GatewayEventType(e.Type),
		AmountAgorot: e.AmountAgorot, Payload: body,
	}, nil
}

type checkoutJSON struct {
	ID           uint   `json:"id"`
	StatementID  uint   `json:"statement_id"`
	CheckoutURL  string `json:"checkout_url"`
	AmountAgorot int64  `json:"amount_agorot"`
	Status       string `json:"status"`
}

func payNow(t *testing.T, p provider, statementID uint) (int, checkoutJSON) {
	t.Helper()
	var out checkoutJSON
	status := doJSON(t, http.MethodPost, fmt.Sprintf("/payments/fees/statements/%d/checkout", statementID), p.token, nil, &out)
	return status, out
}

func checkoutWebhook(t *testing.T, e testCheckoutEvent) int {
	t.Helper()
	b, _ := json.Marshal(e)
	resp, err := http.Post(testServer.URL+"/api/v1/public/billing/webhooks/testpay", "application/json", bytes.NewReader(b))
	if err != nil {
		t.Fatalf("webhook: %v", err)
	}
	resp.Body.Close()
	return resp.StatusCode
}

func orgStatement(t *testing.T, p provider, id uint) statementJSON {
	t.Helper()
	var st statementJSON
	expectStatus(t, doJSON(t, http.MethodGet, fmt.Sprintf("/payments/fees/statements/%d", id), p.token, nil, &st),
		http.StatusOK, "get statement")
	return st
}

func countRows(t *testing.T, query string, args ...interface{}) int {
	t.Helper()
	var n int
	if err := testDB.QueryRow(query, args...).Scan(&n); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
	return n
}

func TestFeeCheckout_PayNowMarksTheStatementPaid(t *testing.T) {
	p := registerProvider(t, "Pay Now Co", 32.08, 34.78)
	other := registerProvider(t, "Pay Now Other", 32.08, 34.78)
	directPayment(t, p, 1000, israelTime(2024, 5, 10)) // fee 5000
	st := statementFor(issueStatements(t, "2024-05"), p.orgID)
	if st == nil || st.FeeAgorot != 5000 {
		t.Fatalf("May statement = %+v, want fee 5000", st)
	}

	var fees struct {
		OnlinePayment bool `json:"online_payment"`
	}
	expectStatus(t, doJSON(t, http.MethodGet, "/payments/fees", p.token, nil, &fees), http.StatusOK, "fees")
	if !fees.OnlinePayment {
		t.Error("online_payment = false with a checkout provider configured")
	}

	// Another organization can't pay (or see) this statement.
	status, _ := payNow(t, other, st.ID)
	expectStatus(t, status, http.StatusNotFound, "pay another org's statement")

	status, co := payNow(t, p, st.ID)
	expectStatus(t, status, http.StatusOK, "pay now")
	wantURL := fmt.Sprintf("https://pay.test/tp-%d", co.ID)
	if co.CheckoutURL != wantURL || co.AmountAgorot != 5000 || co.Status != "pending" || co.StatementID != st.ID {
		t.Fatalf("checkout = %+v, want %s for 5000", co, wantURL)
	}

	// A second click reopens the same page instead of opening a second charge.
	status, again := payNow(t, p, st.ID)
	expectStatus(t, status, http.StatusOK, "pay now again")
	if again.ID != co.ID || testCheckout.openedFor(st.ID) != 1 {
		t.Errorf("second click opened checkout %d (provider calls %d), want %d (1)", again.ID, testCheckout.openedFor(st.ID), co.ID)
	}

	// The provider reports it paid; the statement is paid with the provider as reference.
	ext := fmt.Sprintf("tp-%d", co.ID)
	paid := testCheckoutEvent{EventID: "evt-paid-" + ext, Checkout: ext, Type: "paid", AmountAgorot: 5000}
	expectStatus(t, checkoutWebhook(t, paid), http.StatusOK, "paid webhook")
	got := orgStatement(t, p, st.ID)
	if got.Status != "paid" || got.PaidReference != ext {
		t.Errorf("statement = %s ref %q, want paid ref %q", got.Status, got.PaidReference, ext)
	}
	var by string
	testDB.QueryRow(`SELECT marked_paid_by FROM fee_statements WHERE id = $1`, st.ID).Scan(&by)
	if by != "testpay" {
		t.Errorf("marked_paid_by = %q, want testpay", by)
	}

	// Redelivery is acknowledged and recorded once.
	expectStatus(t, checkoutWebhook(t, paid), http.StatusOK, "paid webhook redelivered")
	if n := countRows(t, `SELECT COUNT(*) FROM fee_checkout_events WHERE external_event_id = $1`, paid.EventID); n != 1 {
		t.Errorf("events recorded = %d, want 1", n)
	}

	// Paid statements can't be paid again.
	status, _ = payNow(t, p, st.ID)
	expectStatus(t, status, http.StatusConflict, "pay a paid statement")
}

func TestFeeCheckout_FailedAttemptAndWrongAmount(t *testing.T) {
	p := registerProvider(t, "Pay Fail Co", 32.08, 34.78)
	directPayment(t, p, 200, israelTime(2024, 6, 3)) // fee 1000
	st := statementFor(issueStatements(t, "2024-06"), p.orgID)
	if st == nil {
		t.Fatal("no June statement")
	}
	_, co := payNow(t, p, st.ID)
	ext := fmt.Sprintf("tp-%d", co.ID)

	expectStatus(t, checkoutWebhook(t, testCheckoutEvent{EventID: "f-" + ext, Checkout: ext, Type: "failed"}),
		http.StatusOK, "failed webhook")
	var status string
	testDB.QueryRow(`SELECT status FROM fee_checkouts WHERE id = $1`, co.ID).Scan(&status)
	if status != string(models.FeeCheckoutFailed) {
		t.Errorf("checkout status = %s, want failed", status)
	}
	if got := orgStatement(t, p, st.ID); got.Status != "open" {
		t.Errorf("statement = %s after a failed attempt, want open", got.Status)
	}

	// "Paid" for a different amount is recorded but changes nothing.
	expectStatus(t, checkoutWebhook(t, testCheckoutEvent{EventID: "w-" + ext, Checkout: ext, Type: "paid", AmountAgorot: 1}),
		http.StatusOK, "wrong-amount webhook")
	if got := orgStatement(t, p, st.ID); got.Status != "open" {
		t.Errorf("statement = %s after a wrong-amount payment, want open", got.Status)
	}

	// The failed attempt can still succeed (the payer retried on the provider's page).
	expectStatus(t, checkoutWebhook(t, testCheckoutEvent{EventID: "p-" + ext, Checkout: ext, Type: "paid", AmountAgorot: 1000}),
		http.StatusOK, "paid after failed")
	if got := orgStatement(t, p, st.ID); got.Status != "paid" {
		t.Errorf("statement = %s, want paid", got.Status)
	}

	// Unknown checkouts and unknown providers.
	expectStatus(t, checkoutWebhook(t, testCheckoutEvent{EventID: "u-1", Checkout: "tp-nope", Type: "paid"}),
		http.StatusOK, "unknown checkout")
	if n := countRows(t, `SELECT COUNT(*) FROM fee_checkout_events WHERE external_event_id = 'u-1' AND checkout_id IS NULL`); n != 1 {
		t.Errorf("unknown checkout events = %d, want 1", n)
	}
	resp, err := http.Post(testServer.URL+"/api/v1/public/billing/webhooks/other", "application/json", bytes.NewReader([]byte(`{}`)))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	expectStatus(t, resp.StatusCode, http.StatusNotFound, "unknown provider")
}

func TestFeeCheckout_PaidAfterMarkedByHandIsKeptForRefund(t *testing.T) {
	p := registerProvider(t, "Pay Twice Co", 32.08, 34.78)
	directPayment(t, p, 400, israelTime(2024, 7, 8)) // fee 2000
	st := statementFor(issueStatements(t, "2024-07"), p.orgID)
	if st == nil {
		t.Fatal("no July statement")
	}
	_, co := payNow(t, p, st.ID)
	ext := fmt.Sprintf("tp-%d", co.ID)

	// Staff record a bank transfer, then the online payment also arrives.
	admin := platformAdmin(t)
	expectStatus(t, doJSON(t, http.MethodPost, fmt.Sprintf("/admin/fee-statements/%d/mark-paid", st.ID), admin,
		map[string]string{"reference": "bank-77"}, nil), http.StatusOK, "mark paid by hand")
	expectStatus(t, checkoutWebhook(t, testCheckoutEvent{EventID: "d-" + ext, Checkout: ext, Type: "paid", AmountAgorot: 2000}),
		http.StatusOK, "paid webhook after manual payment")

	got := orgStatement(t, p, st.ID)
	if got.PaidReference != "bank-77" {
		t.Errorf("statement reference = %q, want the manual bank-77 kept", got.PaidReference)
	}
	// The checkout is paid, so staff can find the double payment and refund it.
	var status string
	testDB.QueryRow(`SELECT status FROM fee_checkouts WHERE id = $1`, co.ID).Scan(&status)
	if status != "paid" {
		t.Errorf("checkout status = %s, want paid", status)
	}
}
