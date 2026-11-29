-- Academic calendar events. Apply only after explicit Production migration approval.
CREATE TABLE academic_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 180),
  description text,
  event_type text NOT NULL CHECK (event_type IN ('semester','holiday','exam','registration','result','club','general')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  department_id uuid REFERENCES departments(id),
  batch text,
  section text,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR ends_at >= starts_at),
  CHECK (batch IS NULL OR batch = '2022-23')
);
CREATE INDEX academic_events_target_dates_idx
  ON academic_events (starts_at, department_id, batch);

-- These tables are accessed through the trusted backend API only.
ALTER TABLE academic_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE academic_events FROM PUBLIC, anon, authenticated;
