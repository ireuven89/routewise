-- Migration: Online payment of RouteWise fee statements ("Pay now")
-- Description: An organization can pay an open fee statement online (card or Bit) through
--              RouteWise's own merchant account at a payment provider. Each attempt opens a
--              checkout at the provider; the provider's webhook marks it paid, which marks
--              the statement paid.
--                * fee_checkouts        - one row per checkout opened at the provider.
--                * fee_checkout_events  - every webhook for a checkout, kept for audit. The
--                                         unique key makes webhook handling idempotent.
-- Date: 2026-12-24

CREATE TABLE IF NOT EXISTS fee_checkouts (
    id               SERIAL PRIMARY KEY,
    statement_id     INTEGER NOT NULL REFERENCES fee_statements(id) ON DELETE CASCADE,
    organization_id  INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    provider         VARCHAR(30) NOT NULL,
    -- The provider's id for the checkout and the page the organization pays on. Both are
    -- empty until the provider answers.
    external_id      VARCHAR(255),
    checkout_url     TEXT,
    amount_agorot    BIGINT NOT NULL CHECK (amount_agorot > 0),
    currency         CHAR(3) NOT NULL DEFAULT 'ILS',
    status           VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
    created_by       INTEGER,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    paid_at          TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS fee_checkouts_external
    ON fee_checkouts (provider, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS fee_checkouts_statement ON fee_checkouts (statement_id, created_at DESC);

CREATE TABLE IF NOT EXISTS fee_checkout_events (
    id                 SERIAL PRIMARY KEY,
    checkout_id        INTEGER REFERENCES fee_checkouts(id) ON DELETE SET NULL,
    provider           VARCHAR(30) NOT NULL,
    external_event_id  VARCHAR(255) NOT NULL,
    event_type         VARCHAR(30) NOT NULL,
    payload            JSONB,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (provider, external_event_id)
);
