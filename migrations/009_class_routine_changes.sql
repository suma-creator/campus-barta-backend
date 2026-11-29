-- One-off alerts for cancelled, rescheduled, or room-changed classes.
-- Apply only after explicit Production migration approval.
CREATE TABLE class_routine_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  routine_id uuid NOT NULL REFERENCES class_routines(id) ON DELETE CASCADE,
  class_date date NOT NULL,
  change_type text NOT NULL CHECK (change_type IN ('cancelled', 'rescheduled', 'room_changed')),
  new_start_time time,
  new_end_time time,
  new_room text,
  message text NOT NULL CHECK (length(trim(message)) BETWEEN 1 AND 500),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (routine_id, class_date),
  CHECK (
    (change_type = 'cancelled' AND new_start_time IS NULL AND new_end_time IS NULL AND new_room IS NULL)
    OR
    (change_type = 'rescheduled' AND new_start_time IS NOT NULL AND new_end_time IS NOT NULL AND new_end_time > new_start_time)
    OR
    (change_type = 'room_changed' AND new_room IS NOT NULL AND length(trim(new_room)) > 0)
  )
);

CREATE INDEX class_routine_changes_date_idx
  ON class_routine_changes (class_date, change_type);

-- These tables are accessed through the trusted backend API only.
ALTER TABLE class_routine_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE class_routine_changes FROM PUBLIC, anon, authenticated;
