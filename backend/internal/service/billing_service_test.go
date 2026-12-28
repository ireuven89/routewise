package service

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/ireuven89/routewise/internal/models"
	"github.com/ireuven89/routewise/internal/repository"
)

// -----------------------------------------------------------------------
// fakeFeeStatementStore: an in-memory feeStatementStore that records its calls.
// -----------------------------------------------------------------------

type fakeFeeStatementStore struct {
	orgs       []uint
	orgsErr    error
	issued     map[uint]*models.FeeStatement // org -> statement (nil: nothing to bill)
	issueErr   map[uint]error
	unbilled   int64
	unbilledFn error
	statements []*models.FeeStatement
	listErr    error
	byID       map[uint]*models.FeeStatement
	findErr    error
	findErrAt  int // fail the Nth FindStatement call (1-based); 0: findErr applies to all
	markErr    error
	unpaid     []models.UnpaidCompletedJob
	unpaidErr  error

	orgsEnd       []time.Time
	issueCalls    []issueCall
	unbilledCalls []unbilledCall
	listFilters   []repository.FeeStatementFilters
	findCalls     []findCall
	markCalls     []markStatementCall
	unpaidFilters []repository.UnpaidJobFilters

	co checkoutFake // "Pay now" checkouts, see fee_checkout_test.go
}

type issueCall struct {
	orgID  uint
	period repository.FeePeriod
}

type unbilledCall struct {
	orgID uint
	until time.Time
}

type findCall struct{ id, orgID uint }

type markStatementCall struct {
	id        uint
	reference *string
	by        string
	at        time.Time
}

func (s *fakeFeeStatementStore) OrganizationsWithUnbilledFees(_ context.Context, end time.Time) ([]uint, error) {
	s.orgsEnd = append(s.orgsEnd, end)
	return s.orgs, s.orgsErr
}

func (s *fakeFeeStatementStore) IssueStatement(_ context.Context, orgID uint, period repository.FeePeriod) (*models.FeeStatement, error) {
	s.issueCalls = append(s.issueCalls, issueCall{orgID, period})
	if err := s.issueErr[orgID]; err != nil {
		return nil, err
	}
	return s.issued[orgID], nil
}

func (s *fakeFeeStatementStore) UnbilledFee(_ context.Context, orgID uint, until time.Time) (int64, error) {
	s.unbilledCalls = append(s.unbilledCalls, unbilledCall{orgID, until})
	return s.unbilled, s.unbilledFn
}

func (s *fakeFeeStatementStore) ListStatements(_ context.Context, f repository.FeeStatementFilters) ([]*models.FeeStatement, error) {
	s.listFilters = append(s.listFilters, f)
	return s.statements, s.listErr
}

func (s *fakeFeeStatementStore) FindStatement(_ context.Context, id, orgID uint) (*models.FeeStatement, error) {
	s.findCalls = append(s.findCalls, findCall{id, orgID})
	if s.findErr != nil && (s.findErrAt == 0 || s.findErrAt == len(s.findCalls)) {
		return nil, s.findErr
	}
	st, ok := s.byID[id]
	if !ok || (orgID != 0 && st.OrganizationID != orgID) {
		return nil, repository.ErrFeeStatementNotFound
	}
	cp := *st
	return &cp, nil
}

func (s *fakeFeeStatementStore) MarkStatementPaid(_ context.Context, id uint, reference *string, by string, at time.Time) error {
	s.markCalls = append(s.markCalls, markStatementCall{id, reference, by, at})
	if s.markErr != nil {
		return s.markErr
	}
	st := s.byID[id]
	if st.Status != models.FeeStatementOpen {
		return repository.ErrFeeStatementStateChanged
	}
	st.Status, st.PaidReference, st.MarkedPaidBy, st.PaidAt = models.FeeStatementPaid, reference, &by, &at
	return nil
}

func (s *fakeFeeStatementStore) UnpaidCompletedJobs(_ context.Context, f repository.UnpaidJobFilters) ([]models.UnpaidCompletedJob, error) {
	s.unpaidFilters = append(s.unpaidFilters, f)
	return s.unpaid, s.unpaidErr
}

var billingNow = time.Date(2026, 12, 24, 12, 0, 0, 0, time.UTC)

func newTestBillingSvc(store *fakeFeeStatementStore, cfg BillingConfig) *BillingSvc {
	s := NewBillingService(store, cfg)
	s.now = func() time.Time { return billingNow }
	return s
}

// -----------------------------------------------------------------------
// MonthPeriod
// -----------------------------------------------------------------------

func TestMonthPeriod(t *testing.T) {
	tests := []struct {
		name               string
		year               int
		month              time.Month
		wantStartUTC       time.Time
		wantEndUTC         time.Time
		wantStart, wantEnd string
	}{
		{
			name: "winter month (UTC+2 both ends)", year: 2026, month: time.November,
			wantStartUTC: time.Date(2026, 10, 31, 22, 0, 0, 0, time.UTC),
			wantEndUTC:   time.Date(2026, 11, 30, 22, 0, 0, 0, time.UTC),
			wantStart:    "2026-11-01", wantEnd: "2026-12-01",
		},
		{
			name: "summer month (UTC+3 both ends)", year: 2026, month: time.July,
			wantStartUTC: time.Date(2026, 6, 30, 21, 0, 0, 0, time.UTC),
			wantEndUTC:   time.Date(2026, 7, 31, 21, 0, 0, 0, time.UTC),
			wantStart:    "2026-07-01", wantEnd: "2026-08-01",
		},
		{
			name: "DST starts during March", year: 2026, month: time.March,
			wantStartUTC: time.Date(2026, 2, 28, 22, 0, 0, 0, time.UTC),
			wantEndUTC:   time.Date(2026, 3, 31, 21, 0, 0, 0, time.UTC),
			wantStart:    "2026-03-01", wantEnd: "2026-04-01",
		},
		{
			name: "DST ends during October", year: 2026, month: time.October,
			wantStartUTC: time.Date(2026, 9, 30, 21, 0, 0, 0, time.UTC),
			wantEndUTC:   time.Date(2026, 10, 31, 22, 0, 0, 0, time.UTC),
			wantStart:    "2026-10-01", wantEnd: "2026-11-01",
		},
		{
			name: "December rolls into the next year", year: 2026, month: time.December,
			wantStartUTC: time.Date(2026, 11, 30, 22, 0, 0, 0, time.UTC),
			wantEndUTC:   time.Date(2026, 12, 31, 22, 0, 0, 0, time.UTC),
			wantStart:    "2026-12-01", wantEnd: "2027-01-01",
		},
		{
			name: "leap February", year: 2028, month: time.February,
			wantStartUTC: time.Date(2028, 1, 31, 22, 0, 0, 0, time.UTC),
			wantEndUTC:   time.Date(2028, 2, 29, 22, 0, 0, 0, time.UTC),
			wantStart:    "2028-02-01", wantEnd: "2028-03-01",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			p := MonthPeriod(tt.year, tt.month)
			if !p.Start.Equal(tt.wantStartUTC) || !p.End.Equal(tt.wantEndUTC) {
				t.Errorf("period = [%v, %v), want [%v, %v)", p.Start.UTC(), p.End.UTC(), tt.wantStartUTC, tt.wantEndUTC)
			}
			if p.StartDate != tt.wantStart || p.EndDate != tt.wantEnd {
				t.Errorf("dates = %s..%s, want %s..%s", p.StartDate, p.EndDate, tt.wantStart, tt.wantEnd)
			}
		})
	}
}

// -----------------------------------------------------------------------
// NewBillingService
// -----------------------------------------------------------------------

func TestNewBillingService_UnpaidAfterDaysDefault(t *testing.T) {
	tests := []struct {
		days, want int
	}{
		{0, DefaultUnpaidAfterDays},
		{-3, DefaultUnpaidAfterDays},
		{1, 1},
		{30, 30},
	}
	for _, tt := range tests {
		s := NewBillingService(&fakeFeeStatementStore{}, BillingConfig{UnpaidAfterDays: tt.days})
		if s.cfg.UnpaidAfterDays != tt.want {
			t.Errorf("UnpaidAfterDays(%d) = %d, want %d", tt.days, s.cfg.UnpaidAfterDays, tt.want)
		}
	}
}

// -----------------------------------------------------------------------
// IssueStatements
// -----------------------------------------------------------------------

func TestBillingSvc_IssueStatements(t *testing.T) {
	dbErr := errors.New("db down")
	novEnd := MonthPeriod(2026, time.November).End
	tests := []struct {
		name       string
		now        time.Time
		month      time.Month
		setup      func(s *fakeFeeStatementStore)
		wantErr    error
		wantErrSub string
		wantIDs    []uint
		wantIssue  []uint // orgs IssueStatement was called for
		wantNilOut bool
	}{
		{
			name: "month not over yet", now: novEnd.Add(-time.Second), month: time.November,
			wantErr: ErrPeriodNotOver, wantNilOut: true,
		},
		{
			name: "current month is not over", now: billingNow, month: time.December,
			wantErr: ErrPeriodNotOver, wantNilOut: true,
		},
		{
			name: "exactly at the period end is allowed", now: novEnd, month: time.November,
			setup: func(s *fakeFeeStatementStore) {
				s.orgs = []uint{1}
				s.issued = map[uint]*models.FeeStatement{1: {ID: 11}}
			},
			wantIDs: []uint{11}, wantIssue: []uint{1},
		},
		{
			name: "no organizations to bill", now: billingNow, month: time.November,
			wantIDs: []uint{},
		},
		{
			name: "issues for every organization and skips nil statements", now: billingNow, month: time.November,
			setup: func(s *fakeFeeStatementStore) {
				s.orgs = []uint{1, 2, 3}
				s.issued = map[uint]*models.FeeStatement{1: {ID: 11}, 3: {ID: 33}} // 2 already billed
			},
			wantIDs: []uint{11, 33}, wantIssue: []uint{1, 2, 3},
		},
		{
			name: "listing organizations fails", now: billingNow, month: time.November,
			setup:   func(s *fakeFeeStatementStore) { s.orgsErr = dbErr },
			wantErr: dbErr, wantNilOut: true,
		},
		{
			name: "store error stops and returns what was issued so far", now: billingNow, month: time.November,
			setup: func(s *fakeFeeStatementStore) {
				s.orgs = []uint{1, 2, 3}
				s.issued = map[uint]*models.FeeStatement{1: {ID: 11}, 3: {ID: 33}}
				s.issueErr = map[uint]error{2: dbErr}
			},
			wantErr: dbErr, wantErrSub: "issuing 2026-11-01 statement for organization 2",
			wantIDs: []uint{11}, wantIssue: []uint{1, 2},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			store := &fakeFeeStatementStore{}
			if tt.setup != nil {
				tt.setup(store)
			}
			svc := newTestBillingSvc(store, BillingConfig{})
			svc.now = func() time.Time { return tt.now }

			got, err := svc.IssueStatements(context.Background(), 2026, tt.month)
			if tt.wantErr != nil {
				if !errors.Is(err, tt.wantErr) {
					t.Fatalf("err = %v, want %v", err, tt.wantErr)
				}
				if tt.wantErrSub != "" && !strings.Contains(err.Error(), tt.wantErrSub) {
					t.Errorf("err = %q, want containing %q", err, tt.wantErrSub)
				}
			} else if err != nil {
				t.Fatalf("unexpected err: %v", err)
			}
			if tt.wantNilOut {
				if got != nil {
					t.Errorf("statements = %v, want nil", got)
				}
				if errors.Is(tt.wantErr, ErrPeriodNotOver) && len(store.orgsEnd) != 0 {
					t.Error("store must not be touched before the month ends")
				}
				return
			}
			if got == nil {
				t.Fatal("statements must be a non-nil slice")
			}
			var ids []uint
			for _, st := range got {
				ids = append(ids, st.ID)
			}
			if len(ids) != len(tt.wantIDs) {
				t.Fatalf("issued ids = %v, want %v", ids, tt.wantIDs)
			}
			for i := range ids {
				if ids[i] != tt.wantIDs[i] {
					t.Errorf("issued ids = %v, want %v", ids, tt.wantIDs)
				}
			}
			if len(store.issueCalls) != len(tt.wantIssue) {
				t.Fatalf("IssueStatement calls = %+v, want orgs %v", store.issueCalls, tt.wantIssue)
			}
			want := MonthPeriod(2026, tt.month)
			for i, c := range store.issueCalls {
				if c.orgID != tt.wantIssue[i] {
					t.Errorf("call %d org = %d, want %d", i, c.orgID, tt.wantIssue[i])
				}
				if !c.period.Start.Equal(want.Start) || !c.period.End.Equal(want.End) || c.period.StartDate != want.StartDate || c.period.EndDate != want.EndDate {
					t.Errorf("call %d period = %+v, want %+v", i, c.period, want)
				}
			}
			if len(store.orgsEnd) != 1 || !store.orgsEnd[0].Equal(want.End) {
				t.Errorf("OrganizationsWithUnbilledFees end = %v, want %v", store.orgsEnd, want.End)
			}
		})
	}
}

// -----------------------------------------------------------------------
// ListStatements / GetStatement
// -----------------------------------------------------------------------

func TestBillingSvc_ListAndGetStatement(t *testing.T) {
	store := &fakeFeeStatementStore{
		statements: []*models.FeeStatement{{ID: 1}},
		byID:       map[uint]*models.FeeStatement{1: {ID: 1, OrganizationID: 10}},
	}
	svc := newTestBillingSvc(store, BillingConfig{})

	f := repository.FeeStatementFilters{OrganizationID: 10, Status: models.FeeStatementOpen, PeriodStart: "2026-11-01"}
	list, err := svc.ListStatements(context.Background(), f)
	if err != nil || len(list) != 1 {
		t.Fatalf("list = %v, %v", list, err)
	}
	if store.listFilters[0] != f {
		t.Errorf("filters = %+v, want %+v", store.listFilters[0], f)
	}

	tests := []struct {
		name    string
		orgID   uint
		wantErr error
	}{
		{name: "own organization", orgID: 10},
		{name: "admin (org 0) sees any", orgID: 0},
		{name: "other organization is not found", orgID: 99, wantErr: ErrFeeStatementNotFound},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			st, err := svc.GetStatement(context.Background(), 1, tt.orgID)
			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("err = %v, want %v", err, tt.wantErr)
			}
			if tt.wantErr == nil && st.ID != 1 {
				t.Errorf("statement = %+v", st)
			}
			last := store.findCalls[len(store.findCalls)-1]
			if last.id != 1 || last.orgID != tt.orgID {
				t.Errorf("FindStatement(%d, %d), want (1, %d)", last.id, last.orgID, tt.orgID)
			}
		})
	}
}

// -----------------------------------------------------------------------
// MarkStatementPaid
// -----------------------------------------------------------------------

func TestBillingSvc_MarkStatementPaid(t *testing.T) {
	dbErr := errors.New("db down")
	tests := []struct {
		name      string
		status    models.FeeStatementStatus
		id        uint
		reference string
		setup     func(s *fakeFeeStatementStore)
		wantErr   error
		wantMark  bool
		wantRef   *string
	}{
		{name: "open statement with reference", status: models.FeeStatementOpen, id: 1, reference: "TRX-77", wantMark: true, wantRef: payStr("TRX-77")},
		{name: "empty reference is stored as nil", status: models.FeeStatementOpen, id: 1, reference: "", wantMark: true},
		{name: "unknown statement", status: models.FeeStatementOpen, id: 2, wantErr: ErrFeeStatementNotFound},
		{name: "already paid", status: models.FeeStatementPaid, id: 1, reference: "x", wantErr: ErrFeeStatementAlreadyPaid, wantMark: true, wantRef: payStr("x")},
		{
			name: "store error passes through", status: models.FeeStatementOpen, id: 1,
			setup:   func(s *fakeFeeStatementStore) { s.markErr = dbErr },
			wantErr: dbErr, wantMark: true,
		},
		{
			name: "lookup error passes through", status: models.FeeStatementOpen, id: 1,
			setup:   func(s *fakeFeeStatementStore) { s.findErr = dbErr },
			wantErr: dbErr,
		},
		{
			name: "reload error passes through", status: models.FeeStatementOpen, id: 1,
			setup:   func(s *fakeFeeStatementStore) { s.findErr, s.findErrAt = dbErr, 2 },
			wantErr: dbErr, wantMark: true,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			store := &fakeFeeStatementStore{byID: map[uint]*models.FeeStatement{
				1: {ID: 1, OrganizationID: 10, Status: tt.status},
			}}
			if tt.setup != nil {
				tt.setup(store)
			}
			svc := newTestBillingSvc(store, BillingConfig{})

			got, err := svc.MarkStatementPaid(context.Background(), tt.id, tt.reference, "admin@x.com")
			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("err = %v, want %v", err, tt.wantErr)
			}
			if (len(store.markCalls) == 1) != tt.wantMark {
				t.Fatalf("MarkStatementPaid calls = %d, want called=%v", len(store.markCalls), tt.wantMark)
			}
			for _, c := range store.findCalls {
				if c.orgID != 0 {
					t.Errorf("admin lookups must not be scoped to an organization, got org %d", c.orgID)
				}
			}
			if tt.wantMark {
				c := store.markCalls[0]
				if c.id != tt.id || c.by != "admin@x.com" || !c.at.Equal(billingNow) {
					t.Errorf("mark call = %+v", c)
				}
				if (c.reference == nil) != (tt.wantRef == nil) || (c.reference != nil && *c.reference != *tt.wantRef) {
					t.Errorf("reference = %v, want %v", c.reference, tt.wantRef)
				}
			}
			if tt.wantErr != nil {
				if got != nil {
					t.Errorf("statement = %+v, want nil on error", got)
				}
				return
			}
			if got.Status != models.FeeStatementPaid || got.MarkedPaidBy == nil || *got.MarkedPaidBy != "admin@x.com" {
				t.Errorf("returned statement = %+v, want the reloaded paid statement", got)
			}
		})
	}
}

// -----------------------------------------------------------------------
// OrganizationFees
// -----------------------------------------------------------------------

func TestBillingSvc_OrganizationFees(t *testing.T) {
	store := &fakeFeeStatementStore{
		unbilled: 1234,
		statements: []*models.FeeStatement{
			{ID: 1, Status: models.FeeStatementOpen, FeeAgorot: 500},
			{ID: 2, Status: models.FeeStatementPaid, FeeAgorot: 9999},
			{ID: 3, Status: models.FeeStatementOpen, FeeAgorot: 250},
			{ID: 4, Status: models.FeeStatementOpen, FeeAgorot: -50}, // net credit month
		},
	}
	svc := newTestBillingSvc(store, BillingConfig{PaymentInstructions: "Bank Leumi 12-345-678"})

	got, err := svc.OrganizationFees(context.Background(), 10)
	if err != nil {
		t.Fatal(err)
	}
	if got.Currency != "ILS" || got.OpenFeeAgorot != 700 || got.UnbilledFeeAgorot != 1234 ||
		got.PaymentInstructions != "Bank Leumi 12-345-678" || len(got.Statements) != 4 {
		t.Errorf("fees = %+v", got)
	}
	if store.listFilters[0] != (repository.FeeStatementFilters{OrganizationID: 10}) {
		t.Errorf("list filters = %+v, want only the organization", store.listFilters[0])
	}
	if c := store.unbilledCalls[0]; c.orgID != 10 || !c.until.Equal(billingNow) {
		t.Errorf("UnbilledFee call = %+v", c)
	}
}

func TestBillingSvc_OrganizationFees_EmptyAndErrors(t *testing.T) {
	dbErr := errors.New("db down")

	svc := newTestBillingSvc(&fakeFeeStatementStore{statements: []*models.FeeStatement{}}, BillingConfig{})
	got, err := svc.OrganizationFees(context.Background(), 10)
	if err != nil || got.OpenFeeAgorot != 0 || got.UnbilledFeeAgorot != 0 || got.PaymentInstructions != "" {
		t.Errorf("empty fees = %+v, %v", got, err)
	}

	for name, store := range map[string]*fakeFeeStatementStore{
		"list error":     {listErr: dbErr},
		"unbilled error": {unbilledFn: dbErr},
	} {
		t.Run(name, func(t *testing.T) {
			svc := newTestBillingSvc(store, BillingConfig{})
			if got, err := svc.OrganizationFees(context.Background(), 10); !errors.Is(err, dbErr) || got != nil {
				t.Errorf("got %+v, %v; want nil, %v", got, err, dbErr)
			}
		})
	}
}

// -----------------------------------------------------------------------
// UnpaidJobs
// -----------------------------------------------------------------------

func TestBillingSvc_UnpaidJobs(t *testing.T) {
	since := time.Date(2026, 12, 1, 0, 0, 0, 0, models.BusinessZone)
	tests := []struct {
		name       string
		cfg        BillingConfig
		orgID      uint
		wantDays   int
		wantBefore time.Time
	}{
		{
			name: "default threshold for an organization", cfg: BillingConfig{}, orgID: 10,
			wantDays: 7, wantBefore: billingNow.AddDate(0, 0, -7),
		},
		{
			name: "configured threshold and since, admin view", cfg: BillingConfig{UnpaidAfterDays: 3, UnpaidSince: &since}, orgID: 0,
			wantDays: 3, wantBefore: billingNow.AddDate(0, 0, -3),
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			store := &fakeFeeStatementStore{unpaid: []models.UnpaidCompletedJob{{JobID: 5}}}
			svc := newTestBillingSvc(store, tt.cfg)

			got, err := svc.UnpaidJobs(context.Background(), tt.orgID)
			if err != nil {
				t.Fatal(err)
			}
			if got.AfterDays != tt.wantDays || len(got.Jobs) != 1 || got.Jobs[0].JobID != 5 {
				t.Errorf("result = %+v", got)
			}
			f := store.unpaidFilters[0]
			if f.OrganizationID != tt.orgID || !f.CompletedBefore.Equal(tt.wantBefore) || f.CompletedSince != tt.cfg.UnpaidSince {
				t.Errorf("filters = %+v", f)
			}
		})
	}
}

func TestBillingSvc_UnpaidJobs_Error(t *testing.T) {
	dbErr := errors.New("db down")
	svc := newTestBillingSvc(&fakeFeeStatementStore{unpaidErr: dbErr}, BillingConfig{})
	if got, err := svc.UnpaidJobs(context.Background(), 10); !errors.Is(err, dbErr) || got != nil {
		t.Errorf("got %+v, %v; want nil, %v", got, err, dbErr)
	}
}
