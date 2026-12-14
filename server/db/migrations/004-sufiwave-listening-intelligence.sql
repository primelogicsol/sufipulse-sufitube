-- SWLIE: independent first-party audio sessions. No imported metrics or audio storage.
CREATE TABLE IF NOT EXISTS sufiwave_listening_sessions (
  id uuid PRIMARY KEY,
  release_id text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  duration_seconds integer NOT NULL CHECK (duration_seconds > 0),
  listened_seconds double precision NOT NULL DEFAULT 0 CHECK (listened_seconds >= 0),
  completed boolean NOT NULL DEFAULT false,
  country_code text CHECK (country_code ~ '^[A-Z]{2}$'),
  ended_at timestamptz,
  CONSTRAINT swlie_listened_bound CHECK (listened_seconds <= duration_seconds)
);
CREATE INDEX IF NOT EXISTS swlie_sessions_started_idx ON sufiwave_listening_sessions(started_at);
CREATE INDEX IF NOT EXISTS swlie_sessions_release_idx ON sufiwave_listening_sessions(release_id);
