-- Migration: Lead results (won / not chosen) and customer language
-- Description: result_seen_at records when the winning organization acknowledged a won lead;
--              until then RouteWise shows an alert. language is the language the customer used,
--              for the texts sent to them.
-- Date: 2026-12-28

ALTER TABLE service_request_bids ADD COLUMN IF NOT EXISTS result_seen_at TIMESTAMPTZ;

-- Leads decided before this feature are old news: don't raise alerts for them.
UPDATE service_request_bids SET result_seen_at = NOW() WHERE status <> 'submitted';

ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS language VARCHAR(2) NOT NULL DEFAULT 'he'
    CHECK (language IN ('he', 'en'));
