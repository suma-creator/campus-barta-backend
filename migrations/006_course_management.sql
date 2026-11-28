-- Add lifecycle control for courses while preserving historical enrollment and result records.
ALTER TABLE courses
  ADD COLUMN is_active boolean NOT NULL DEFAULT true;

CREATE INDEX courses_department_semester_active_idx
  ON courses (department_id, semester_no, is_active);
