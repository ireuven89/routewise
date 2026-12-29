package service

import (
	"context"
	"sort"
	"time"

	"github.com/ireuven89/routewise/internal/models"
)

type adminDashboardStore interface {
	Payments(ctx context.Context, from, to time.Time) ([]models.AdminPayment, error)
	CompletedJobs(ctx context.Context, from, to time.Time) ([]models.CompletedJobs, error)
	FeeBalances(ctx context.Context) ([]models.FeeBalance, error)
}

// AdminDashboardService builds RouteWise staff's monthly overview of every organization.
type AdminDashboardService struct {
	store adminDashboardStore
}

func NewAdminDashboardService(store adminDashboardStore) *AdminDashboardService {
	return &AdminDashboardService{store: store}
}

// Month is the overview of one Israel calendar month. Totals are added up from the payments it
// returns, so they always match the list.
func (s *AdminDashboardService) Month(ctx context.Context, year int, month time.Month) (*models.AdminDashboard, error) {
	period := MonthPeriod(year, month)
	payments, err := s.store.Payments(ctx, period.Start, period.End)
	if err != nil {
		return nil, err
	}
	jobs, err := s.store.CompletedJobs(ctx, period.Start, period.End)
	if err != nil {
		return nil, err
	}
	balances, err := s.store.FeeBalances(ctx)
	if err != nil {
		return nil, err
	}

	d := &models.AdminDashboard{
		Month: period.StartDate[:7], Payments: payments,
		JobsByService: []models.ServiceJobCount{}, Providers: []models.AdminProvider{},
	}
	byOrg := map[uint]*models.AdminProvider{}
	provider := func(id uint, name string) *models.AdminProvider {
		if byOrg[id] == nil {
			byOrg[id] = &models.AdminProvider{OrganizationID: id, OrganizationName: name}
		}
		return byOrg[id]
	}

	for _, p := range payments {
		org := provider(p.OrganizationID, p.OrganizationName)
		if p.FeeState == nil { // the customer hasn't paid
			continue
		}
		addPayment(&d.Totals, p)
		addPayment(&org.AdminTotals, p)
	}

	byService := map[string]int{}
	for _, j := range jobs {
		provider(j.OrganizationID, j.OrganizationName).JobsCompleted += j.Count
		d.Totals.JobsCompleted += j.Count
		byService[j.ServiceType] += j.Count
	}
	for service, count := range byService {
		d.JobsByService = append(d.JobsByService, models.ServiceJobCount{ServiceType: service, Count: count})
	}
	sort.Slice(d.JobsByService, func(i, k int) bool {
		a, b := d.JobsByService[i], d.JobsByService[k]
		if a.Count != b.Count {
			return a.Count > b.Count
		}
		return a.ServiceType < b.ServiceType
	})

	for _, b := range balances {
		provider(b.OrganizationID, b.OrganizationName).BalanceAgorot = b.Agorot
		// One provider's credit doesn't reduce what the others owe.
		if b.Agorot > 0 {
			d.Totals.BalanceAgorot += b.Agorot
		}
	}
	for _, org := range byOrg {
		d.Providers = append(d.Providers, *org)
	}
	sort.Slice(d.Providers, func(i, k int) bool {
		a, b := d.Providers[i], d.Providers[k]
		if a.BalanceAgorot != b.BalanceAgorot {
			return a.BalanceAgorot > b.BalanceAgorot
		}
		if a.CollectedAgorot != b.CollectedAgorot {
			return a.CollectedAgorot > b.CollectedAgorot
		}
		return a.OrganizationID < b.OrganizationID
	})
	return d, nil
}

func addPayment(t *models.AdminTotals, p models.AdminPayment) {
	t.PaymentCount++
	t.CollectedAgorot += p.AmountAgorot - p.RefundedAgorot
	t.RefundedAgorot += p.RefundedAgorot
	t.FeeAgorot += p.FeeAgorot
	if *p.FeeState == models.FeeReceived {
		t.FeeReceivedAgorot += p.FeeAgorot
	} else {
		t.FeeOwedAgorot += p.FeeAgorot
	}
}
