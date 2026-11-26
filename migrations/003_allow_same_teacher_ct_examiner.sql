
-- Allow the same teacher to be both Course Teacher and Examiner
-- for the same course and batch.
-- Preserve the validation that only teachers can be assigned.

DROP TRIGGER IF EXISTS trg_check_course_assignment
ON course_assignments;

DROP FUNCTION IF EXISTS check_course_assignment();

CREATE FUNCTION check_course_assignment()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (
    SELECT role
    FROM users
    WHERE id = NEW.teacher_id
  ) <> 'teacher' THEN
    RAISE EXCEPTION 'Only users with the teacher role can be assigned';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_check_course_assignment
BEFORE INSERT OR UPDATE ON course_assignments
FOR EACH ROW
EXECUTE FUNCTION check_course_assignment();
