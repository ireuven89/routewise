//go:build integration

package integration

import (
	"net/http"
	"testing"
	"time"

	"github.com/ireuven89/routewise/internal/models"
)

func adminDashboard(t *testing.T, month string) models.AdminDashboard {
	t.Helper()
	var d models.AdminDashboard
	expectStatus(t, doJSON(t, http.MethodGet, "/admin/dashboard?month="+month, platformAdmin(t), nil, &d),
		http.StatusOK, "admin dashboard")
	return d
}

func providerRow(d models.AdminDashboard, orgID uint) models.AdminProvider {
	for _, p := range d.Providers {
		if p.OrganizationID == orgID {
			return p
		}
	}
	return models.AdminProvider{}
}

func TestAdminDashboard_MonthAcrossProviders(t *testing.T) {
	a := registerProvider(t, "Dashboard A", 32.08, 34.78)
	b := registerProvider(t, "Dashboard B", 32.08, 34.78)
	testDB.Exec(`UPDATE organizations SET industry = 'plumbing' WHERE id = $1`, a.orgID)
	testDB.Exec(`UPDATE organizations SET industry = 'electrical' WHERE id = $1`, b.orgID)

	// May 2024 (no other test uses it).
	pay := directPayment(t, a, 1000, israelTime(2024, 5, 10))
	status, _ := refund(t, a, pay, 10000, "dash-1")
	expectStatus(t, status, http.StatusOK, "refund")
	gw := directPayment(t, b, 450.50, israelTime(2024, 5, 20))
	testDB.Exec(`UPDATE payments SET collected_via = 'gateway' WHERE id = $1`, gw)
	// Israel's month edges: 00:30 on 1 May is in, 00:30 on 1 June is out.
	edge := directPayment(t, a, 100, time.Date(2024, 5, 1, 0, 30, 0, 0, models.BusinessZone))
	directPayment(t, a, 100, time.Date(2024, 6, 1, 0, 30, 0, 0, models.BusinessZone))
	// An electrician's job won from a gas request counts as gas.
	won := completedJob(t, b, 300, israelTime(2024, 5, 12))
	if _, err := testDB.Exec(`
		INSERT INTO service_requests (access_token, service_type, customer_name, customer_phone, latitude, longitude, status, job_id)
		VALUES ('3f0a7c52-5d0e-4a55-9d55-0d5a1b0c2024', 'gas', 'Dana', '+972500002024', 32.08, 34.78, 'awarded', $1)`, won); err != nil {
		t.Fatalf("link job to a request: %v", err)
	}

	d := adminDashboard(t, "2024-05")
	// Fees: 5% of 900 + 5% of 100 owed; 5% of 450.50 taken by the gateway.
	want := models.AdminTotals{PaymentCount: 3, CollectedAgorot: 90000 + 10000 + 45050, RefundedAgorot: 10000,
		FeeAgorot: 4500 + 500 + 2253, FeeReceivedAgorot: 2253, FeeOwedAgorot: 5000, JobsCompleted: 4}
	want.BalanceAgorot = d.Totals.BalanceAgorot // includes other tests' providers
	if d.Totals != want {
		t.Errorf("totals = %+v\nwant     %+v", d.Totals, want)
	}
	if len(d.Payments) != 3 || d.Payments[0].ID != gw || d.Payments[2].ID != edge {
		t.Errorf("payments = %+v, want newest first: %d, %d, %d", d.Payments, gw, pay, edge)
	}
	got := map[string]int{}
	for _, j := range d.JobsByService {
		got[j.ServiceType] = j.Count
	}
	if len(got) != 3 || got["plumbing"] != 2 || got["electrical"] != 1 || got["gas"] != 1 {
		t.Errorf("jobs by service = %v, want plumbing 2, electrical 1, gas 1", got)
	}
	// The balance covers every month: May's 50.00 plus June's 5.00.
	if row := providerRow(d, a.orgID); row.FeeOwedAgorot != 5000 || row.BalanceAgorot != 5500 {
		t.Errorf("A = %+v, want owed 5000 this month and 5500 overall", row)
	}

	// Billing doesn't change what is owed; paying the statement does.
	st := statementFor(issueStatements(t, "2024-05"), a.orgID)
	if st == nil {
		t.Fatal("no May statement")
	}
	if row := providerRow(adminDashboard(t, "2024-05"), a.orgID); row.BalanceAgorot != 5500 || row.FeeOwedAgorot != 5000 {
		t.Errorf("after issuing: %+v, want unchanged", row)
	}
	testDB.Exec(`UPDATE fee_statements SET status = 'paid' WHERE id = $1`, st.ID)
	if row := providerRow(adminDashboard(t, "2024-05"), a.orgID); row.BalanceAgorot != 500 || row.FeeReceivedAgorot != 5000 || row.FeeOwedAgorot != 0 {
		t.Errorf("after paying: %+v, want 500 left from June", row)
	}

	// It must agree with what the provider sees it owes.
	refund(t, a, pay, 20000, "dash-2")
	var fees struct {
		Unbilled int64 `json:"unbilled_fee_agorot"`
		Open     int64 `json:"open_fee_agorot"`
	}
	expectStatus(t, doJSON(t, http.MethodGet, "/payments/fees", a.token, nil, &fees), http.StatusOK, "org fees")
	if row := providerRow(adminDashboard(t, "2024-05"), a.orgID); row.BalanceAgorot != fees.Unbilled+fees.Open || row.BalanceAgorot != -500 {
		t.Errorf("balance %d, provider sees %d; want -500 for both", row.BalanceAgorot, fees.Unbilled+fees.Open)
	}
}

func TestAdminDashboard_StaffOnly(t *testing.T) {
	p := registerProvider(t, "Not Staff", 32.08, 34.78)
	expectStatus(t, doJSON(t, http.MethodGet, "/admin/dashboard", p.token, nil, nil), http.StatusForbidden, "provider")
	expectStatus(t, doJSON(t, http.MethodGet, "/admin/dashboard", "", nil, nil), http.StatusUnauthorized, "no login")
}
