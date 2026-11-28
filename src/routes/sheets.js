// Teacher / examiner endpoints. Mounted at /api/sheets for role = teacher.
const router = require('express').Router();
const { pool, withTx } = require('../db');
const { ApiError } = require('../errors');
const { parseEntries, parseAttendance, parseAttendanceSession } = require('../validate');
const { audit } = require('../audit');
const { attendanceResult } = require('../calc');
const CFG = require('../config');
const S = require('../sheets');

const LOCKED_MSG = 'These marks are locked. A correction must be authorised by the administrator.';


router.get('/routine', async (req, res) => {
  const { rows } = await pool.query(
    `select r.id, c.code, c.title, r.batch, r.semester_no, r.weekday,
            to_char(r.start_time, 'HH24:MI') as start_time,
            to_char(r.end_time, 'HH24:MI') as end_time, r.room,
            u.name as teacher_name
       from course_assignments a
       join class_routines r on r.course_id=a.course_id and r.batch=a.batch
       join courses c on c.id=r.course_id
       left join users u on u.id=r.teacher_id
      where a.teacher_id=$1 and a.role='course_teacher'
      order by r.weekday, r.start_time`,
    [req.user.id]
  );
  res.json({ routines: rows });
});

router.get('/mine', async (req, res) => {
  const { rows } = await pool.query(
    `select s.id, s.batch, s.status, s.teacher_status, s.examiner_status, c.code, c.title, c.credit, a.role,
       case when a.role='course_teacher' then a.final_part
            when a.role='examiner' then case when ct.final_part='A' then 'B' else 'A' end end as final_part
       from course_assignments a
       join result_sheets s on s.course_id = a.course_id and s.batch = a.batch
       join courses c on c.id = s.course_id
       left join course_assignments ct on ct.course_id=a.course_id and ct.batch=a.batch and ct.role='course_teacher'
      where a.teacher_id = $1 order by c.code`, [req.user.id]);
  res.json({ sheets: rows });
});

// Course Teacher and Examiner see only their own assigned final-exam part.

router.get('/calendar', async (req, res) => {
  const { rows } = await pool.query(
    `select e.id,e.title,e.description,e.event_type,e.starts_at,e.ends_at,
            d.code as department_code,e.batch,e.section
       from academic_events e
       join users u on u.id=$1
       left join departments d on d.id=e.department_id
      where (e.department_id is null or e.department_id=u.department_id)
        and (e.batch is null or e.batch=u.batch)
        and (e.section is null or e.section=u.section)
      order by e.starts_at`, [req.user.id]);
  res.json({ events: rows });
});


router.get('/routine-changes', async (req, res) => {
  const { rows } = await pool.query(
    `select ch.id, ch.class_date, ch.change_type, ch.new_start_time, ch.new_end_time,
            ch.new_room, ch.message, r.semester_no, r.weekday,
            to_char(r.start_time, 'HH24:MI') as start_time,
            to_char(r.end_time, 'HH24:MI') as end_time, r.room as original_room,
            c.code, c.title
       from course_assignments a
       join class_routines r on r.course_id=a.course_id and r.batch=a.batch
       join class_routine_changes ch on ch.routine_id=r.id
       join courses c on c.id=r.course_id
      where a.teacher_id=$1 and a.role='course_teacher'
        and ch.class_date >= current_date
      order by ch.class_date, r.start_time`,
    [req.user.id]);
  res.json({ changes: rows });
});


router.get('/:id', async (req, res) => {
  const sheet = await S.getSheet(pool, req.params.id);
  const assignment = await S.assignedAssignment(pool, sheet, req.user.id);
  const role = assignment.role;
  const finalField = `part_${assignment.final_part.toLowerCase()}`;
  const roster = await S.loadRoster(pool, sheet);
  const cols = role === 'course_teacher' ? `ct1, ct2, ct3, ct4, ${finalField}` : finalField;
  const marks = new Map((await pool.query(`select student_id, ${cols} from marks where sheet_id = $1`, [sheet.id]))
    .rows.map(({ student_id, ...rest }) => [student_id, rest]));
  const att = role === 'course_teacher' ? await S.attendanceCounts(pool, sheet.id) : null;
  const scales = att ? await S.loadScales(pool) : null;
  res.json({
    sheet: { id: sheet.id, status: sheet.status, my_role: role, my_final_part: assignment.final_part, batch: sheet.batch,
      course: { code: sheet.course_code, title: sheet.course_title, credit: sheet.credit },
      locked: (role === 'course_teacher' ? sheet.teacher_status : sheet.examiner_status) !== 'draft' },
    students: roster.map((s) => ({
      ...s, ...(marks.get(s.id) || {}),
      ...(att ? { attendance: (() => { const a = att.get(s.id) || { held: 0, present: 0 };
        return attendanceResult(a.held ? a.present : 0, a.held, scales.attendanceScale); })() } : {})
    }))
  });
});

async function saveMarks(req, res, { role, statusCol, courseTeacher = false }) {
  const updated = await withTx(async (c) => {
    const sheet = await S.getSheet(c, req.params.id, { lock: true });
    const assignment = await S.assignedAssignment(c, sheet, req.user.id, role);
    const finalField = `part_${assignment.final_part.toLowerCase()}`;
    const fields = courseTeacher ? [...CFG.CT_FIELDS, finalField] : [finalField];
    const entries = parseEntries(req.body && req.body.entries, fields);
    if (sheet[statusCol] !== 'draft') throw new ApiError(409, LOCKED_MSG);
    const ids = new Set((await S.loadRoster(c, sheet)).map((r) => r.id));
    let count = 0;
    for (const e of entries) {
      if (!ids.has(e.student_id)) throw new ApiError(400, `Student ${e.student_id} is not enrolled in this course and batch`);
      const cols = Object.keys(e.values);
      const old = (await c.query(`select ${cols.join(', ')} from marks where sheet_id=$1 and student_id=$2`,
        [sheet.id, e.student_id])).rows[0] || {};
      const diff = cols.filter((k) => old[k] !== e.values[k]);
      if (!diff.length) continue;
      await c.query(
        `insert into marks (sheet_id, student_id, ${diff.join(', ')})
         values ($1, $2, ${diff.map((_, i) => '$' + (i + 3)).join(', ')})
         on conflict (sheet_id, student_id) do update set
           ${diff.map((k) => `${k} = excluded.${k}`).join(', ')}, updated_at = now()`,
        [sheet.id, e.student_id, ...diff.map((k) => e.values[k])]);
      await audit(c, req.user.id, 'marks.update', 'marks', `${sheet.id}:${e.student_id}`,
        Object.fromEntries(diff.map((k) => [k, old[k] === undefined ? null : old[k]])),
        Object.fromEntries(diff.map((k) => [k, e.values[k]])));
      count++;
    }
    return { count, final_part: assignment.final_part };
  });
  res.json({ ok: true, updated_students: updated.count, final_part: updated.final_part });
}

// Course Teacher: CT/Assignment plus the final-exam part selected by the administrator.
router.put('/:id/marks', (req, res) =>
  saveMarks(req, res, { role: 'course_teacher', statusCol: 'teacher_status', courseTeacher: true }));

// Examiner: only the opposite final-exam part. The legacy /part-b path is retained.
router.put('/:id/exam-marks', (req, res) =>
  saveMarks(req, res, { role: 'examiner', statusCol: 'examiner_status' }));
router.put('/:id/part-b', (req, res) =>
  saveMarks(req, res, { role: 'examiner', statusCol: 'examiner_status' }));


 // Load or review one attendance session for the assigned course teacher.
router.get('/:id/attendance', async (req, res) => {
  const { classDate, classNo } = parseAttendanceSession(req.query.class_date, req.query.class_no);
  const sheet = await S.getSheet(pool, req.params.id);
  await S.assignedRole(pool, sheet, req.user.id, 'course_teacher');
  const roster = await S.loadRoster(pool, sheet);
  const { rows } = await pool.query(
    `select student_id, present
       from attendance_records
      where sheet_id = $1 and class_date = $2 and class_no = $3`,
    [sheet.id, classDate, classNo]
  );
  const saved = new Map(rows.map((r) => [r.student_id, r.present]));
  res.json({
    class_date: classDate,
    class_no: classNo,
    students: roster.map((student) => ({
      ...student,
      present: saved.has(student.id) ? saved.get(student.id) : null
    }))
  });
});

// Course teacher: one class session. Must cover every enrolled student.
router.post('/:id/attendance', async (req, res) => {
  const { classDate, classNo, records } = parseAttendance(req.body);
  await withTx(async (c) => {
    const sheet = await S.getSheet(c, req.params.id, { lock: true });
    await S.assignedRole(c, sheet, req.user.id, 'course_teacher');
    if (sheet.teacher_status !== 'draft') throw new ApiError(409, LOCKED_MSG);
    const roster = await S.loadRoster(c, sheet);
    const ids = new Set(roster.map((r) => r.id));
    if (records.length !== ids.size || records.some((r) => !ids.has(r.student_id))) {
      throw new ApiError(400, 'Attendance must list every enrolled student exactly once');
    }
    const old = new Map((await c.query(
      'select student_id, present from attendance_records where sheet_id=$1 and class_date=$2 and class_no=$3',
      [sheet.id, classDate, classNo])).rows.map((r) => [r.student_id, r.present]));
    await c.query(
      `insert into attendance_records (sheet_id, class_date, class_no, student_id, present, recorded_by)
       select $1, $2, $3, t.sid, t.p, $4 from unnest($5::uuid[], $6::boolean[]) as t(sid, p)
       on conflict (sheet_id, class_date, class_no, student_id)
       do update set present = excluded.present, recorded_by = excluded.recorded_by, recorded_at = now()`,
      [sheet.id, classDate, classNo, req.user.id, records.map((r) => r.student_id), records.map((r) => r.present)]);
    const changes = records.filter((r) => old.get(r.student_id) !== r.present)
      .map((r) => ({ student_id: r.student_id, from: old.has(r.student_id) ? old.get(r.student_id) : null, to: r.present }));
    await audit(c, req.user.id, old.size ? 'attendance.correct' : 'attendance.record', 'attendance',
      `${sheet.id}:${classDate}:${classNo}`, null, { changes });
  });
  res.json({ ok: true });
});

// Submit locks that side's marks. When both sides are submitted the sheet goes to the admin.
router.post('/:id/submit', async (req, res) => {
  await withTx(async (c) => {
    const sheet = await S.getSheet(c, req.params.id, { lock: true });
    const assignment = await S.assignedAssignment(c, sheet, req.user.id);
    const role = assignment.role;
    const finalField = `part_${assignment.final_part.toLowerCase()}`;
    const isTeacher = role === 'course_teacher';
    const statusCol = isTeacher ? 'teacher_status' : 'examiner_status';
    if (sheet[statusCol] !== 'draft') throw new ApiError(409, 'Already submitted');
    const roster = await S.loadRoster(c, sheet);
    if (!roster.length) throw new ApiError(400, 'No enrolled students');
    const marks = new Map((await c.query('select * from marks where sheet_id=$1', [sheet.id])).rows.map((r) => [r.student_id, r]));
    const att = isTeacher ? await S.attendanceCounts(c, sheet.id) : null;
    const problems = [];
    for (const s of roster) {
      const m = marks.get(s.id) || {};
      if (isTeacher) {
        const ctCount = CFG.CT_FIELDS.filter((k) => m[k] !== null && m[k] !== undefined).length;
        if (ctCount < CFG.CT_BEST) problems.push({ login_id: s.login_id, problem: `Needs at least ${CFG.CT_BEST} CT/Assignment marks` });
        if (m[finalField] === null || m[finalField] === undefined) problems.push({ login_id: s.login_id, problem: `Part ${assignment.final_part} missing` });
        if (!att.get(s.id)) problems.push({ login_id: s.login_id, problem: 'No attendance records' });
      } else if (m[finalField] === null || m[finalField] === undefined) {
        problems.push({ login_id: s.login_id, problem: `Part ${assignment.final_part} missing` });
      }
    }
    if (problems.length) throw new ApiError(422, 'Cannot submit: marks are incomplete', problems.slice(0, 50));
    const tsCol = isTeacher ? 'teacher_submitted_at' : 'examiner_submitted_at';
    await c.query(`update result_sheets set ${statusCol}='submitted', ${tsCol}=now() where id=$1`, [sheet.id]);
    const other = isTeacher ? sheet.examiner_status : sheet.teacher_status;
    if (other === 'submitted') await c.query(`update result_sheets set status='submitted' where id=$1`, [sheet.id]);
    await audit(c, req.user.id, 'sheet.submit', 'result_sheet', sheet.id, null, { role, final_part: assignment.final_part });
  });
  res.json({ ok: true });
});


module.exports = router;
