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

// newPaymentExecRepo opens a PaymentRepository on the execStubDriver
// (job_repository_assignment_test.go), for the Exec-based methods.
func newPaymentExecRepo(t *testing.T, dsn string, st *execStubState) *PaymentRepository {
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
	return NewPaymentRepository(db)
}

// newPaymentQueryRepo opens a PaymentRepository on the seqDriver, for the Query-based methods.
func newPaymentQueryRepo(t *testing.T, dsn string, results ...seqResult) (*PaymentRepository, *seqState) {
	t.Helper()
	db, state := newSeqTestDB(t, dsn, results...)
	t.Cleanup(func() { db.Close() })
	return NewPaymentRepository(db), state
}

var paymentSelectCols = []string{
	"id", "organization_id", "job_id", "created_by", "amount_agorot", "currency",
	"platform_fee_bps", "refunded_agorot", "status", "method", "collected_via",
	"provider", "external_id", "payment_url", "paid_at", "cancelled_at", "refunded_at",
	"created_at", "updated_at", "title", "name",
}

func paymentRow(id int64, status string, amount, refunded int64, createdBy driver.Value) []driver.Value {
	now := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	return []driver.Value{
		id, int64(10), int64(5), createdBy, amount, "ILS",
		int64(500), refunded, status, "cash", "direct",
		"manual", nil, nil, now, nil, nil,
		now, now, "Fix boiler", "Dana",
	}
}

// -----------------------------------------------------------------------
// Create
// -----------------------------------------------------------------------

func TestPaymentRepository_Create(t *testing.T) {
	created := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	otherUnique := &pq.Error{Code: "23505", Constraint: "some_other_index"}
	tests := []struct {
		name    string
		result  seqResult
		wantErr error
	}{
		{
			name:   "inserted",
			result: rowsResult([]string{"id", "created_at", "updated_at"}, []driver.Value{int64(42), created, created}),
		},
		{
			name:    "second open payment for the job",
			result:  errResult(&pq.Error{Code: "23505", Constraint: "payments_one_open_per_job"}),
			wantErr: ErrOpenPaymentExists,
		},
		{
			name:    "other unique violation passes through",
			result:  errResult(otherUnique),
			wantErr: otherUnique,
		},
		{
			name:    "same constraint but not a unique violation passes through",
			result:  errResult(&pq.Error{Code: "23503", Constraint: "payments_one_open_per_job"}),
			wantErr: nil, // checked below: must not be ErrOpenPaymentExists
		},
	}
	for i, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo, state := newPaymentQueryRepo(t, "pay-create-"+string(rune('a'+i)), tt.result)
			createdBy := uint(3)
			p := &models.Payment{
				OrganizationID: 10, JobID: 5, CreatedBy: &createdBy, AmountAgorot: 1000, Currency: "ILS",
				PlatformFeeBps: 500, Status: models.PaymentPending, Provider: "manual",
			}
			err := repo.Create(context.Background(), p)

			if i == 3 {
				if err == nil || errors.Is(err, ErrOpenPaymentExists) {
					t.Fatalf("err = %v, want the raw pq error", err)
				}
				return
			}
			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("err = %v, want %v", err, tt.wantErr)
			}
			if tt.wantErr != nil {
				return
			}
			if p.ID != 42 || !p.CreatedAt.Equal(created) {
				t.Errorf("returned id/created_at not set: %+v", p)
			}
			call := state.calls[0]
			if !strings.Contains(call.query, "INSERT INTO payments") || len(call.args) != 10 {
				t.Fatalf("query=%q args=%v", call.query, call.args)
			}
			if call.args[0] != int64(10) || call.args[1] != int64(5) || call.args[3] != int64(1000) || call.args[6] != "pending" || call.args[7] != "manual" {
				t.Errorf("args = %v", call.args)
			}
		})
	}
}

// -----------------------------------------------------------------------
// Guarded updates
// -----------------------------------------------------------------------

func TestPaymentRepository_GuardedUpdates(t *testing.T) {
	at := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	method := "bit"
	dbErr := errors.New("db down")
	ops := []struct {
		name     string
		run      func(r *PaymentRepository) error
		wantSQL  []string
		wantArgs []driver.Value
	}{
		{
			name: "MarkPaid",
			run: func(r *PaymentRepository) error {
				return r.MarkPaid(context.Background(), 7, &method, models.CollectedViaGateway, at)
			},
			wantSQL:  []string{"status = 'paid'", "WHERE id = $4 AND status = 'pending'"},
			wantArgs: []driver.Value{"bit", "gateway", at, int64(7)},
		},
		{
			name:     "MarkFailed",
			run:      func(r *PaymentRepository) error { return r.MarkFailed(context.Background(), 7, at) },
			wantSQL:  []string{"status = 'failed'", "WHERE id = $2 AND status = 'pending'"},
			wantArgs: []driver.Value{at, int64(7)},
		},
		{
			name:     "Cancel",
			run:      func(r *PaymentRepository) error { return r.Cancel(context.Background(), 7, 10, at) },
			wantSQL:  []string{"status = 'cancelled'", "WHERE id = $2 AND organization_id = $3 AND status = 'pending'"},
			wantArgs: []driver.Value{at, int64(7), int64(10)},
		},
		{
			name:     "AddRefund",
			run:      func(r *PaymentRepository) error { return r.AddRefund(context.Background(), 7, 300, at) },
			wantSQL:  []string{"refunded_agorot = refunded_agorot + $1", "status = 'paid' AND refunded_agorot + $1 <= amount_agorot", "THEN 'refunded'"},
			wantArgs: []driver.Value{int64(300), at, int64(7)},
		},
	}
	outcomes := []struct {
		name             string
		rows             int64
		execErr, rowsErr error
		wantErr          error
	}{
		{name: "one row updated", rows: 1},
		{name: "no row matched", rows: 0, wantErr: ErrPaymentStateChanged},
		{name: "exec error", execErr: dbErr, wantErr: dbErr},
		{name: "rows affected error", rowsErr: dbErr, wantErr: dbErr},
	}
	for _, op := range ops {
		for _, oc := range outcomes {
			t.Run(op.name+"/"+oc.name, func(t *testing.T) {
				st := &execStubState{rowsAffected: oc.rows, execErr: oc.execErr, rowsErr: oc.rowsErr}
				repo := newPaymentExecRepo(t, "pay-guard-"+op.name+"-"+oc.name, st)
				err := op.run(repo)
				if !errors.Is(err, oc.wantErr) {
					t.Fatalf("err = %v, want %v", err, oc.wantErr)
				}
				if len(st.calls) != 1 {
					t.Fatalf("exec calls = %d", len(st.calls))
				}
				q := normalizeSQL(st.calls[0].query)
				for _, frag := range op.wantSQL {
					if !strings.Contains(q, frag) {
						t.Errorf("query %q missing %q", q, frag)
					}
				}
				args := st.calls[0].args
				if len(args) != len(op.wantArgs) {
					t.Fatalf("args = %v, want %v", args, op.wantArgs)
				}
				for i := range args {
					if ts, ok := op.wantArgs[i].(time.Time); ok {
						if got, ok := args[i].(time.Time); !ok || !got.Equal(ts) {
							t.Errorf("arg %d = %v, want %v", i, args[i], ts)
						}
					} else if args[i] != op.wantArgs[i] {
						t.Errorf("arg %d = %v (%T), want %v (%T)", i, args[i], args[i], op.wantArgs[i], op.wantArgs[i])
					}
				}
			})
		}
	}
}

func TestPaymentRepository_MarkPaid_NilMethodKeepsExisting(t *testing.T) {
	st := &execStubState{rowsAffected: 1}
	repo := newPaymentExecRepo(t, "pay-markpaid-nil", st)
	if err := repo.MarkPaid(context.Background(), 7, nil, models.CollectedViaDirect, time.Now()); err != nil {
		t.Fatal(err)
	}
	if st.calls[0].args[0] != nil {
		t.Errorf("method arg = %v, want NULL", st.calls[0].args[0])
	}
	if !strings.Contains(st.calls[0].query, "COALESCE($1, method)") {
		t.Errorf("nil method must not overwrite the stored one: %q", st.calls[0].query)
	}
}

func TestPaymentRepository_SetGatewayRef(t *testing.T) {
	st := &execStubState{rowsAffected: 1}
	repo := newPaymentExecRepo(t, "pay-setref", st)
	ext, url := "ext-1", "https://pay.example/1"
	if err := repo.SetGatewayRef(context.Background(), 7, &ext, &url); err != nil {
		t.Fatal(err)
	}
	args := st.calls[0].args
	if args[0] != "ext-1" || args[1] != "https://pay.example/1" || args[2] != int64(7) {
		t.Errorf("args = %v", args)
	}
}

// -----------------------------------------------------------------------
// RecordEvent
// -----------------------------------------------------------------------

func TestPaymentRepository_RecordEvent(t *testing.T) {
	pid := uint(7)
	tests := []struct {
		name      string
		rows      int64
		execErr   error
		paymentID *uint
		payload   []byte
		wantFresh bool
		wantErr   bool
	}{
		{name: "fresh event", rows: 1, paymentID: &pid, payload: []byte(`{"a":1}`), wantFresh: true},
		{name: "duplicate (ON CONFLICT DO NOTHING)", rows: 0, paymentID: &pid, payload: []byte(`{}`), wantFresh: false},
		{name: "unknown payment, empty payload", rows: 1, wantFresh: true},
		{name: "exec error", execErr: errors.New("db down"), wantErr: true},
	}
	for i, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			st := &execStubState{rowsAffected: tt.rows, execErr: tt.execErr}
			repo := newPaymentExecRepo(t, "pay-event-"+string(rune('a'+i)), st)
			fresh, err := repo.RecordEvent(context.Background(), tt.paymentID, "payme", "evt-1", "paid", tt.payload)
			if (err != nil) != tt.wantErr {
				t.Fatalf("err = %v, wantErr %v", err, tt.wantErr)
			}
			if fresh != tt.wantFresh {
				t.Errorf("fresh = %v, want %v", fresh, tt.wantFresh)
			}
			if tt.wantErr {
				return
			}
			q := normalizeSQL(st.calls[0].query)
			if !strings.Contains(q, "ON CONFLICT (provider, external_event_id) DO NOTHING") {
				t.Errorf("query = %q", q)
			}
			args := st.calls[0].args
			if tt.paymentID == nil && args[0] != nil {
				t.Errorf("payment_id arg = %v, want NULL", args[0])
			}
			if tt.paymentID != nil && args[0] != int64(7) {
				t.Errorf("payment_id arg = %v, want 7", args[0])
			}
			if len(tt.payload) == 0 && args[4] != nil {
				t.Errorf("empty payload should be NULL, got %v", args[4])
			}
			if args[1] != "payme" || args[2] != "evt-1" || args[3] != "paid" {
				t.Errorf("args = %v", args)
			}
		})
	}
}

// -----------------------------------------------------------------------
// List / FindByID / FindByExternalID / FeeBpsForOrganization
// -----------------------------------------------------------------------

func TestPaymentRepository_List_Filters(t *testing.T) {
	from := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	to := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	tests := []struct {
		name     string
		filters  PaymentFilters
		wantSQL  string
		wantArgs []driver.Value
	}{
		{
			name:     "org only",
			wantSQL:  "WHERE p.organization_id = $1 ORDER BY p.created_at DESC, p.id DESC",
			wantArgs: []driver.Value{int64(10)},
		},
		{
			name:     "all filters numbered in order",
			filters:  PaymentFilters{JobID: 5, Status: models.PaymentPaid, From: &from, To: &to},
			wantSQL:  "WHERE p.organization_id = $1 AND p.job_id = $2 AND p.status = $3 AND p.created_at >= $4 AND p.created_at < $5 ORDER BY",
			wantArgs: []driver.Value{int64(10), int64(5), "paid", from, to},
		},
		{
			name:     "skipped filters keep placeholders contiguous",
			filters:  PaymentFilters{Status: models.PaymentPending, To: &to},
			wantSQL:  "WHERE p.organization_id = $1 AND p.status = $2 AND p.created_at < $3 ORDER BY",
			wantArgs: []driver.Value{int64(10), "pending", to},
		},
	}
	for i, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo, state := newPaymentQueryRepo(t, "pay-list-"+string(rune('a'+i)), rowsResult(paymentSelectCols))
			list, err := repo.List(context.Background(), 10, tt.filters)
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
			args := state.calls[0].args
			if len(args) != len(tt.wantArgs) {
				t.Fatalf("args = %v, want %v", args, tt.wantArgs)
			}
			for j := range args {
				if ts, ok := tt.wantArgs[j].(time.Time); ok {
					if got, ok := args[j].(time.Time); !ok || !got.Equal(ts) {
						t.Errorf("arg %d = %v, want %v", j, args[j], ts)
					}
				} else if args[j] != tt.wantArgs[j] {
					t.Errorf("arg %d = %v (%T), want %v", j, args[j], args[j], tt.wantArgs[j])
				}
			}
		})
	}
}

func TestPaymentRepository_List_ScansRowsWithSplit(t *testing.T) {
	repo, _ := newPaymentQueryRepo(t, "pay-list-rows", rowsResult(paymentSelectCols,
		paymentRow(1, "paid", 10000, 4000, int64(3)),
		paymentRow(2, "cancelled", 5000, 0, nil),
	))
	list, err := repo.List(context.Background(), 10, PaymentFilters{})
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 {
		t.Fatalf("len = %d", len(list))
	}
	p := list[0]
	if p.ID != 1 || p.Status != models.PaymentPaid || p.CreatedBy == nil || *p.CreatedBy != 3 ||
		p.JobTitle != "Fix boiler" || p.CustomerName != "Dana" || *p.Method != "cash" || p.ExternalID != nil {
		t.Errorf("scanned = %+v", p)
	}
	if p.PlatformFeeAgorot != 300 || p.ProviderNetAgorot != 5700 {
		t.Errorf("split = %d/%d, want 300/5700", p.PlatformFeeAgorot, p.ProviderNetAgorot)
	}
	if list[1].CreatedBy != nil || list[1].PlatformFeeAgorot != 0 {
		t.Errorf("second = %+v", list[1])
	}
}

func TestPaymentRepository_List_QueryError(t *testing.T) {
	repo, _ := newPaymentQueryRepo(t, "pay-list-err", errResult(errors.New("db down")))
	if _, err := repo.List(context.Background(), 10, PaymentFilters{}); err == nil {
		t.Error("expected error")
	}
}

func TestPaymentRepository_FindByID(t *testing.T) {
	repo, state := newPaymentQueryRepo(t, "pay-find",
		rowsResult(paymentSelectCols, paymentRow(1, "pending", 1000, 0, nil)),
		rowsResult(paymentSelectCols),
	)
	p, err := repo.FindByID(context.Background(), 1, 10)
	if err != nil || p.ID != 1 || p.PlatformFeeAgorot != 50 {
		t.Fatalf("got %+v, %v", p, err)
	}
	if q := normalizeSQL(state.calls[0].query); !strings.Contains(q, "WHERE p.id = $1 AND p.organization_id = $2") {
		t.Errorf("query not scoped to organization: %q", q)
	}
	if args := state.calls[0].args; args[0] != int64(1) || args[1] != int64(10) {
		t.Errorf("args = %v", args)
	}
	if _, err := repo.FindByID(context.Background(), 2, 10); !errors.Is(err, ErrPaymentNotFound) {
		t.Errorf("missing err = %v, want ErrPaymentNotFound", err)
	}
}

func TestPaymentRepository_FindByExternalID(t *testing.T) {
	repo, state := newPaymentQueryRepo(t, "pay-find-ext",
		rowsResult(paymentSelectCols, paymentRow(1, "pending", 1000, 0, nil)),
		rowsResult(paymentSelectCols),
	)
	p, err := repo.FindByExternalID(context.Background(), "payme", "ext-1")
	if err != nil || p.ID != 1 {
		t.Fatalf("got %+v, %v", p, err)
	}
	if args := state.calls[0].args; args[0] != "payme" || args[1] != "ext-1" {
		t.Errorf("args = %v", args)
	}
	if _, err := repo.FindByExternalID(context.Background(), "payme", "nope"); !errors.Is(err, ErrPaymentNotFound) {
		t.Errorf("missing err = %v, want ErrPaymentNotFound", err)
	}
}

func TestPaymentRepository_FeeBpsForOrganization(t *testing.T) {
	repo, _ := newPaymentQueryRepo(t, "pay-fee",
		rowsResult([]string{"platform_fee_bps"}, []driver.Value{int64(350)}),
		rowsResult([]string{"platform_fee_bps"}),
	)
	bps, err := repo.FeeBpsForOrganization(context.Background(), 10)
	if err != nil || bps != 350 {
		t.Fatalf("got %d, %v", bps, err)
	}
	if _, err := repo.FeeBpsForOrganization(context.Background(), 99); err == nil || !strings.Contains(err.Error(), "organization 99 not found") {
		t.Errorf("missing org err = %v", err)
	}
}
