-- Migration: Safe retries and cancellations
-- Description: idempotency_key lets a form be sent again (lost reply, double click) without
--              creating a second request or job.
--              service_requests.provider_cancelled_at: the winner deleted the job it won. (A job
--              that is only cancelled is recognised by its own status.)
--              jobs.customer_released_at: the business cancelled this won job and the customer
--              reopened the request, so the job can't be brought back.
--              New service_request_bids.status values: withdrawn (won, then cancelled by the
--              business), expired (not chosen, and the request was reopened: may offer again),
--              closed (the customer cancelled the request).
-- Date: 2026-12-28

ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(100);
CREATE UNIQUE INDEX IF NOT EXISTS service_requests_idempotency ON service_requests (idempotency_key);
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS provider_cancelled_at TIMESTAMPTZ;

ALTER TABLE jobs ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(100);
CREATE UNIQUE INDEX IF NOT EXISTS jobs_idempotency ON jobs (organization_id, idempotency_key);
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS customer_released_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_service_requests_job_id ON service_requests (job_id);
