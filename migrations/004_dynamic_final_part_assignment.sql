-- Migration 004: assign each examiner exactly one final-exam part.
-- Legacy behaviour was Course Teacher = Part A and Examiner = Part B.
-- Backfill uses that existing behaviour so current assignments keep working.

ALTER TABLE course_assignments
  ADD COLUMN final_part char(1);

UPDATE course_assignments
   SET final_part = CASE
     WHEN role = 'course_teacher' THEN 'A'
     WHEN role = 'examiner' THEN 'B'
   END
 WHERE final_part IS NULL;

ALTER TABLE course_assignments
  ALTER COLUMN final_part SET NOT NULL;

ALTER TABLE course_assignments
  ADD CONSTRAINT course_assignments_final_part_check
  CHECK (final_part IN ('A', 'B'));

-- A course + batch can have only one owner for Part A and one owner for Part B.
-- This prevents two different assignments from receiving the same final part.
CREATE UNIQUE INDEX course_assignments_one_owner_per_final_part
  ON course_assignments (course_id, batch, final_part);
