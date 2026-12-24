//go:build integration

package integration

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/ireuven89/routewise/internal/repository"
)

// platformAdminEmail is the RouteWise staff address the harness router treats as an admin.
const platformAdminEmail = "staff@routewise.test"

var (
	adminOnce  sync.Once
	adminToken string
)

// platformAdmin registers the staff account once (admins log in with an ordinary account).
func platformAdmin(t *testing.T) string {
	t.Helper()
	adminOnce.Do(func() {
		var reg struct {
			Token string `json:"token"`
		}
		status := doJSON(t, http.MethodPost, "/register", "", map[string]interface{}{
			"email": platformAdminEmail, "password": "integration-pass", "name": "Staff",
			"phone": "+972500000001", "company_name": "RouteWise", "industry": "hvac",
		}, &reg)
		expectStatus(t, status, http.StatusCreated, "register platform admin")
		adminToken = reg.Token
	})
	return adminToken
}

type paymentJSON struct {
	ID             uint   `json:"id"`
	Status         string `json:"status"`
	AmountAgorot   int64  `json:"amount_agorot"`
	RefundedAgorot int64  `json:"refunded_agorot"`
}

// completedJob creates a job and marks it completed with a price, as of completedAt.
func completedJob(t *testing.T, p provider, price float64, completedAt time.Time) uint {
	t.Helper()
	jobID := createAssignedJob(t, p, addCustomer(t, p.orgID), nil)
	if _, err := testDB.Exec(`UPDATE jobs SET status = 'completed', price = $1, completed_at = $2 WHERE id = $3`,
		price, completedAt.In(time.Local), jobID); err != nil {
		t.Fatalf("complete job: %v", err)
	}
	return jobID
}

// directPayment is a job paid by Bit straight to the organization, paid at paidAt.
func directPayment(t *testing.T, p provider, price float64, paidAt time.Time) uint {
	t.Helper()
	jobID := completedJob(t, p, price, paidAt)
	var pay paymentJSON
	expectStatus(t, doJSON(t, http.MethodPost, fmt.Sprintf("/jobs/%d/payments", jobID), p.token, nil, &pay),
		http.StatusCreated, "request payment")
	expectStatus(t, doJSON(t, http.MethodPost, fmt.Sprintf("/payments/%d/mark-paid", pay.ID), p.token,
		map[string]string{"method": "bit"}, nil), http.StatusOK, "mark paid")
	if _, err := testDB.Exec(`UPDATE payments SET paid_at = $1 WHERE id = $2`, paidAt, pay.ID); err != nil {
		t.Fatalf("backdate payment: %v", err)
	}
	return pay.ID
}

func refund(t *testing.T, p provider, paymentID uint, amount int64, key string) (int, paymentJSON) {
	t.Helper()
	var out paymentJSON
	body := map[string]interface{}{"amount_agorot": amount}
	if key != "" {
		body["idempotency_key"] = key
	}
	status := doJSON(t, http.MethodPost, fmt.Sprintf("/payments/%d/refund", paymentID), p.token, body, &out)
	return status, out
}

func refundRows(t *testing.T, paymentID uint) int {
	t.Helper()
	var n int
	if err := testDB.QueryRow(`SELECT COUNT(*) FROM payment_refunds WHERE payment_id = $1`, paymentID).Scan(&n); err != nil {
		t.Fatalf("count refunds: %v", err)
	}
	return n
}

// -----------------------------------------------------------------------
// Refunds are idempotent per key
// -----------------------------------------------------------------------

func TestPayments_RefundIdempotencyKey(t *testing.T) {
	p := registerProvider(t, "Refund Co", 32.08, 34.78)
	payID := directPayment(t, p, 1000, time.Now())

	status, got := refund(t, p, payID, 30000, "refund-key-1")
	expectStatus(t, status, http.StatusOK, "first refund")
	status, again := refund(t, p, payID, 30000, "refund-key-1")
	expectStatus(t, status, http.StatusOK, "replayed refund")
	if got.RefundedAgorot != 30000 || again.RefundedAgorot != 30000 {
		t.Errorf("refunded = %d then %d, want 30000 both times", got.RefundedAgorot, again.RefundedAgorot)
	}
	if n := refundRows(t, payID); n != 1 {
		t.Errorf("refund rows = %d, want 1", n)
	}

	status, _ = refund(t, p, payID, 10000, "refund-key-1")
	expectStatus(t, status, http.StatusConflict, "same key, different amount")

	// Without a key, every request is a new refund.
	refund(t, p, payID, 10000, "")
	_, got = refund(t, p, payID, 10000, "")
	if got.RefundedAgorot != 50000 {
		t.Errorf("refunded = %d, want 50000", got.RefundedAgorot)
	}
}

func TestPayments_ConcurrentRefundsWithOneKeyApplyOnce(t *testing.T) {
	p := registerProvider(t, "Race Refund Co", 32.08, 34.78)
	payID := directPayment(t, p, 1000, time.Now())

	var wg sync.WaitGroup
	statuses := make([]int, 8)
	for i := range statuses {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			statuses[i], _ = refund(t, p, payID, 20000, "double-click")
		}(i)
	}
	wg.Wait()
	for i, s := range statuses {
		if s != http.StatusOK {
			t.Errorf("request %d: status %d, want 200", i, s)
		}
	}
	if n := refundRows(t, payID); n != 1 {
		t.Errorf("refund rows = %d, want 1", n)
	}
	var refunded int64
	testDB.QueryRow(`SELECT refunded_agorot FROM payments WHERE id = $1`, payID).Scan(&refunded)
	if refunded != 20000 {
		t.Errorf("refunded_agorot = %d, want 20000", refunded)
	}
}

// -----------------------------------------------------------------------
// Webhooks: recorded and applied in one transaction
// -----------------------------------------------------------------------

func TestPayments_WebhookIsRecordedOnlyWhenApplied(t *testing.T) {
	p := registerProvider(t, "Webhook Co", 32.08, 34.78)
	jobID := completedJob(t, p, 300, time.Now())
	var pay paymentJSON
	expectStatus(t, doJSON(t, http.MethodPost, fmt.Sprintf("/jobs/%d/payments", jobID), p.token, nil, &pay),
		http.StatusCreated, "request payment")

	repo := repository.NewPaymentRepository(testDB)
	ctx := context.Background()
	eventID := fmt.Sprintf("evt-%d", pay.ID)
	rec := repository.WebhookRecord{
		PaymentID: &pay.ID, Provider: "testpay", EventID: eventID, EventType: "paid",
		Action: repository.WebhookMarkPaid, At: time.Now(),
	}

	// Applying fails (the method doesn't fit payments.method): nothing may be recorded, or the
	// redelivery would be skipped as a duplicate and the payment would stay pending.
	tooLong := "a-payment-method-name-that-is-too-long"
	failing := rec
	failing.Method = &tooLong
	if _, err := repo.ApplyWebhook(ctx, failing); err == nil {
		t.Fatal("expected the failing apply to return an error")
	}
	var events int
	testDB.QueryRow(`SELECT COUNT(*) FROM payment_events WHERE external_event_id = $1`, eventID).Scan(&events)
	if events != 0 {
		t.Fatalf("event recorded after a failed apply (%d rows)", events)
	}

	// The gateway redelivers: now it applies.
	bit := "bit"
	rec.Method = &bit
	fresh, err := repo.ApplyWebhook(ctx, rec)
	if err != nil || !fresh {
		t.Fatalf("redelivery: fresh=%v err=%v, want fresh and no error", fresh, err)
	}
	var status, via string
	testDB.QueryRow(`SELECT status, collected_via FROM payments WHERE id = $1`, pay.ID).Scan(&status, &via)
	if status != "paid" || via != "gateway" {
		t.Errorf("payment = %s via %s, want paid via gateway", status, via)
	}

	// A further redelivery is a no-op.
	fresh, err = repo.ApplyWebhook(ctx, rec)
	if err != nil || fresh {
		t.Errorf("second redelivery: fresh=%v err=%v, want not fresh and no error", fresh, err)
	}

	// An event that no longer fits the payment is kept for audit, and reported.
	late := rec
	late.EventID = eventID + "-failed"
	late.Action = repository.WebhookMarkFailed
	fresh, err = repo.ApplyWebhook(ctx, late)
	if !fresh || !errors.Is(err, repository.ErrPaymentStateChanged) {
		t.Errorf("late failed event: fresh=%v err=%v, want recorded + ErrPaymentStateChanged", fresh, err)
	}
}

// -----------------------------------------------------------------------
// Monthly fee statements
// -----------------------------------------------------------------------

type statementJSON struct {
	ID              uint   `json:"id"`
	OrganizationID  uint   `json:"organization_id"`
	Month           string `json:"month"`
	CollectedAgorot int64  `json:"collected_agorot"`
	FeeAgorot       int64  `json:"fee_agorot"`
	Status          string `json:"status"`
	PaidReference   string `json:"paid_reference"`
	Lines           []struct {
		Kind         string `json:"kind"`
		AmountAgorot int64  `json:"amount_agorot"`
		FeeAgorot    int64  `json:"fee_agorot"`
	} `json:"lines"`
}

func issueStatements(t *testing.T, month string) []statementJSON {
	t.Helper()
	var out struct {
		Issued []statementJSON `json:"issued"`
	}
	expectStatus(t, doJSON(t, http.MethodPost, "/admin/fee-statements/issue", platformAdmin(t),
		map[string]string{"month": month}, &out), http.StatusOK, "issue statements "+month)
	return out.Issued
}

func statementFor(issued []statementJSON, orgID uint) *statementJSON {
	for i := range issued {
		if issued[i].OrganizationID == orgID {
			return &issued[i]
		}
	}
	return nil
}

func israelTime(y int, m time.Month, d int) time.Time {
	loc, _ := time.LoadLocation("Asia/Jerusalem")
	return time.Date(y, m, d, 12, 0, 0, 0, loc)
}

func TestFeeStatements_BillDirectPaymentsAndCreditLaterRefunds(t *testing.T) {
	p := registerProvider(t, "Statement Co", 32.08, 34.78)
	other := registerProvider(t, "Other Co", 32.08, 34.78)

	// March 2025: two Bit payments collected directly, one gateway payment (never billed here).
	pay1 := directPayment(t, p, 450.50, israelTime(2025, 3, 10))
	pay2 := directPayment(t, p, 1000, israelTime(2025, 3, 20))
	gw := directPayment(t, p, 800, israelTime(2025, 3, 25))
	testDB.Exec(`UPDATE payments SET collected_via = 'gateway' WHERE id = $1`, gw)
	// Refunded before billing: the charge is taken on the net amount.
	status, _ := refund(t, p, pay2, 10000, "pre-bill")
	expectStatus(t, status, http.StatusOK, "refund before billing")
	_ = pay1

	issued := issueStatements(t, "2025-03")
	march := statementFor(issued, p.orgID)
	if march == nil {
		t.Fatalf("no March statement for the organization; issued %+v", issued)
	}
	// 5% of 450.50 = 22.525 -> 22.53; 5% of 900.00 = 45.00
	if march.FeeAgorot != 2253+4500 || march.CollectedAgorot != 45050+90000 || len(march.Lines) != 2 {
		t.Errorf("March = fee %d collected %d lines %d, want 6753 / 135050 / 2",
			march.FeeAgorot, march.CollectedAgorot, len(march.Lines))
	}

	// Issuing again bills nobody twice.
	if again := statementFor(issueStatements(t, "2025-03"), p.orgID); again != nil {
		t.Errorf("second issue for March created another statement: %+v", again)
	}

	// April: a refund of an already-billed payment is credited; a new payment is charged.
	refund(t, p, pay2, 20000, "post-bill")
	testDB.Exec(`UPDATE payment_refunds SET created_at = $1 WHERE idempotency_key = 'post-bill'`, israelTime(2025, 4, 2))
	directPayment(t, p, 300, israelTime(2025, 4, 15))

	var fees struct {
		UnbilledFeeAgorot int64 `json:"unbilled_fee_agorot"`
		OpenFeeAgorot     int64 `json:"open_fee_agorot"`
	}
	expectStatus(t, doJSON(t, http.MethodGet, "/payments/fees", p.token, nil, &fees), http.StatusOK, "org fees")
	// 1500 (5% of 300) minus 1000 (fee on 900 -> 700 went from 4500 to 3500)
	if fees.UnbilledFeeAgorot != 500 || fees.OpenFeeAgorot != 6753 {
		t.Errorf("fees = unbilled %d open %d, want 500 / 6753", fees.UnbilledFeeAgorot, fees.OpenFeeAgorot)
	}

	april := statementFor(issueStatements(t, "2025-04"), p.orgID)
	if april == nil || april.FeeAgorot != 500 || len(april.Lines) != 2 {
		t.Fatalf("April = %+v, want fee 500 with a charge and a credit", april)
	}
	kinds := map[string]int64{}
	for _, l := range april.Lines {
		kinds[l.Kind] = l.FeeAgorot
	}
	if kinds["charge"] != 1500 || kinds["credit"] != -1000 {
		t.Errorf("April lines = %v, want charge 1500 and credit -1000", kinds)
	}

	// The organization sees its own statements, not another's.
	expectStatus(t, doJSON(t, http.MethodGet, fmt.Sprintf("/payments/fees/statements/%d", march.ID), p.token, nil, nil),
		http.StatusOK, "own statement")
	expectStatus(t, doJSON(t, http.MethodGet, fmt.Sprintf("/payments/fees/statements/%d", march.ID), other.token, nil, nil),
		http.StatusNotFound, "another organization's statement")

	// Only platform admins issue statements or record payments.
	expectStatus(t, doJSON(t, http.MethodPost, "/admin/fee-statements/issue", p.token,
		map[string]string{"month": "2025-03"}, nil), http.StatusForbidden, "organization user issuing")

	var paid statementJSON
	expectStatus(t, doJSON(t, http.MethodPost, fmt.Sprintf("/admin/fee-statements/%d/mark-paid", march.ID), platformAdmin(t),
		map[string]string{"reference": "transfer 4471"}, &paid), http.StatusOK, "mark statement paid")
	if paid.Status != "paid" || paid.PaidReference != "transfer 4471" {
		t.Errorf("after mark paid = %+v", paid)
	}
	expectStatus(t, doJSON(t, http.MethodPost, fmt.Sprintf("/admin/fee-statements/%d/mark-paid", march.ID), platformAdmin(t),
		nil, nil), http.StatusConflict, "mark paid twice")
}

func TestFeeStatements_OnlyForMonthsThatEnded(t *testing.T) {
	month := time.Now().In(time.FixedZone("IL", 2*3600)).Format("2006-01")
	expectStatus(t, doJSON(t, http.MethodPost, "/admin/fee-statements/issue", platformAdmin(t),
		map[string]string{"month": month}, nil), http.StatusBadRequest, "issue the current month")
}

// -----------------------------------------------------------------------
// Audit safeguards
// -----------------------------------------------------------------------

func TestJobs_DeletingAJobWithPaymentsIsRefused(t *testing.T) {
	p := registerProvider(t, "Delete Co", 32.08, 34.78)
	payID := directPayment(t, p, 200, time.Now())
	var jobID uint
	testDB.QueryRow(`SELECT job_id FROM payments WHERE id = $1`, payID).Scan(&jobID)

	expectStatus(t, doJSON(t, http.MethodDelete, fmt.Sprintf("/jobs/%d", jobID), p.token, nil, nil),
		http.StatusConflict, "delete a paid job")
	var n int
	testDB.QueryRow(`SELECT COUNT(*) FROM payments WHERE id = $1`, payID).Scan(&n)
	if n != 1 {
		t.Error("the payment was deleted")
	}

	plain := createAssignedJob(t, p, addCustomer(t, p.orgID), nil)
	expectStatus(t, doJSON(t, http.MethodDelete, fmt.Sprintf("/jobs/%d", plain), p.token, nil, nil),
		http.StatusOK, "delete a job without payments")
}

func TestAudit_UnpaidCompletedJobs(t *testing.T) {
	p := registerProvider(t, "Audit Co", 32.08, 34.78)
	old := completedJob(t, p, 500, time.Now().AddDate(0, 0, -10))
	recent := completedJob(t, p, 500, time.Now().AddDate(0, 0, -2))
	paid := directPayment(t, p, 500, time.Now().AddDate(0, 0, -10))
	var paidJob uint
	testDB.QueryRow(`SELECT job_id FROM payments WHERE id = $1`, paid).Scan(&paidJob)

	var out struct {
		AfterDays int `json:"after_days"`
		Jobs      []struct {
			JobID            uint   `json:"job_id"`
			OrganizationName string `json:"organization_name"`
			PriceAgorot      int64  `json:"price_agorot"`
		} `json:"jobs"`
	}
	expectStatus(t, doJSON(t, http.MethodGet, "/payments/unpaid-jobs", p.token, nil, &out), http.StatusOK, "unpaid jobs")
	flagged := map[uint]bool{}
	for _, j := range out.Jobs {
		flagged[j.JobID] = true
	}
	if out.AfterDays != 7 || !flagged[old] || flagged[recent] || flagged[paidJob] || len(out.Jobs) != 1 {
		t.Errorf("flags = %+v (after %d days), want only job %d", out.Jobs, out.AfterDays, old)
	}
	if len(out.Jobs) == 1 && out.Jobs[0].PriceAgorot != 50000 {
		t.Errorf("price = %d, want 50000", out.Jobs[0].PriceAgorot)
	}

	expectStatus(t, doJSON(t, http.MethodGet, "/admin/unpaid-jobs", platformAdmin(t), nil, &out), http.StatusOK, "admin unpaid jobs")
	found := false
	for _, j := range out.Jobs {
		if j.JobID == old && j.OrganizationName == "Audit Co" {
			found = true
		}
	}
	if !found {
		t.Errorf("admin list is missing job %d", old)
	}
	expectStatus(t, doJSON(t, http.MethodGet, "/admin/unpaid-jobs", p.token, nil, nil), http.StatusForbidden, "org user on admin list")
}

func TestMe_ReportsPlatformAdmin(t *testing.T) {
	var me struct {
		IsPlatformAdmin bool `json:"is_platform_admin"`
	}
	expectStatus(t, doJSON(t, http.MethodGet, "/me", platformAdmin(t), nil, &me), http.StatusOK, "admin /me")
	if !me.IsPlatformAdmin {
		t.Error("admin /me: is_platform_admin = false")
	}
	p := registerProvider(t, "Plain Co", 32.08, 34.78)
	me.IsPlatformAdmin = true
	expectStatus(t, doJSON(t, http.MethodGet, "/me", p.token, nil, &me), http.StatusOK, "org user /me")
	if me.IsPlatformAdmin {
		t.Error("org user /me: is_platform_admin = true")
	}
}
