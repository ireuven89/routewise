package service

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/ireuven89/routewise/internal/models"
)

type fakeAdminDashboardStore struct {
	payments                      []models.AdminPayment
	jobs                          []models.CompletedJobs
	balances                      []models.FeeBalance
	paymentsErr, jobsErr, balsErr error
	from, to                      time.Time
}

func (s *fakeAdminDashboardStore) Payments(_ context.Context, from, to time.Time) ([]models.AdminPayment, error) {
	s.from, s.to = from, to
	return s.payments, s.paymentsErr
}
func (s *fakeAdminDashboardStore) CompletedJobs(context.Context, time.Time, time.Time) ([]models.CompletedJobs, error) {
	return s.jobs, s.jobsErr
}
func (s *fakeAdminDashboardStore) FeeBalances(context.Context) ([]models.FeeBalance, error) {
	return s.balances, s.balsErr
}

func TestAdminDashboard_Month(t *testing.T) {
	received, owed := models.FeeReceived, models.FeeOwed
	store := &fakeAdminDashboardStore{
		payments: []models.AdminPayment{
			{OrganizationID: 1, OrganizationName: "A", AmountAgorot: 10000, FeeAgorot: 500, FeeState: &received},
			{OrganizationID: 1, OrganizationName: "A", AmountAgorot: 20000, RefundedAgorot: 5000, FeeAgorot: 750, FeeState: &owed},
			{OrganizationID: 2, OrganizationName: "B", AmountAgorot: 99900}, // requested, not paid
		},
		jobs: []models.CompletedJobs{
			{OrganizationID: 1, OrganizationName: "A", ServiceType: "hvac", Count: 2},
			{OrganizationID: 3, OrganizationName: "C", ServiceType: "plumbing", Count: 3},
			{OrganizationID: 3, OrganizationName: "C", ServiceType: "hvac", Count: 1},
			{OrganizationID: 3, OrganizationName: "C", ServiceType: "electrical", Count: 1},
		},
		balances: []models.FeeBalance{
			{OrganizationID: 1, OrganizationName: "A", Agorot: 750},
			{OrganizationID: 4, OrganizationName: "D", Agorot: 9000}, // from earlier months
			{OrganizationID: 5, OrganizationName: "E", Agorot: -100},
		},
	}
	d, err := NewAdminDashboardService(store).Month(context.Background(), 2026, time.December)
	if err != nil {
		t.Fatal(err)
	}
	want := models.AdminTotals{PaymentCount: 2, CollectedAgorot: 25000, RefundedAgorot: 5000, FeeAgorot: 1250,
		FeeReceivedAgorot: 500, FeeOwedAgorot: 750, JobsCompleted: 7, BalanceAgorot: 9750}
	if d.Month != "2026-12" || d.Totals != want {
		t.Errorf("month %s totals %+v, want %+v", d.Month, d.Totals, want)
	}
	wantJobs := []models.ServiceJobCount{{ServiceType: "hvac", Count: 3}, {ServiceType: "plumbing", Count: 3}, {ServiceType: "electrical", Count: 1}}
	if !reflect.DeepEqual(d.JobsByService, wantJobs) {
		t.Errorf("jobs = %+v, want %+v", d.JobsByService, wantJobs)
	}
	var order []string
	for _, p := range d.Providers {
		order = append(order, p.OrganizationName)
	}
	// Biggest debt first; B and C owe nothing; E has credit.
	if !reflect.DeepEqual(order, []string{"D", "A", "B", "C", "E"}) {
		t.Errorf("provider order = %v", order)
	}
	if !store.from.Equal(time.Date(2026, 12, 1, 0, 0, 0, 0, models.BusinessZone)) ||
		!store.to.Equal(time.Date(2027, 1, 1, 0, 0, 0, 0, models.BusinessZone)) {
		t.Errorf("range = %v – %v, want December in Israel", store.from, store.to)
	}
}

func TestAdminDashboard_StoreErrors(t *testing.T) {
	boom := errors.New("boom")
	for name, store := range map[string]*fakeAdminDashboardStore{
		"payments": {paymentsErr: boom}, "jobs": {jobsErr: boom}, "balances": {balsErr: boom},
	} {
		if _, err := NewAdminDashboardService(store).Month(context.Background(), 2026, 1); !errors.Is(err, boom) {
			t.Errorf("%s: err = %v, want boom", name, err)
		}
	}
}
