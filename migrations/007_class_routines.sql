-- Weekly class routine entries. Applying this migration is a separate, explicitly approved production step.
CREATE TABLE class_routines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES courses(id),
  batch text NOT NULL,
  semester_no int NOT NULL CHECK (semester_no BETWEEN 1 AND 8),
  weekday smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time time NOT NULL,
  end_time time NOT NULL,
  room text,
  teacher_id uuid REFERENCES users(id),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);

CREATE INDEX class_routines_batch_semester_day_idx
  ON class_routines (batch, semester_no, weekday, start_time);

CREATE INDEX class_routines_teacher_day_idx
  ON class_routines (teacher_id, weekday, start_time);

-- These tables are accessed through the trusted backend API only.
ALTER TABLE class_routines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE class_routines FROM PUBLIC, anon, authenticated;
