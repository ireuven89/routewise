-- Migration: Platform fee statements, refund records, payment audit safeguards
-- Description: Under the direct-collection model the organization collects the customer's
--              money itself (Bit to its own phone, cash, transfer) and owes RouteWise its
--              platform fee. This adds:
--                * payment_refunds      - one row per refund, with an idempotency key so a
--                                         retried refund request is applied once.
--                * fee_statements       - a monthly statement per organization of the fee owed,
--                                         marked paid by RouteWise staff when it arrives.
--                * fee_statement_lines  - the statement's snapshot: each billed payment
--                                         (charge) and each refund of an already-billed payment
--                                         (credit). Snapshots, so later edits or deleted jobs
--                                         never change an issued statement.
--              Payments now outlive their job: deleting a job that has payments is refused, so
--              a recorded payment (and the fee it owes) can't be erased by deleting the job.
-- Date: 2026-12-24

CREATE TABLE IF NOT EXISTS fee_statements (
    id                SERIAL PRIMARY KEY,
    organization_id   INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    -- Israel calendar month: [period_start, period_end)
    period_start      DATE NOT NULL,
    period_end        DATE NOT NULL,
    currency          CHAR(3) NOT NULL DEFAULT 'ILS',
    -- What the organization collected itself on the billed payments (net of refunds).
    collected_agorot  BIGINT NOT NULL,
    -- Fee owed: charges minus credits. Statements are only issued when this is positive.
    fee_agorot        BIGINT NOT NULL CHECK (fee_agorot > 0),
    status            VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid')),
    paid_at           TIMESTAMPTZ,
    paid_reference    VARCHAR(255),
    marked_paid_by    VARCHAR(255),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (organization_id, period_start)
);

CREATE INDEX IF NOT EXISTS fee_statements_status ON fee_statements (status, period_start DESC);

CREATE TABLE IF NOT EXISTS payment_refunds (
    id                 SERIAL PRIMARY KEY,
    payment_id         INTEGER NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
    amount_agorot      BIGINT NOT NULL CHECK (amount_agorot > 0),
    -- How much this refund lowered RouteWise's fee on the payment.
    fee_credit_agorot  BIGINT NOT NULL DEFAULT 0 CHECK (fee_credit_agorot >= 0),
    idempotency_key    VARCHAR(100),
    created_by         INTEGER,
    -- Set once a statement accounted for this refund.
    fee_statement_id   INTEGER REFERENCES fee_statements(id) ON DELETE SET NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS payment_refunds_idempotency
    ON payment_refunds (payment_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Set once a statement billed this payment's fee.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS fee_statement_id INTEGER
    REFERENCES fee_statements(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS payments_unbilled_direct
    ON payments (organization_id, paid_at)
    WHERE collected_via = 'direct' AND fee_statement_id IS NULL;

CREATE TABLE IF NOT EXISTS fee_statement_lines (
    id              SERIAL PRIMARY KEY,
    statement_id    INTEGER NOT NULL REFERENCES fee_statements(id) ON DELETE CASCADE,
    kind            VARCHAR(10) NOT NULL CHECK (kind IN ('charge', 'credit')),
    payment_id      INTEGER REFERENCES payments(id) ON DELETE SET NULL,
    refund_id       INTEGER REFERENCES payment_refunds(id) ON DELETE SET NULL,
    job_title       TEXT NOT NULL DEFAULT '',
    customer_name   TEXT NOT NULL DEFAULT '',
    method          VARCHAR(20),
    occurred_at     TIMESTAMPTZ,
    -- charge: the net amount collected; credit: the refunded amount.
    amount_agorot   BIGINT NOT NULL,
    -- charge: positive fee; credit: negative.
    fee_agorot      BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS fee_statement_lines_statement ON fee_statement_lines (statement_id);

-- Payments are financial records: a job with payments can't be deleted (cancel it instead).
-- NO ACTION, not RESTRICT, so deleting a whole organization (which cascades to both jobs and
-- payments in one statement) still works.
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_job_id_fkey;
ALTER TABLE payments ADD CONSTRAINT payments_job_id_fkey
    FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE NO ACTION;
