-- Migration: Marketplace payments
-- Description: Customers pay the service provider (the organization) for a job, and
--              RouteWise keeps a platform fee (5% by default). Amounts are stored in
--              agorot (integer minor units) so fee math never rounds through floats.
--
--              Every payment records how the money moved:
--                'gateway' - paid through the payment provider (e.g. PayMe); the provider
--                            splits the fee to RouteWise automatically.
--                'direct'  - the organization collected it itself (cash, Bit to its own
--                            phone, bank transfer); RouteWise's fee is owed and billed.
--
--              Timestamps are TIMESTAMPTZ so SQL NOW() and Go times agree on the instant.
--
--              Numbered 0017: 0015 is reserved for the Bit payment branch (PR #21) and the
--              migration runner sorts numerically, so the gap is fine.
-- Date: 2026-12-21

-- Platform fee per organization, in basis points (500 = 5.00%). Snapshotted onto every
-- payment so changing the rate later never rewrites past payments.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS platform_fee_bps INTEGER NOT NULL DEFAULT 500
    CHECK (platform_fee_bps BETWEEN 0 AND 10000);

CREATE TABLE IF NOT EXISTS payments (
    id                   SERIAL PRIMARY KEY,
    organization_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    job_id               INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    created_by           INTEGER,

    amount_agorot        BIGINT NOT NULL CHECK (amount_agorot > 0),
    currency             CHAR(3) NOT NULL DEFAULT 'ILS',
    platform_fee_bps     INTEGER NOT NULL CHECK (platform_fee_bps BETWEEN 0 AND 10000),
    refunded_agorot      BIGINT NOT NULL DEFAULT 0
        CHECK (refunded_agorot >= 0 AND refunded_agorot <= amount_agorot),

    status               VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'paid', 'failed', 'cancelled', 'refunded')),
    -- How the customer paid, once known (bit, card, cash, bank_transfer, other).
    method               VARCHAR(20),
    collected_via        VARCHAR(10) CHECK (collected_via IN ('gateway', 'direct')),

    -- Payment provider that issued the request ('manual' until a real gateway is wired in).
    provider             VARCHAR(30) NOT NULL DEFAULT 'manual',
    external_id          VARCHAR(255),
    payment_url          TEXT,

    paid_at              TIMESTAMPTZ,
    cancelled_at         TIMESTAMPTZ,
    refunded_at          TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- At most one live (pending or paid) payment per job, so a job is never charged twice.
CREATE UNIQUE INDEX IF NOT EXISTS payments_one_open_per_job
    ON payments (job_id) WHERE status IN ('pending', 'paid');
CREATE UNIQUE INDEX IF NOT EXISTS payments_provider_external_id
    ON payments (provider, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS payments_org_created ON payments (organization_id, created_at DESC);

-- Every webhook the payment provider sends, kept for audit. The unique key makes webhook
-- handling idempotent: a redelivered event is recorded once and applied once.
CREATE TABLE IF NOT EXISTS payment_events (
    id                 SERIAL PRIMARY KEY,
    payment_id         INTEGER REFERENCES payments(id) ON DELETE SET NULL,
    provider           VARCHAR(30) NOT NULL,
    external_event_id  VARCHAR(255) NOT NULL,
    event_type         VARCHAR(30) NOT NULL,
    payload            JSONB,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (provider, external_event_id)
);
