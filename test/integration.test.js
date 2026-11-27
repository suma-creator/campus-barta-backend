// Needs a migrated + seeded database:  RUN_INTEGRATION=1 npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const skip = process.env.RUN_INTEGRATION !== '1' && 'set RUN_INTEGRATION=1 (needs seeded DB)';

test('result workflow and access control', { skip }, async (t) => {
  require('dotenv').config();
  const jwt = require('jsonwebtoken');
  const { pool } = require('../src/db');
  const app = require('../src/app');
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { server.close(); await pool.end(); });

  const tokenOf = async (loginId) => {
    const u = (await pool.query('select id, token_version from users where login_id=$1', [loginId])).rows[0];
    return jwt.sign({ sub: u.id, tv: u.token_version }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' });
  };
  const call = async (who, method, path, body) => {
    const headers = { 'content-type': 'application/json' };
    if (who) headers.authorization = `Bearer ${await tokenOf(who)}`;
    const r = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
  };

  const A = 'B220102008', B = 'B220102001', ADMIN = 'ADMIN001';
  const sheet = (await pool.query(`select s.id, s.course_id from result_sheets s join courses c on c.id=s.course_id where c.code='ICT 3101'`)).rows[0];
  const roles = (await pool.query(`select u.login_id, a.role from course_assignments a join users u on u.id=a.teacher_id where a.course_id=$1`, [sheet.course_id])).rows;
  const CT = roles.find((r) => r.role === 'course_teacher').login_id, EX = roles.find((r) => r.role === 'examiner').login_id;
  const OTHER = (await pool.query(`select login_id from users where role='teacher' and login_id not in ($1,$2) limit 1`, [CT, EX])).rows[0].login_id;
  const students = (await pool.query(`select id from users where role='student' and batch=(select batch from result_sheets where id=$1) order by login_id`, [sheet.id])).rows.map((r) => r.id);

  await t.test('authentication and role gates', async () => {
    assert.equal((await call(null, 'GET', '/api/me/results')).status, 401);
    assert.equal((await call(A, 'GET', '/api/admin/sheets')).status, 403);
    assert.equal((await call(A, 'GET', '/api/sheets/mine')).status, 403);
    assert.equal((await call(ADMIN, 'PUT', `/api/sheets/${sheet.id}/marks`, { entries: [{ student_id: students[0], part_a: 1 }] })).status, 403);
    assert.equal((await call(A, 'GET', `/api/me/results?studentId=${students[0]}`)).body.semesters.length, 4);
  });

  await t.test('student sees only own published results, GPA, CGPA, PDF', async () => {
    const mine = (await call(A, 'GET', '/api/me/results')).body;
    assert.deepEqual(mine.semesters.map((s) => s.semester_no), [1, 2, 3, 4]); // semester 5 is unpublished
    assert.ok(mine.semesters.every((s) => s.complete));
    const c = mine.semesters[0].courses.find((x) => x.code === 'ICT 1101');
    assert.deepEqual([c.total_300, c.score_100, c.grade, c.marks.attendance.marks], [256, 85.33, 'A+', 27]);
    assert.ok(mine.cgpa > 0 && mine.cgpa <= 4);
    const other = (await call(B, 'GET', '/api/me/results')).body;
    assert.notDeepEqual(other.semesters[0].courses.map((x) => x.total_300), mine.semesters[0].courses.map((x) => x.total_300));
    const pdf = await call(A, 'GET', '/api/me/marksheet/1');
    assert.equal(pdf.status, 200); assert.equal(pdf.body.subarray(0, 4).toString(), '%PDF');
    assert.equal((await call(A, 'GET', '/api/me/marksheet/5')).status, 404);
    assert.equal((await call(A, 'GET', '/api/me/marksheet/7x')).status, 400);
  });

  await t.test('teachers cannot step outside their responsibility', async () => {
    const e = students.map((id) => ({ student_id: id, ct1: 15, ct2: 16, ct3: 17, ct4: 12, part_a: 80 }));
    assert.equal((await call(OTHER, 'PUT', `/api/sheets/${sheet.id}/marks`, { entries: e })).status, 403);
    assert.equal((await call(EX, 'PUT', `/api/sheets/${sheet.id}/marks`, { entries: e })).status, 403);
    assert.equal((await call(CT, 'PUT', `/api/sheets/${sheet.id}/part-b`, { entries: [{ student_id: students[0], part_b: 50 }] })).status, 403);
    assert.equal((await call(CT, 'PUT', `/api/sheets/${sheet.id}/marks`, { entries: [{ student_id: students[0], part_b: 50 }] })).status, 403);
    assert.equal((await call(EX, 'PUT', `/api/sheets/${sheet.id}/part-b`, { entries: [{ student_id: students[0], ct1: 5 }] })).status, 403);
    assert.equal((await call(CT, 'PUT', `/api/sheets/${sheet.id}/marks`, { entries: [{ student_id: students[0], ct1: 21 }] })).status, 400);
    assert.equal((await call(CT, 'PUT', `/api/sheets/${sheet.id}/marks`, { entries: [{ student_id: students[0], ct1: '' }] })).status, 400);
    const view = (await call(CT, 'GET', `/api/sheets/${sheet.id}`)).body;
    assert.ok(!('part_b' in view.students[0])); // blind marking: teacher cannot see Part B
  });

  await t.test('admin assigns either final part and examiner receives the opposite', async () => {
    const dept = (await pool.query('select department_id from courses limit 1')).rows[0].department_id;
    const courseId = (await pool.query(
      `insert into courses (department_id, code, title, course_type, credit, semester_no)
       values ($1, $2, 'Dynamic Final Part Test', 'theory', 3, 6) returning id`, [dept, `ICT DYN ${Date.now()}`])).rows[0].id;
    const ctId = (await pool.query('select id from users where login_id=$1', [CT])).rows[0].id;
    const exId = (await pool.query('select id from users where login_id=$1', [EX])).rows[0].id;
    const assign = (part) => call(ADMIN, 'POST', '/api/admin/assignments', {
      course_id: courseId, batch: '2099-00', course_teacher_id: ctId,
      course_teacher_final_part: part, examiner_id: exId
    });

    let response = await assign('A');
    assert.equal(response.status, 200);
    assert.equal(response.body.assignment.examiner_final_part, 'B');
    const sheetId = (await pool.query('select id from result_sheets where course_id=$1 and batch=$2', [courseId, '2099-00'])).rows[0].id;
    let ctView = await call(CT, 'GET', `/api/sheets/${sheetId}`);
    let exView = await call(EX, 'GET', `/api/sheets/${sheetId}`);
    assert.equal(ctView.body.sheet.my_final_part, 'A');
    assert.equal(exView.body.sheet.my_final_part, 'B');

    response = await assign('B');
    assert.equal(response.status, 200);
    assert.equal(response.body.assignment.examiner_final_part, 'A');
    ctView = await call(CT, 'GET', `/api/sheets/${sheetId}`);
    exView = await call(EX, 'GET', `/api/sheets/${sheetId}`);
    assert.equal(ctView.body.sheet.my_final_part, 'B');
    assert.equal(exView.body.sheet.my_final_part, 'A');
    assert.equal((await call(ADMIN, 'POST', '/api/admin/assignments', {
      course_id: courseId, batch: '2099-00', course_teacher_id: ctId,
      course_teacher_final_part: 'A', examiner_id: ctId
    })).status, 400);
  });

  await t.test('full flow: enter, submit (lock), review, publish, correct, republish', async () => {
    const e = students.map((id, i) => ({ student_id: id, ct1: 15, ct2: 16, ct3: 17, ct4: 12, part_a: 80 + i }));
    assert.equal((await call(CT, 'PUT', `/api/sheets/${sheet.id}/marks`, { entries: e })).status, 200);
    // attendance: record a new class (all present), then correct one student to absent
    const rec = (p0) => students.map((id, i) => ({ student_id: id, present: i === 0 ? p0 : true }));
    assert.equal((await call(CT, 'POST', `/api/sheets/${sheet.id}/attendance`, { class_date: '2026-09-20', records: rec(true) })).status, 200);
    assert.equal((await call(CT, 'POST', `/api/sheets/${sheet.id}/attendance`, { class_date: '2026-09-20', records: rec(false) })).status, 200);
    const sessionView = await call(CT, 'GET', `/api/sheets/${sheet.id}/attendance?class_date=2026-09-20&class_no=1`);
    assert.equal(sessionView.status, 200);
    assert.equal(sessionView.body.students.length, students.length);
    assert.equal(sessionView.body.students[0].present, false);
    assert.equal((await call(EX, 'GET', `/api/sheets/${sheet.id}/attendance?class_date=2026-09-20`)).status, 403);
    const attendanceStudents = await pool.query(
      'select id, login_id from users where id = any($1::uuid[]) order by login_id',
      [students.slice(0, 2)]
    );
    for (const student of attendanceStudents.rows) {
      const ownView = await call(student.login_id, 'GET', '/api/me/attendance');
      const ownCourse = ownView.body.attendance.find((x) => x.course_id === sheet.course_id);
      const expected = await pool.query(
        `select count(*)::int as held,
                (count(*) filter (where present))::int as present
           from attendance_records where sheet_id=$1 and student_id=$2`,
        [sheet.id, student.id]
      );
      assert.equal(ownCourse.held, expected.rows[0].held);
      assert.equal(ownCourse.present, expected.rows[0].present);
      assert.ok(!JSON.stringify(ownView.body).includes(student.id));
    }
    assert.equal((await call(CT, 'POST', `/api/sheets/${sheet.id}/attendance`, { class_date: '2026-09-21', records: rec(true).slice(1) })).status, 400);
    assert.equal((await call(CT, 'POST', `/api/sheets/${sheet.id}/submit`)).status, 200);
    assert.equal((await call(CT, 'PUT', `/api/sheets/${sheet.id}/marks`, { entries: [{ student_id: students[0], part_a: 1 }] })).status, 409); // locked
    assert.equal((await call(CT, 'POST', `/api/sheets/${sheet.id}/attendance`, { class_date: '2026-09-22', records: rec(true) })).status, 409);
    assert.equal((await call(ADMIN, 'POST', `/api/admin/sheets/${sheet.id}/publish`)).status, 409); // examiner not done
    const part = await call(EX, 'POST', `/api/sheets/${sheet.id}/submit`);
    assert.equal(part.status, 422); // Part B missing
    const b = students.map((id, i) => ({ student_id: id, part_b: 70 + i }));
    assert.equal((await call(EX, 'PUT', `/api/sheets/${sheet.id}/part-b`, { entries: b })).status, 200);
    assert.equal((await call(EX, 'POST', `/api/sheets/${sheet.id}/submit`)).status, 200);
    const prev = (await call(ADMIN, 'GET', `/api/admin/sheets/${sheet.id}/preview`)).body;
    const row = prev.results.find((r) => r.login_id === 'B220102001'); // best3=17+16+15=48, part_a 80, part_b 70
    assert.equal(row.ct_best3, 48);
    assert.equal(row.total_300, 48 + row.attendance_marks + 80 + 70);
    assert.equal(row.score_100, Math.round(row.total_300 / 3 * 100) / 100);
    // not visible to students before publish
    assert.deepEqual((await call(A, 'GET', '/api/me/results')).body.semesters.map((s) => s.semester_no), [1, 2, 3, 4]);
    assert.equal((await call(ADMIN, 'POST', `/api/admin/sheets/${sheet.id}/publish`)).status, 200);
    const after = (await call(A, 'GET', '/api/me/results')).body.semesters.find((s) => s.semester_no === 5);
    assert.equal(after.complete, false); // only 1 of 9 semester-5 courses published
    assert.equal((await call(A, 'GET', '/api/me/marksheet/5')).status, 409);
    // correction needs admin authority and hides the result until republished
    assert.equal((await call(CT, 'POST', `/api/admin/sheets/${sheet.id}/correction`, { component: 'teacher', reason: 'x'.repeat(12) })).status, 403);
    assert.equal((await call(ADMIN, 'POST', `/api/admin/sheets/${sheet.id}/correction`, { component: 'teacher', reason: 'short' })).status, 400);
    assert.equal((await call(ADMIN, 'POST', `/api/admin/sheets/${sheet.id}/correction`, { component: 'teacher', reason: 'Part A entered wrongly for one student' })).status, 200);
    assert.ok(!(await call(A, 'GET', '/api/me/results')).body.semesters.some((s) => s.semester_no === 5));
    assert.equal((await call(EX, 'PUT', `/api/sheets/${sheet.id}/part-b`, { entries: b })).status, 409); // examiner side still locked
    assert.equal((await call(CT, 'PUT', `/api/sheets/${sheet.id}/marks`, { entries: [{ student_id: students[0], part_a: 90 }] })).status, 200);
    assert.equal((await call(CT, 'POST', `/api/sheets/${sheet.id}/submit`)).status, 200);
    assert.equal((await call(ADMIN, 'POST', `/api/admin/sheets/${sheet.id}/publish`)).status, 200);
    const log = (await pool.query(`select action from audit_logs where entity_id like $1 or entity_id=$2 order by id`, [sheet.id + ':%', sheet.id])).rows.map((r) => r.action);
    for (const a of ['marks.update', 'attendance.correct', 'sheet.submit', 'sheet.publish', 'sheet.correction_authorised', 'sheet.republish']) assert.ok(log.includes(a), a);
    await assert.rejects(pool.query('update audit_logs set action=$1', ['x']), /append-only/);
  });

  await t.test('RLS is on for every table', async () => {
    const { rows } = await pool.query(`select tablename from pg_tables where schemaname='public' and not rowsecurity`);
    assert.deepEqual(rows, []);
  });
});
