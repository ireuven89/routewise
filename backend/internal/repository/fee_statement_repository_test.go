package repository

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/ireuven89/routewise/internal/models"
	"github.com/lib/pq"
)

// The transactional parts of FeeStatementRepository (IssueStatement, UnbilledFee, ...) are
// covered against real Postgres in internal/integration/payments_test.go. These tests pin the
// query building and error mapping that the stub drivers can check cheaply.

func newFeeQueryRepo(t *testing.T, dsn string, results ...seqResult) (*FeeStatementRepository, *seqState) {
	t.Helper()
	db, state := newSeqTestDB(t, dsn, results...)
	t.Cleanup(func() { db.Close() })
	return NewFeeStatementRepository(db), state
}

func newFeeExecRepo(t *testing.T, dsn string, st *execStubState) *FeeStatementRepository {
	t.Helper()
	execStubOnce.Do(func() { sql.Register("execstubdb", execStubDriver{}) })
	execStubMu.Lock()
	execStubRegistry[dsn] = st
	execStubMu.Unlock()
	t.Cleanup(func() {
		execStubMu.Lock()
		delete(execStubRegistry, dsn)
		execStubMu.Unlock()
	})
	db, err := sql.Open("execstubdb", dsn)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	return NewFeeStatementRepository(db)
}

var feeStatementCols = []string{
	"id", "organization_id", "name", "period_start", "period_end", "currency",
	"collected_agorot", "fee_agorot", "status", "paid_at", "paid_reference", "marked_paid_by", "created_at",
}

func feeStatementRow(id int64, status string) []driver.Value {
	start := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	return []driver.Value{
		id, int64(10), "Acme Plumbing", start, start.AddDate(0, 1, 0), "ILS",
		int64(20000), int64(1000), status, nil, nil, nil, start,
	}
}

func assertArgs(t *testing.T, got, want []driver.Value) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("args = %v, want %v", got, want)
	}
	for i := range got {
		if ts, ok := want[i].(time.Time); ok {
			if g, ok := got[i].(time.Time); !ok || !g.Equal(ts) {
				t.Errorf("arg %d = %v, want %v", i, got[i], ts)
			}
		} else if got[i] != want[i] {
			t.Errorf("arg %d = %v (%T), want %v (%T)", i, got[i], got[i], want[i], want[i])
		}
	}
}

// -----------------------------------------------------------------------
// ListStatements
// -----------------------------------------------------------------------

func TestFeeStatementRepository_ListStatements_Filters(t *testing.T) {
	tests := []struct {
		name     string
		filters  FeeStatementFilters
		wantSQL  string
		wantArgs []driver.Value
	}{
		{
			name:    "no filters lists everything",
			wantSQL: "WHERE TRUE ORDER BY s.period_start DESC, o.name, s.id",
		},
		{
			name:     "all filters numbered in order",
			filters:  FeeStatementFilters{OrganizationID: 10, Status: models.FeeStatementOpen, PeriodStart: "2026-11-01"},
			wantSQL:  "WHERE TRUE AND s.organization_id = $1 AND s.status = $2 AND s.period_start = $3 ORDER BY",
			wantArgs: []driver.Value{int64(10), "open", "2026-11-01"},
		},
		{
			name:     "skipped filters keep placeholders contiguous",
			filters:  FeeStatementFilters{PeriodStart: "2026-11-01"},
			wantSQL:  "WHERE TRUE AND s.period_start = $1 ORDER BY",
			wantArgs: []driver.Value{"2026-11-01"},
		},
		{
			name:     "status without organization (admin view)",
			filters:  FeeStatementFilters{Status: models.FeeStatementPaid},
			wantSQL:  "WHERE TRUE AND s.status = $1 ORDER BY",
			wantArgs: []driver.Value{"paid"},
		},
	}
	for i, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo, state := newFeeQueryRepo(t, "fee-list-"+string(rune('a'+i)), rowsResult(feeStatementCols))
			list, err := repo.ListStatements(context.Background(), tt.filters)
			if err != nil {
				t.Fatal(err)
			}
			if list == nil || len(list) != 0 {
				t.Errorf("empty result should be a non-nil empty slice, got %#v", list)
			}
			q := normalizeSQL(state.calls[0].query)
			if !strings.Contains(q, tt.wantSQL) {
				t.Errorf("query = %q\nwant containing %q", q, tt.wantSQL)
			}
			assertArgs(t, state.calls[0].args, tt.wantArgs)
		})
	}
}

func TestFeeStatementRepository_ListStatements_ScansRows(t *testing.T) {
	repo, _ := newFeeQueryRepo(t, "fee-list-scan", rowsResult(feeStatementCols,
		feeStatementRow(1, "open"), feeStatementRow(2, "paid")))
	list, err := repo.ListStatements(context.Background(), FeeStatementFilters{})
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 {
		t.Fatalf("statements = %d, want 2", len(list))
	}
	s := list[0]
	if s.ID != 1 || s.OrganizationID != 10 || s.OrganizationName != "Acme Plumbing" || s.Month != "2026-11" ||
		s.FeeAgorot != 1000 || s.CollectedAgorot != 20000 || s.Status != models.FeeStatementOpen || s.PaidAt != nil {
		t.Errorf("statement = %+v", s)
	}
	if list[1].Status != models.FeeStatementPaid {
		t.Errorf("second status = %s", list[1].Status)
	}
}

func TestFeeStatementRepository_ListStatements_QueryError(t *testing.T) {
	dbErr := errors.New("db down")
	repo, _ := newFeeQueryRepo(t, "fee-list-err", errResult(dbErr))
	if _, err := repo.ListStatements(context.Background(), FeeStatementFilters{}); !errors.Is(err, dbErr) {
		t.Errorf("err = %v, want %v", err, dbErr)
	}
}

// -----------------------------------------------------------------------
// FindStatement
// -----------------------------------------------------------------------

var feeLineCols = []string{
	"id", "statement_id", "kind", "payment_id", "refund_id", "job_title", "customer_name", "method",
	"occurred_at", "amount_agorot", "fee_agorot",
}

func TestFeeStatementRepository_FindStatement(t *testing.T) {
	tests := []struct {
		name     string
		orgID    uint
		wantSQL  string
		wantArgs []driver.Value
	}{
		{name: "organization scoped", orgID: 10, wantSQL: "WHERE s.id = $1 AND s.organization_id = $2", wantArgs: []driver.Value{int64(4), int64(10)}},
		{name: "admin (org 0) is unscoped", orgID: 0, wantSQL: "WHERE s.id = $1", wantArgs: []driver.Value{int64(4)}},
	}
	for i, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo, state := newFeeQueryRepo(t, "fee-find-"+string(rune('a'+i)),
				rowsResult(feeStatementCols, feeStatementRow(4, "open")),
				rowsResult(feeLineCols,
					[]driver.Value{int64(1), int64(4), "charge", int64(7), nil, "Fix boiler", "Dana", "bit", nil, int64(10000), int64(500)},
					[]driver.Value{int64(2), int64(4), "credit", int64(7), int64(3), "Fix boiler", "Dana", nil, nil, int64(-2000), int64(-100)},
				))
			st, err := repo.FindStatement(context.Background(), 4, tt.orgID)
			if err != nil {
				t.Fatal(err)
			}
			q := normalizeSQL(state.calls[0].query)
			if !strings.Contains(q, tt.wantSQL) {
				t.Errorf("query = %q, want containing %q", q, tt.wantSQL)
			}
			if tt.orgID == 0 && strings.Contains(q, "s.organization_id = $2") {
				t.Errorf("admin lookup must not filter by organization: %q", q)
			}
			assertArgs(t, state.calls[0].args, tt.wantArgs)
			assertArgs(t, state.calls[1].args, []driver.Value{int64(4)})

			if len(st.Lines) != 2 {
				t.Fatalf("lines = %+v", st.Lines)
			}
			charge, credit := st.Lines[0], st.Lines[1]
			if charge.Kind != models.FeeLineCharge || charge.PaymentID == nil || *charge.PaymentID != 7 || charge.RefundID != nil ||
				charge.Method == nil || *charge.Method != "bit" || charge.FeeAgorot != 500 {
				t.Errorf("charge line = %+v", charge)
			}
			if credit.Kind != models.FeeLineCredit || credit.RefundID == nil || *credit.RefundID != 3 || credit.Method != nil || credit.FeeAgorot != -100 {
				t.Errorf("credit line = %+v", credit)
			}
		})
	}
}

func TestFeeStatementRepository_FindStatement_NotFound(t *testing.T) {
	repo, state := newFeeQueryRepo(t, "fee-find-none", rowsResult(feeStatementCols))
	if _, err := repo.FindStatement(context.Background(), 4, 10); !errors.Is(err, ErrFeeStatementNotFound) {
		t.Fatalf("err = %v, want ErrFeeStatementNotFound", err)
	}
	if state.callCount() != 1 {
		t.Errorf("lines must not be loaded for a missing statement (calls = %d)", state.callCount())
	}
}

func TestFeeStatementRepository_FindStatement_EmptyLinesIsNonNil(t *testing.T) {
	repo, _ := newFeeQueryRepo(t, "fee-find-nolines",
		rowsResult(feeStatementCols, feeStatementRow(4, "open")), rowsResult(feeLineCols))
	st, err := repo.FindStatement(context.Background(), 4, 0)
	if err != nil {
		t.Fatal(err)
	}
	if st.Lines == nil {
		t.Error("lines should be an empty slice, not nil")
	}
}

// -----------------------------------------------------------------------
// MarkStatementPaid
// -----------------------------------------------------------------------

func TestFeeStatementRepository_MarkStatementPaid(t *testing.T) {
	at := time.Date(2026, 12, 5, 9, 0, 0, 0, time.UTC)
	dbErr := errors.New("db down")
	ref := "TRX-1"
	tests := []struct {
		name             string
		reference        *string
		rows             int64
		execErr, rowsErr error
		wantErr          error
		wantRefArg       driver.Value
	}{
		{name: "open statement updated", reference: &ref, rows: 1, wantRefArg: "TRX-1"},
		{name: "nil reference is stored as NULL", reference: nil, rows: 1, wantRefArg: nil},
		{name: "already paid matches nothing", reference: &ref, rows: 0, wantErr: ErrFeeStatementStateChanged, wantRefArg: "TRX-1"},
		{name: "exec error", reference: &ref, execErr: dbErr, wantErr: dbErr, wantRefArg: "TRX-1"},
		{name: "rows affected error", reference: &ref, rowsErr: dbErr, wantErr: dbErr, wantRefArg: "TRX-1"},
	}
	for i, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			st := &execStubState{rowsAffected: tt.rows, execErr: tt.execErr, rowsErr: tt.rowsErr}
			repo := newFeeExecRepo(t, "fee-mark-"+string(rune('a'+i)), st)
			err := repo.MarkStatementPaid(context.Background(), 4, tt.reference, "admin@x.com", at)
			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("err = %v, want %v", err, tt.wantErr)
			}
			if len(st.calls) != 1 {
				t.Fatalf("exec calls = %d", len(st.calls))
			}
			q := normalizeSQL(st.calls[0].query)
			if !strings.Contains(q, "status = 'paid'") || !strings.Contains(q, "WHERE id = $4 AND status = 'open'") {
				t.Errorf("query = %q", q)
			}
			assertArgs(t, st.calls[0].args, []driver.Value{at, tt.wantRefArg, "admin@x.com", int64(4)})
		})
	}
}

// -----------------------------------------------------------------------
// UnpaidCompletedJobs
// -----------------------------------------------------------------------

var unpaidJobCols = []string{"id", "organization_id", "name", "title", "customer", "price", "completed_at", "status"}

func TestFeeStatementRepository_UnpaidCompletedJobs_Query(t *testing.T) {
	before := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	since := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	tests := []struct {
		name     string
		filters  UnpaidJobFilters
		wantSQL  []string
		noSQL    []string
		wantArgs []driver.Value
	}{
		{
			name:     "admin view, default limit",
			filters:  UnpaidJobFilters{CompletedBefore: before},
			wantSQL:  []string{"j.completed_at < $1", "ORDER BY j.completed_at, j.id LIMIT $2"},
			noSQL:    []string{"j.organization_id = $", "j.completed_at >= $"},
			wantArgs: []driver.Value{before, int64(500)},
		},
		{
			name:     "organization, since and limit numbered in order",
			filters:  UnpaidJobFilters{OrganizationID: 10, CompletedBefore: before, CompletedSince: &since, Limit: 20},
			wantSQL:  []string{"j.completed_at < $1", "AND j.organization_id = $2", "AND j.completed_at >= $3", "LIMIT $4"},
			wantArgs: []driver.Value{before, int64(10), since, int64(20)},
		},
		{
			name:     "since without organization keeps placeholders contiguous",
			filters:  UnpaidJobFilters{CompletedBefore: before, CompletedSince: &since, Limit: -1},
			wantSQL:  []string{"AND j.completed_at >= $2", "LIMIT $3"},
			noSQL:    []string{"j.organization_id = $"},
			wantArgs: []driver.Value{before, since, int64(500)},
		},
	}
	for i, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo, state := newFeeQueryRepo(t, "fee-unpaid-"+string(rune('a'+i)), rowsResult(unpaidJobCols))
			jobs, err := repo.UnpaidCompletedJobs(context.Background(), tt.filters)
			if err != nil {
				t.Fatal(err)
			}
			if jobs == nil || len(jobs) != 0 {
				t.Errorf("empty result should be a non-nil empty slice, got %#v", jobs)
			}
			q := normalizeSQL(state.calls[0].query)
			for _, frag := range append([]string{
				"j.status = 'completed' AND j.price > 0",
				"p.status IN ('paid', 'refunded')",
			}, tt.wantSQL...) {
				if !strings.Contains(q, frag) {
					t.Errorf("query missing %q:\n%s", frag, q)
				}
			}
			for _, frag := range tt.noSQL {
				if strings.Contains(q, frag) {
					t.Errorf("query should not contain %q:\n%s", frag, q)
				}
			}
			assertArgs(t, state.calls[0].args, tt.wantArgs)
			// completed_at is a local wall-clock TIMESTAMP, so the bounds go in as time.Local.
			if got := state.calls[0].args[0].(time.Time); got.Location() != time.Local {
				t.Errorf("CompletedBefore location = %v, want Local", got.Location())
			}
		})
	}
}

func TestFeeStatementRepository_UnpaidCompletedJobs_Scan(t *testing.T) {
	completed := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	repo, _ := newFeeQueryRepo(t, "fee-unpaid-scan", rowsResult(unpaidJobCols,
		[]driver.Value{int64(5), int64(10), "Acme", "Fix boiler", "Dana", 450.505, completed, nil},
		[]driver.Value{int64(6), int64(10), "Acme", "Leak", "", 0.29, completed, "pending"},
	))
	jobs, err := repo.UnpaidCompletedJobs(context.Background(), UnpaidJobFilters{CompletedBefore: time.Now()})
	if err != nil {
		t.Fatal(err)
	}
	if len(jobs) != 2 {
		t.Fatalf("jobs = %+v", jobs)
	}
	if j := jobs[0]; j.JobID != 5 || j.OrganizationName != "Acme" || j.CustomerName != "Dana" || j.PaymentStatus != nil || !j.CompletedAt.Equal(completed) {
		t.Errorf("job = %+v", j)
	}
	// Price is NUMERIC shekels; agorot are rounded, not truncated (0.29*100 = 28.999...).
	if jobs[0].PriceAgorot != 45051 || jobs[1].PriceAgorot != 29 {
		t.Errorf("prices = %d, %d; want 45051, 29", jobs[0].PriceAgorot, jobs[1].PriceAgorot)
	}
	if jobs[1].PaymentStatus == nil || *jobs[1].PaymentStatus != "pending" {
		t.Errorf("payment status = %v, want pending", jobs[1].PaymentStatus)
	}
}

func TestFeeStatementRepository_UnpaidCompletedJobs_QueryError(t *testing.T) {
	dbErr := errors.New("db down")
	repo, _ := newFeeQueryRepo(t, "fee-unpaid-err", errResult(dbErr))
	if _, err := repo.UnpaidCompletedJobs(context.Background(), UnpaidJobFilters{CompletedBefore: time.Now()}); !errors.Is(err, dbErr) {
		t.Errorf("err = %v, want %v", err, dbErr)
	}
}

// -----------------------------------------------------------------------
// JobRepository.Delete: a job with payments can't be deleted
// -----------------------------------------------------------------------

func TestJobRepository_Delete(t *testing.T) {
	dbErr := errors.New("db down")
	tests := []struct {
		name    string
		rows    int64
		execErr error
		wantErr error
	}{
		{name: "deleted", rows: 1},
		{name: "not found", rows: 0, wantErr: ErrJobNotFound},
		{name: "payments FK violation", execErr: &pq.Error{Code: "23503", Constraint: "payments_job_id_fkey"}, wantErr: ErrJobHasPayments},
		{name: "other FK violation passes through", execErr: &pq.Error{Code: "23503", Constraint: "job_files_job_id_fkey"}},
		{name: "other error code on the payments constraint passes through", execErr: &pq.Error{Code: "23505", Constraint: "payments_job_id_fkey"}},
		{name: "plain error passes through", execErr: dbErr, wantErr: dbErr},
	}
	for i, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			st := &execStubState{rowsAffected: tt.rows, execErr: tt.execErr}
			repo := newExecStubRepo(t, "job-delete-"+string(rune('a'+i)), st)
			err := repo.Delete(5, 10)
			switch {
			case tt.wantErr != nil:
				if !errors.Is(err, tt.wantErr) {
					t.Fatalf("err = %v, want %v", err, tt.wantErr)
				}
			case tt.execErr != nil:
				var pqErr *pq.Error
				if !errors.As(err, &pqErr) || errors.Is(err, ErrJobHasPayments) {
					t.Fatalf("err = %v, want the original pq error", err)
				}
			default:
				if err != nil {
					t.Fatalf("unexpected err: %v", err)
				}
			}
			q := normalizeSQL(st.calls[0].query)
			if !strings.HasSuffix(q, "DELETE FROM jobs WHERE id = $1 AND organization_id = $2") {
				t.Errorf("query = %q", q)
			}
			assertArgs(t, st.calls[0].args, []driver.Value{int64(5), int64(10)})
		})
	}
}
