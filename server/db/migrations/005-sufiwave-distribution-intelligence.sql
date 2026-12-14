-- SWLIE distribution events; downloads are written only by a verified server delivery flow.
CREATE TABLE IF NOT EXISTS sufiwave_distribution_events (
  id uuid PRIMARY KEY,
  release_id text NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('share_copy','share_native','shared_link_visit','download_delivered')),
  country_code text CHECK (country_code ~ '^[A-Z]{2}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS swlie_distribution_type_idx ON sufiwave_distribution_events(event_type, created_at);
CREATE INDEX IF NOT EXISTS swlie_distribution_release_idx ON sufiwave_distribution_events(release_id, event_type);
