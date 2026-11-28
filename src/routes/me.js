// Student endpoints. Mounted at /api/me for role = student.
// The student id ALWAYS comes from the verified JWT; there is no :studentId parameter anywhere.
const router = require('express').Router();
const { pool, withTx } = require('../db');
const { ApiError } = require('../errors');
const { audit } = require('../audit');
const { loadStudentView } = require('../studentView');
const { attendanceResult } = require('../calc');
const S = require('../sheets');
const { renderMarksheet } = require('../pdf');

function semesterParam(v) {
  if (!/^[1-8]$/.test(v)) throw new ApiError(400, 'semester must be 1 to 8');
  return Number(v);
}


// View-only attendance for the authenticated student.
// The student ID is always taken from the verified JWT, never from query/body input.
router.get('/attendance', async (req, res) => {
  const { rows } = await pool.query(
    `select c.id as course_id, c.code, c.title, c.semester_no,
            count(ar.id)::int as held,
            (count(ar.id) filter (where ar.present))::int as present
       from enrollments e
       join users u on u.id = e.student_id
       join courses c on c.id = e.course_id
       left join result_sheets s on s.course_id = c.id and s.batch = u.batch
       left join attendance_records ar
         on ar.sheet_id = s.id and ar.student_id = u.id
      where e.student_id = $1
      group by c.id, c.code, c.title, c.semester_no
      order by c.semester_no, c.code`,
    [req.user.id]
  );

  const { attendanceScale } = await S.loadScales(pool);
  const attendance = rows.map((course) => {
    const result = attendanceResult(course.present, course.held, attendanceScale);
    return {
      ...course,
      absent: course.held - course.present,
      attendance_percent: result.percent,
      attendance_marks: result.marks
    };
  });

  res.json({ attendance });
});

// Read-only enrolled course list for the authenticated student.
router.get('/courses', async (req, res) => {
  const { rows } = await pool.query(
    `select c.id, c.code, c.title, c.course_type, c.credit, c.semester_no
       from enrollments e
       join courses c on c.id = e.course_id
       join users u on u.id = e.student_id
      where e.student_id = $1
        and c.department_id = u.department_id
      order by c.semester_no, c.code`,
    [req.user.id]
  );
  res.json({ courses: rows });
});


router.get('/routine', async (req, res) => {
  const { rows } = await pool.query(
    `select r.id, c.code, c.title, r.batch, r.semester_no, r.weekday,
            to_char(r.start_time, 'HH24:MI') as start_time,
            to_char(r.end_time, 'HH24:MI') as end_time, r.room,
            u.name as teacher_name
       from users student
       join enrollments e on e.student_id=student.id
       join courses c on c.id=e.course_id
       join class_routines r on r.course_id=c.id and r.batch=student.batch
       left join users u on u.id=r.teacher_id
      where student.id=$1
        and (student.current_semester is null or r.semester_no=student.current_semester)
      order by r.weekday, r.start_time`,
    [req.user.id]
  );
  res.json({ routines: rows });
});


router.get('/routine-changes', async (req, res) => {
  const { rows } = await pool.query(
    `select ch.id, ch.class_date, ch.change_type, ch.new_start_time, ch.new_end_time,
            ch.new_room, ch.message, r.semester_no, r.weekday,
            to_char(r.start_time, 'HH24:MI') as start_time,
            to_char(r.end_time, 'HH24:MI') as end_time, r.room as original_room,
            c.code, c.title, u.name as teacher_name
       from users student
       join enrollments e on e.student_id=student.id
       join class_routines r on r.course_id=e.course_id and r.batch=student.batch
       join class_routine_changes ch on ch.routine_id=r.id
       join courses c on c.id=r.course_id
       left join users u on u.id=r.teacher_id
      where student.id=$1
        and (student.current_semester is null or r.semester_no=student.current_semester)
        and ch.class_date >= current_date
      order by ch.class_date, r.start_time`,
    [req.user.id]);
  res.json({ changes: rows });
});


router.get('/results', async (req, res) => {
  res.json(await loadStudentView(pool, req.user.id));
});

router.get('/results/:semester', async (req, res) => {
  const n = semesterParam(req.params.semester);
  const view = await loadStudentView(pool, req.user.id);
  const semester = view.semesters.find((s) => s.semester_no === n);
  if (!semester) throw new ApiError(404, 'No published results for this semester');
  res.json({ semester });
});

router.get('/marksheet/:semester', async (req, res) => {
  const n = semesterParam(req.params.semester);
  const view = await loadStudentView(pool, req.user.id);
  const semester = view.semesters.find((s) => s.semester_no === n);
  if (!semester) throw new ApiError(404, 'No published results for this semester');
  if (!semester.complete) throw new ApiError(409, 'Marksheet is available once every course of the semester is published');
  const student = (await pool.query(
    'select name, login_id, batch from users where id = $1', [req.user.id])).rows[0];
  const serial = await withTx(async (c) => {
    await c.query(
      `insert into marksheets (student_id, semester_no, serial)
       values ($1, $2, 'CB-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('marksheet_serial_seq')::text, 6, '0'))
       on conflict (student_id, semester_no) do nothing`, [req.user.id, n]);
    return (await c.query('select serial from marksheets where student_id=$1 and semester_no=$2', [req.user.id, n])).rows[0].serial;
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="marksheet-${student.login_id}-sem${n}.pdf"`);
  res.setHeader('Cache-Control', 'no-store');
  renderMarksheet(res, { student, semester, serial });
});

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

module.exports = router;
