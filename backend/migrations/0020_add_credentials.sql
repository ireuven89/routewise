-- Migration: Professional credentials (licences, diplomas, certificates, insurance)
-- Description: An organization uploads a technician's licence / diploma / certificate, or its
--              own insurance. RouteWise staff approve or reject each document. An approved,
--              unexpired document of an active technician earns the organization the badge
--              customers see. Rows are never edited: a renewed document is a new upload, so
--              an approval always refers to the exact file that was reviewed.
-- Date: 2026-12-28

CREATE TABLE IF NOT EXISTS credentials (
    id               SERIAL PRIMARY KEY,
    organization_id  INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    -- The technician it belongs to; NULL for the organization's own insurance.
    worker_id        INTEGER REFERENCES workers(id) ON DELETE CASCADE,
    kind             VARCHAR(20) NOT NULL CHECK (kind IN ('license', 'diploma', 'certificate', 'insurance')),
    trade            VARCHAR(50),
    number           VARCHAR(100) NOT NULL DEFAULT '',
    grade            VARCHAR(50) NOT NULL DEFAULT '',
    -- Last valid day (Israel date); NULL when the document has no expiry.
    expires_on       DATE,
    s3_key           TEXT NOT NULL,
    file_name        TEXT NOT NULL,
    mime_type        VARCHAR(100) NOT NULL,
    file_size        BIGINT NOT NULL,
    status           VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    reject_reason    TEXT NOT NULL DEFAULT '',
    reviewed_by      VARCHAR(255),
    reviewed_at      TIMESTAMPTZ,
    created_by       INTEGER,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK ((kind = 'insurance') = (worker_id IS NULL)),
    CHECK ((kind = 'insurance') = (trade IS NULL))
);

CREATE INDEX IF NOT EXISTS credentials_organization ON credentials (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS credentials_worker ON credentials (worker_id);
CREATE INDEX IF NOT EXISTS credentials_status ON credentials (status, created_at);
