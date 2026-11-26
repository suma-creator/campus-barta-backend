// Student endpoints. Mounted at /api/me for role = student.
// The student id ALWAYS comes from the verified JWT; there is no :studentId parameter anywhere.
const router = require('express').Router();
const { pool, withTx } = require('../db');
const { ApiError } = require('../errors');
const { loadStudentView } = require('../studentView');
const { renderMarksheet } = require('../pdf');

function semesterParam(v) {
  if (!/^[1-8]$/.test(v)) throw new ApiError(400, 'semester must be 1 to 8');
  return Number(v);
}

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

module.exports = router;
