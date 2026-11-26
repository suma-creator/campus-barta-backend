// Development seed: 1 department, 1 batch (2022-23), 10 students, 4 teachers, 1 admin,
// ICT curriculum (semesters 1-6). Semesters 1-4 are fully published; semester 5 is in progress.
// WARNING: wipes all data tables. Refuses to run in production.
require('dotenv').config();
if (process.env.NODE_ENV === 'production') { console.error('Refusing to seed in production'); process.exit(1); }
const { pool, withTx } = require('../src/db');
const { publishSheet } = require('../src/publish');
const COURSES = require('./curriculum');

const BATCH = '2022-23';
const CURRENT_SEM = 5;
const NAMES = ['Demo Student 1', 'Demo Student 2', 'Demo Student 3', 'Demo Student 4', 'Demo Student 5',
  'Demo Student 6', 'Demo Student 7', 'Suma Pal Srabanty', 'Demo Student 9', 'Demo Student 10'];
const ABILITY = [0.88, 0.8, 0.72, 0.66, 0.6, 0.76, 0.38, 0.72, 0.82, 0.5]; // drives generated marks

function rng(seed) { // deterministic, so every seed run gives the same data
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const rand = rng(2026);
const clamp = (x) => Math.max(0, Math.min(1, x));
const pick = (max, a) => Math.round(max * clamp(a + (rand() - 0.5) * 0.3));
const pad = (n) => String(n).padStart(3, '0');

(async () => {
  await withTx(async (c) => {
    await c.query(`truncate audit_logs, marksheets, results, attendance_records, marks, result_sheets,
      course_assignments, enrollments, courses, users, departments restart identity cascade`);
    const dept = (await c.query(`insert into departments (code, name, name_bn) values ('ICT',
      'Department of Information and Communication Technology', 'তথ্য ও যোগাযোগ প্রযুক্তি বিভাগ') returning id`)).rows[0].id;

    const mkUser = async (loginId, name, role, extra = {}) => (await c.query(
      `insert into users (login_id, email, name, role, status, department_id, batch, current_semester)
       values ($1,$2,$3,$4,'active',$5,$6,$7) returning id`,
      [loginId, `${loginId.toLowerCase()}@example.test`, name, role, dept, extra.batch || null, extra.sem || null])).rows[0].id;

    const adminId = await mkUser('ADMIN001', 'Controller of Examination (demo)', 'admin');
    const teachers = [];
    for (let i = 1; i <= 4; i++) teachers.push(await mkUser(`T00${i}`, `Demo Teacher ${i}`, 'teacher'));
    const students = [];
    for (let i = 1; i <= 10; i++) students.push(await mkUser(`B220102${pad(i)}`, NAMES[i - 1], 'student', { batch: BATCH, sem: CURRENT_SEM }));

    const suma = students[7];
    let sumaDemo = null;
    for (const [idx, course] of COURSES.entries()) {
      const courseId = (await c.query(
        `insert into courses (department_id, code, title, course_type, credit, semester_no) values ($1,$2,$3,$4,$5,$6) returning id`,
        [dept, course.code, course.title, course.course_type, course.credit, course.semester_no])).rows[0].id;
      if (course.semester_no > CURRENT_SEM) continue;

      for (const sid of students) await c.query('insert into enrollments (student_id, course_id) values ($1,$2)', [sid, courseId]);
      const ctTeacher = teachers[idx % 4], examiner = teachers[(idx + 1) % 4];
      await c.query(`insert into course_assignments (course_id, batch, teacher_id, role, final_part) values ($1,$2,$3,'course_teacher','A'),($1,$2,$4,'examiner',null)`,
        [courseId, BATCH, ctTeacher, examiner]);

      const finished = course.semester_no < CURRENT_SEM;
      const sheetId = (await c.query(
        `insert into result_sheets (course_id, batch, status, teacher_status, examiner_status) values ($1,$2,$3,$4,$4) returning id`,
        [courseId, BATCH, finished ? 'submitted' : 'draft', finished ? 'submitted' : 'draft'])).rows[0].id;

      // attendance: 20 classes for finished semesters, 10 so far for the current one
      const held = finished ? 20 : 10;
      const start = Date.UTC(2026, 7, 1) - (CURRENT_SEM - course.semester_no) * 183 * 86400000;
      const dates = [], sids = [], present = [];
      const presentCount = {};
      for (const [si, sid] of students.entries()) {
        const isDemo = sid === suma && course.code === 'ICT 1101';
        const p = isDemo ? 17 : Math.round(held * clamp(ABILITY[si] + 0.1 + (rand() - 0.5) * 0.4));
        presentCount[sid] = p;
        const absentIdx = new Set();
        if (isDemo) [0, 1, 2].forEach((x) => absentIdx.add(x));
        while (absentIdx.size < held - p) absentIdx.add(Math.floor(rand() * held));
        for (let i = 0; i < held; i++) { dates.push(new Date(start + i * 3 * 86400000).toISOString().slice(0, 10)); sids.push(sid); present.push(!absentIdx.has(i)); }
      }
      await c.query(`insert into attendance_records (sheet_id, class_date, class_no, student_id, present, recorded_by)
        select $1, d, 1, s, p, $5 from unnest($2::date[], $3::uuid[], $4::boolean[]) as t(d, s, p)`,
        [sheetId, dates, sids, present, ctTeacher]);

      if (finished) {
        for (const [si, sid] of students.entries()) {
          const a = ABILITY[si];
          let ct = [pick(20, a), pick(20, a), pick(20, a), pick(20, a)], pa = pick(105, a), pb = pick(105, a);
          if (sid === suma && course.code === 'ICT 1101') { ct = [18, 18, 18, 15]; pa = 88; pb = 87; } // 54+27+88+87 = 256 -> 85.33, A+
          await c.query(`insert into marks (sheet_id, student_id, ct1, ct2, ct3, ct4, part_a, part_b) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [sheetId, sid, ...ct, pa, pb]);
        }
        const sheet = (await c.query('select * from result_sheets where id=$1 for update', [sheetId])).rows[0];
        await publishSheet(c, sheet, adminId);
      }
    }
    sumaDemo = (await c.query(`select c.code, r.total_300, r.score_100, r.grade from results r join courses c on c.id=r.course_id
      where r.student_id=$1 and c.code='ICT 1101'`, [suma])).rows[0];
    console.log('Seeded. Demo check (Suma, ICT 1101):', sumaDemo);
  });
  console.log('Logins: ADMIN001 (admin), T001-T004 (teachers), B220102001-B220102010 (students)');
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
