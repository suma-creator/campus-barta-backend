const { createAccount } = require('../services/accountService');
// Administrator / Controller of Examination. Mounted at /api/admin for role = admin.
// There is deliberately NO route that lets an admin edit marks: they review, publish,
// or authorise a correction (which reopens the sheet for the teacher/examiner).
const router = require('express').Router();
const { pool, withTx } = require('../db');
const { ApiError } = require('../errors');
const { audit } = require('../audit');
const { computeSheetResults, publishSheet } = require('../publish');
const S = require('../sheets');


// Admin can select a department when creating an account.
router.get('/departments', async (req, res) => {
  const { rows } = await pool.query(
    'select id, code, name from departments order by name'
  );
  res.json({ departments: rows });
});

// Admin assigns the Course Teacher's final part; the Examiner receives the opposite part.
router.get('/assignments', async (req, res) => {
  const { rows } = await pool.query(
    `select ct.course_id, ct.batch, c.code, c.title,
            ct.teacher_id as course_teacher_id, uct.name as course_teacher_name,
            ct.final_part as course_teacher_final_part,
            ex.teacher_id as examiner_id, uex.name as examiner_name,
            case when ct.final_part='A' then 'B' else 'A' end as examiner_final_part
       from course_assignments ct
       join courses c on c.id=ct.course_id
       left join course_assignments ex on ex.course_id=ct.course_id and ex.batch=ct.batch and ex.role='examiner'
       left join users uct on uct.id=ct.teacher_id
       left join users uex on uex.id=ex.teacher_id
      where ct.role='course_teacher' order by c.code, ct.batch`);
  res.json({ assignments: rows });
});

router.post('/assignments', async (req, res) => {
  const { course_id, batch, course_teacher_id, course_teacher_final_part, examiner_id } = req.body || {};
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (![course_id, course_teacher_id, examiner_id].every((v) => typeof v === 'string' && uuid.test(v))) {
    throw new ApiError(400, 'course_id, course_teacher_id and examiner_id must be valid UUIDs');
  }
  if (typeof batch !== 'string' || !batch.trim()) throw new ApiError(400, 'batch is required');
  if (!['A', 'B'].includes(course_teacher_final_part)) throw new ApiError(400, 'course_teacher_final_part must be A or B');
  if (course_teacher_id === examiner_id) throw new ApiError(400, 'Course Teacher and Examiner must be two different teachers');

  const result = await withTx(async (c) => {
    const course = await c.query('select id from courses where id=$1', [course_id]);
    if (!course.rows[0]) throw new ApiError(404, 'Course not found');
    const teachers = await c.query("select id from users where id = any($1::uuid[]) and role='teacher' and status='active'", [[course_teacher_id, examiner_id]]);
    if (teachers.rows.length !== 2) throw new ApiError(400, 'Both assigned users must be active teachers');

    const existing = await c.query('select id, status, teacher_status, examiner_status from result_sheets where course_id=$1 and batch=$2 for update', [course_id, batch.trim()]);
    if (existing.rows[0]) {
      const sheet = existing.rows[0];
      const activity = await c.query(
        `select exists(select 1 from marks where sheet_id=$1) as has_marks,
                exists(select 1 from attendance_records where sheet_id=$1) as has_attendance`, [sheet.id]);
      if (sheet.status !== 'draft' || sheet.teacher_status !== 'draft' || sheet.examiner_status !== 'draft' ||
          activity.rows[0].has_marks || activity.rows[0].has_attendance) {
        throw new ApiError(409, 'এই কোর্সের ফলাফলে কাজ শুরু হয়েছে; assignment এখন পরিবর্তন করা যাবে না');
      }
    }

    await c.query('delete from course_assignments where course_id=$1 and batch=$2', [course_id, batch.trim()]);
    const examinerPart = course_teacher_final_part === 'A' ? 'B' : 'A';

    await c.query(
      `insert into course_assignments
        (course_id, batch, teacher_id, role, final_part)
       values
        ($1, $2, $3, 'course_teacher', $4),
        ($1, $2, $5, 'examiner', $6)`,
      [course_id, batch.trim(), course_teacher_id, course_teacher_final_part, examiner_id, examinerPart]);
    await c.query(
      `insert into result_sheets (course_id, batch) values ($1,$2)
       on conflict (course_id, batch) do nothing`, [course_id, batch.trim()]);
    await audit(c, req.user.id, 'course.assignment.update', 'course_assignment', `${course_id}:${batch.trim()}`,
      null, { course_teacher_id, course_teacher_final_part, examiner_id, examiner_final_part: examinerPart });
    return { course_id, batch: batch.trim(), course_teacher_id, course_teacher_final_part,
      examiner_id, examiner_final_part: examinerPart };
  });
  res.json({ ok: true, assignment: result });
});

router.get('/sheets', async (req, res) => {
  const allowed = ['draft', 'submitted', 'published', 'correction'];
  const status = req.query.status;
  if (status !== undefined && !allowed.includes(status)) throw new ApiError(400, 'Invalid status');
  const { rows } = await pool.query(
    `select s.id, s.batch, s.status, s.teacher_status, s.examiner_status, s.published_at, c.code, c.title, c.semester_no
       from result_sheets s join courses c on c.id = s.course_id
      where ($1::sheet_status is null or s.status = $1::sheet_status) order by c.semester_no, c.code`, [status || null]);
  res.json({ sheets: rows });
});

// Calculated preview of every student's result. Nothing is stored or shown to students.
router.get('/sheets/:id/preview', async (req, res) => {
  const sheet = await S.getSheet(pool, req.params.id);
  if (sheet.teacher_status !== 'submitted' || sheet.examiner_status !== 'submitted') {
    throw new ApiError(409, 'Both the course teacher and the examiner must submit first');
  }
  const { results, issues } = await computeSheetResults(pool, sheet);
  res.json({
    sheet: { id: sheet.id, status: sheet.status, course: `${sheet.course_code} ${sheet.course_title}`, batch: sheet.batch },
    results: results.map((r) => ({ login_id: r.student.login_id, name: r.student.name, ct_best3: r.ctBest3,
      attendance_percent: r.attendancePercent, attendance_marks: r.attendanceMarks, part_a: r.partA, part_b: r.partB,
      total_300: r.total, score_100: r.score, grade: r.grade, grade_point: r.gradePoint })),
    issues
  });
});

router.post('/sheets/:id/publish', async (req, res) => {
  const out = await withTx(async (c) => {
    const sheet = await S.getSheet(c, req.params.id, { lock: true });
    return publishSheet(c, sheet, req.user.id);
  });
  res.json({ ok: true, ...out });
});

// Admin authorisation for a correction. Reopens the chosen side(s) and hides the results
// from students until the sheet is submitted again and republished.
router.post('/sheets/:id/correction', async (req, res) => {
  const { component, reason } = req.body || {};
  if (!['teacher', 'examiner', 'both'].includes(component)) throw new ApiError(400, 'component must be teacher, examiner or both');
  if (typeof reason !== 'string' || reason.trim().length < 10) throw new ApiError(400, 'A reason of at least 10 characters is required');
  await withTx(async (c) => {
    const sheet = await S.getSheet(c, req.params.id, { lock: true });
    if (!['submitted', 'published'].includes(sheet.status)) throw new ApiError(409, 'Only a submitted or published sheet can be reopened');
    const sets = [`status='correction'`, 'correction_reason=$2', 'correction_by=$3', 'correction_at=now()'];
    if (component !== 'examiner') sets.push(`teacher_status='draft'`);
    if (component !== 'teacher') sets.push(`examiner_status='draft'`);
    await c.query(`update result_sheets set ${sets.join(', ')} where id=$1`, [sheet.id, reason.trim(), req.user.id]);
    await audit(c, req.user.id, 'sheet.correction_authorised', 'result_sheet', sheet.id,
      { status: sheet.status }, { component, reason: reason.trim() });
  });
  res.json({ ok: true });
});

// Create a student account
router.post('/users/students', async (req, res) => {
  const user = await createAccount(req.body || {}, 'student', req.user.id);
  res.status(201).json({ ok: true, user });
});

// Create a teacher account
router.post('/users/teachers', async (req, res) => {
  const user = await createAccount(req.body || {}, 'teacher', req.user.id);
  res.status(201).json({ ok: true, user });
});

module.exports = router;
