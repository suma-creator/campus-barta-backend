const { ApiError } = require('./errors');
const { isUuid } = require('./validate');

// `q` is either the pool or a transaction client; both have .query().
async function getSheet(q, id, { lock = false } = {}) {
  if (!isUuid(id)) throw new ApiError(404, 'Sheet not found');
  const { rows } = await q.query(
    `select s.*, c.code as course_code, c.title as course_title, c.credit
       from result_sheets s join courses c on c.id = s.course_id
      where s.id = $1 ${lock ? 'for update of s' : ''}`, [id]);
  if (!rows[0]) throw new ApiError(404, 'Sheet not found');
  return rows[0];
}

/** The caller's assignment, including the final-exam part they are allowed to mark. */
async function assignedAssignment(q, sheet, userId, required) {
  const { rows } = await q.query(
    'select role, final_part from course_assignments where course_id=$1 and batch=$2 and teacher_id=$3',
    [sheet.course_id, sheet.batch, userId]);
  const assignment = rows[0];
  if (!assignment || (required && assignment.role !== required)) {
    throw new ApiError(403, 'You are not assigned to this course for this action');
  }
  if (assignment.role === 'examiner') {
    const ct = await q.query(
      `select final_part from course_assignments where course_id=$1 and batch=$2 and role='course_teacher'`,
      [sheet.course_id, sheet.batch]);
    if (!ct.rows[0]) throw new ApiError(409, 'Course Teacher assignment is missing');
    assignment.final_part = ct.rows[0].final_part === 'A' ? 'B' : 'A';
  }
  return assignment;
}

async function assignedRole(q, sheet, userId, required) {
  return (await assignedAssignment(q, sheet, userId, required)).role;
}

async function loadRoster(q, sheet) {
  const { rows } = await q.query(
    `select u.id, u.login_id, u.name
       from enrollments e
       join users u on u.id = e.student_id
      where e.course_id = $1 and u.batch = $2 and u.role = 'student'
      order by u.login_id`,
    [sheet.course_id, sheet.batch]
  );

  return rows;
}

async function attendanceCounts(q, sheetId) {
  const { rows } = await q.query(
    `select student_id, count(*)::int as held, (count(*) filter (where present))::int as present
       from attendance_records where sheet_id = $1 group by student_id`, [sheetId]);
  return new Map(rows.map((r) => [r.student_id, { held: r.held, present: r.present }]));
}

async function loadScales(q) {
  const [g, a] = await Promise.all([
    q.query('select min_score, grade, grade_point from grading_scale'),
    q.query('select min_percent, marks from attendance_scale')]);
  return {
    gradingScale: g.rows.map((r) => ({ min: r.min_score, grade: r.grade, point: r.grade_point })),
    attendanceScale: a.rows.map((r) => ({ minPercent: r.min_percent, marks: r.marks }))
  };
}

module.exports = { getSheet, assignedRole, assignedAssignment, loadRoster, attendanceCounts, loadScales };
