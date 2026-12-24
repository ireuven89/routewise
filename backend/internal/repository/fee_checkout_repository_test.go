package repository

import (
	"context"
	"database/sql/driver"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/ireuven89/routewise/internal/models"
)

// ApplyCheckoutWebhook / markCheckoutPaid are transactional and covered against real Postgres
// in internal/integration/fee_checkout_test.go. These tests pin query arguments, defaults,
// scanning and error mapping of the single-statement methods.

var feeCheckoutCols = []string{
	"id", "statement_id", "organization_id", "provider", "external_id", "checkout_url", "amount_agorot",
	"currency", "status", "created_by", "created_at", "paid_at",
}

var checkoutCreatedAt = time.Date(2026, 12, 3, 10, 0, 0, 0, time.UTC)

func feeCheckoutRow(id int64, createdBy driver.Value) []driver.Value {
	return []driver.Value{
		id, int64(4), int64(10), "fakepay", "ext-1", "https://pay.example.com/c/1", int64(1500),
		"ILS", "pending", createdBy, checkoutCreatedAt, nil,
	}
}

// -----------------------------------------------------------------------
// CreateCheckout
// -----------------------------------------------------------------------

func TestFeeCheckoutRepository_CreateCheckout(t *testing.T) {
	by := uint(1)
	tests := []struct {
		name         string
		in           models.FeeCheckout
		wantCurrency string
		wantStatus   models.FeeCheckoutStatus
		wantByArg    driver.Value
	}{
		{
			name:         "defaults currency and status",
			in:           models.FeeCheckout{StatementID: 4, OrganizationID: 10, Provider: "fakepay", AmountAgorot: 1500, CreatedBy: &by},
			wantCurrency: "ILS", wantStatus: models.FeeCheckoutPending, wantByArg: int64(1),
		},
		{
			name: "keeps explicit currency and status, nil creator is NULL",
			in: models.FeeCheckout{StatementID: 4, OrganizationID: 10, Provider: "fakepay", AmountAgorot: 1500,
				Currency: "USD", Status: models.FeeCheckoutFailed},
			wantCurrency: "USD", wantStatus: models.FeeCheckoutFailed, wantByArg: nil,
		},
	}
	for i, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			db, state := newSeqTestDB(t, "fee-co-create-"+string(rune('a'+i)),
				rowsResult([]string{"id", "created_at"}, []driver.Value{int64(9), checkoutCreatedAt}))
			repo := NewFeeStatementRepository(db)
			c := tt.in
			if err := repo.CreateCheckout(context.Background(), &c); err != nil {
				t.Fatal(err)
			}
			if c.ID != 9 || !c.CreatedAt.Equal(checkoutCreatedAt) {
				t.Errorf("returned id/created_at not scanned: %+v", c)
			}
			if c.Currency != tt.wantCurrency || c.Status != tt.wantStatus {
				t.Errorf("currency/status = %s/%s, want %s/%s", c.Currency, c.Status, tt.wantCurrency, tt.wantStatus)
			}
			q := normalizeSQL(state.calls[0].query)
			if !strings.Contains(q, "INSERT INTO fee_checkouts") || !strings.Contains(q, "RETURNING id, created_at") {
				t.Errorf("query = %q", q)
			}
			assertArgs(t, state.calls[0].args, []driver.Value{
				int64(4), int64(10), "fakepay", int64(1500), tt.wantCurrency, string(tt.wantStatus), tt.wantByArg,
			})
		})
	}
}

func TestFeeCheckoutRepository_CreateCheckout_Error(t *testing.T) {
	dbErr := errors.New("db down")
	db, _ := newSeqTestDB(t, "fee-co-create-err", errResult(dbErr))
	c := &models.FeeCheckout{StatementID: 4, OrganizationID: 10, Provider: "fakepay"}
	if err := NewFeeStatementRepository(db).CreateCheckout(context.Background(), c); !errors.Is(err, dbErr) {
		t.Errorf("err = %v, want %v", err, dbErr)
	}
}

// -----------------------------------------------------------------------
// SetCheckoutRef
// -----------------------------------------------------------------------

func TestFeeCheckoutRepository_SetCheckoutRef(t *testing.T) {
	dbErr := errors.New("db down")
	for i, tt := range []struct {
		name    string
		execErr error
	}{
		{name: "stores external id and url"},
		{name: "exec error returned", execErr: dbErr},
	} {
		t.Run(tt.name, func(t *testing.T) {
			st := &execStubState{rowsAffected: 1, execErr: tt.execErr}
			repo := newFeeExecRepo(t, "fee-co-ref-"+string(rune('a'+i)), st)
			err := repo.SetCheckoutRef(context.Background(), 9, "ext-1", "https://pay.example.com/c/1")
			if !errors.Is(err, tt.execErr) {
				t.Fatalf("err = %v, want %v", err, tt.execErr)
			}
			q := normalizeSQL(st.calls[0].query)
			if q != "UPDATE fee_checkouts SET external_id = $1, checkout_url = $2 WHERE id = $3" {
				t.Errorf("query = %q", q)
			}
			assertArgs(t, st.calls[0].args, []driver.Value{"ext-1", "https://pay.example.com/c/1", int64(9)})
		})
	}
}

// -----------------------------------------------------------------------
// FindReusableCheckout
// -----------------------------------------------------------------------

func TestFeeCheckoutRepository_FindReusableCheckout_Found(t *testing.T) {
	since := checkoutCreatedAt.Add(-30 * time.Minute)
	db, state := newSeqTestDB(t, "fee-co-reuse", rowsResult(feeCheckoutCols, feeCheckoutRow(9, int64(1))))
	c, err := NewFeeStatementRepository(db).FindReusableCheckout(context.Background(), 4, "fakepay", 1500, since)
	if err != nil {
		t.Fatal(err)
	}
	if c == nil || c.ID != 9 || c.StatementID != 4 || c.OrganizationID != 10 || c.Provider != "fakepay" ||
		c.AmountAgorot != 1500 || c.Currency != "ILS" || c.Status != models.FeeCheckoutPending || c.PaidAt != nil {
		t.Fatalf("checkout = %+v", c)
	}
	if c.ExternalID == nil || *c.ExternalID != "ext-1" || c.CheckoutURL == nil || *c.CheckoutURL != "https://pay.example.com/c/1" {
		t.Errorf("refs = %v / %v", c.ExternalID, c.CheckoutURL)
	}
	if c.CreatedBy == nil || *c.CreatedBy != 1 {
		t.Errorf("created_by = %v, want 1", c.CreatedBy)
	}
	q := normalizeSQL(state.calls[0].query)
	for _, want := range []string{
		"WHERE statement_id = $1 AND provider = $2 AND amount_agorot = $3 AND created_at >= $4",
		"status = 'pending' AND checkout_url IS NOT NULL",
		"ORDER BY created_at DESC, id DESC LIMIT 1",
	} {
		if !strings.Contains(q, want) {
			t.Errorf("query = %q\nwant containing %q", q, want)
		}
	}
	assertArgs(t, state.calls[0].args, []driver.Value{int64(4), "fakepay", int64(1500), since})
}

func TestFeeCheckoutRepository_FindReusableCheckout_NoneIsNil(t *testing.T) {
	db, _ := newSeqTestDB(t, "fee-co-reuse-none", rowsResult(feeCheckoutCols))
	c, err := NewFeeStatementRepository(db).FindReusableCheckout(context.Background(), 4, "fakepay", 1500, checkoutCreatedAt)
	if err != nil || c != nil {
		t.Errorf("got %+v, %v; want nil, nil", c, err)
	}
}

func TestFeeCheckoutRepository_FindReusableCheckout_Error(t *testing.T) {
	dbErr := errors.New("db down")
	db, _ := newSeqTestDB(t, "fee-co-reuse-err", errResult(dbErr))
	if _, err := NewFeeStatementRepository(db).FindReusableCheckout(context.Background(), 4, "fakepay", 1500, checkoutCreatedAt); !errors.Is(err, dbErr) {
		t.Errorf("err = %v, want %v", err, dbErr)
	}
}

// -----------------------------------------------------------------------
// FindCheckoutByExternalID
// -----------------------------------------------------------------------

func TestFeeCheckoutRepository_FindCheckoutByExternalID(t *testing.T) {
	db, state := newSeqTestDB(t, "fee-co-ext", rowsResult(feeCheckoutCols, feeCheckoutRow(9, nil)))
	c, err := NewFeeStatementRepository(db).FindCheckoutByExternalID(context.Background(), "fakepay", "ext-1")
	if err != nil {
		t.Fatal(err)
	}
	if c.ID != 9 || c.CreatedBy != nil {
		t.Errorf("checkout = %+v (NULL created_by should stay nil)", c)
	}
	q := normalizeSQL(state.calls[0].query)
	if !strings.Contains(q, "FROM fee_checkouts WHERE provider = $1 AND external_id = $2") {
		t.Errorf("query = %q", q)
	}
	assertArgs(t, state.calls[0].args, []driver.Value{"fakepay", "ext-1"})
}

func TestFeeCheckoutRepository_FindCheckoutByExternalID_Errors(t *testing.T) {
	dbErr := errors.New("db down")
	for i, tt := range []struct {
		name    string
		result  seqResult
		wantErr error
	}{
		{"no row is ErrFeeCheckoutNotFound", rowsResult(feeCheckoutCols), ErrFeeCheckoutNotFound},
		{"db error passed through", errResult(dbErr), dbErr},
	} {
		t.Run(tt.name, func(t *testing.T) {
			db, _ := newSeqTestDB(t, "fee-co-ext-err-"+string(rune('a'+i)), tt.result)
			c, err := NewFeeStatementRepository(db).FindCheckoutByExternalID(context.Background(), "fakepay", "nope")
			if !errors.Is(err, tt.wantErr) || c != nil {
				t.Errorf("got %+v, %v; want nil, %v", c, err, tt.wantErr)
			}
		})
	}
}
