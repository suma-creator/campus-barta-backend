/**
 * One-time Campus Barta attendance test setup.
 * Creates/reuses one ICT student and one ICT teacher, enrolls the student in
 * ICT 3205, and assigns the teacher as course_teacher for attendance testing.
 *
 * Run from the backend folder: node scripts/setup-attendance-test-accounts.js
 */
require('dotenv').config();

const crypto = require('node:crypto');
const readline = require('node:readline/promises');
const { stdin, stdout } = require('node:process');
const { pool, withTx } = require('../src/db');
const { createAccount } = require('../src/services/accountService');
const { audit } = require('../src/audit');

const DEPARTMENT_ID = 'fe048c9e-77de-49c2-935e-dcdc933881cb';
const COURSE_ID = '78434373-e2f9-4486-8603-aa6f25ee8b60'; // ICT 3205
const BATCH = '2022-23';

const accounts = [
  {
    kind: 'student',
    email: 'meuthecatt@gmail.com',
    login_id: 'ICTTESTSTU01',
    name: 'ICT Test Student',
    role: 'student',
    body: {
      batch: BATCH,
      current_semester: 6
    }
  },
  {
    kind: 'teacher',
    email: 'bisupal670@gmail.com',
    login_id: 'ICTTESTTCH01',
    name: 'ICT Test Teacher',
    role: 'teacher',
    body: {
      designation: 'Test Teacher'
    }
  }
];

function makePassword() {
  return 'Cb!' + crypto.randomBytes(15).toString('base64url');
}

async function main() {
  if (!process.env.DATABASE_URL || !process.env.SUPABASE_URL ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('DATABASE_URL, SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured in .env');
  }

  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    console.log('\nCampus Barta — ICT attendance test setup');
    console.log('Student: meuthecatt@gmail.com | ICT | Batch 2022-23 | Semester 6');
    console.log('Teacher: bisupal670@gmail.com | ICT');
    console.log('Course: ICT 3205 — Theory of Computation');
    console.log('This will create/reuse accounts and add enrollment/assignment records.');
    const confirmation = await rl.question('Type CREATE to continue: ');
    if (confirmation.trim() !== 'CREATE') {
      console.log('Cancelled. No changes made.');
      return;
    }
  } finally {
    rl.close();
  }

  const admin = await pool.query(
    "SELECT id FROM public.users WHERE role='admin' AND status='active' ORDER BY created_at LIMIT 1"
  );
  if (!admin.rows[0]) throw new Error('No active admin profile found for audit logging.');
  const actorId = admin.rows[0].id;

  const department = await pool.query(
    'SELECT id FROM public.departments WHERE id=$1 AND code=$2',
    [DEPARTMENT_ID, 'ICT']
  );
  if (!department.rows[0]) throw new Error('Configured ICT department ID does not match the database.');

  const course = await pool.query(
    'SELECT id, code, title FROM public.courses WHERE id=$1 AND department_id=$2 AND semester_no=6',
    [COURSE_ID, DEPARTMENT_ID]
  );
  if (!course.rows[0] || course.rows[0].code !== 'ICT 3205') {
    throw new Error('ICT 3205 course verification failed. No enrollment or assignment changes made.');
  }

  const resolved = {};
  for (const item of accounts) {
    const existing = await pool.query(
      'SELECT id, login_id, email, name, role, status, department_id, batch, current_semester FROM public.users WHERE lower(email)=lower($1) OR login_id=$2',
      [item.email, item.login_id]
    );

    if (existing.rows.length) {
      const u = existing.rows[0];
      const valid = existing.rows.length === 1 &&
        u.email.toLowerCase() === item.email &&
        u.login_id === item.login_id &&
        u.role === item.role &&
        u.status === 'active' &&
        u.department_id === DEPARTMENT_ID &&
        (item.role !== 'student' || (u.batch === BATCH && u.current_semester === 6));
      if (!valid) {
        throw new Error('An email/login ID already exists with a different profile: ' + item.email +
          '. Nothing was overwritten. Check public.users before retrying.');
      }
      resolved[item.kind] = u;
      console.log(item.kind + ' account already exists; reusing profile ' + u.login_id + '.');
      continue;
    }

    const password = makePassword();
    const body = {
      login_id: item.login_id,
      email: item.email,
      name: item.name,
      password,
      department_id: DEPARTMENT_ID,
      ...item.body
    };
    const created = await createAccount(body, item.role, actorId);
    resolved[item.kind] = created;
    console.log('\nCREATED ' + item.kind.toUpperCase());
    console.log('Email: ' + item.email);
    console.log('Login ID: ' + item.login_id);
    console.log('Temporary password: ' + password);
    console.log('Save this password now; it will not be stored in this script.\n');
  }

  await withTx(async (c) => {
    const student = await c.query(
      "SELECT id, role, status, batch, department_id FROM public.users WHERE id=$1 FOR UPDATE",
      [resolved.student.id]
    );
    const teacher = await c.query(
      "SELECT id, role, status, department_id FROM public.users WHERE id=$1 FOR UPDATE",
      [resolved.teacher.id]
    );
    if (student.rows[0]?.role !== 'student' || student.rows[0]?.status !== 'active' ||
        student.rows[0]?.batch !== BATCH || student.rows[0]?.department_id !== DEPARTMENT_ID) {
      throw new Error('Student profile does not match the requested ICT 2022-23 batch.');
    }
    if (teacher.rows[0]?.role !== 'teacher' || teacher.rows[0]?.status !== 'active' ||
        teacher.rows[0]?.department_id !== DEPARTMENT_ID) {
      throw new Error('Teacher profile does not match the requested ICT department.');
    }

    await c.query(
      'INSERT INTO public.enrollments (student_id, course_id) VALUES ($1,$2) ON CONFLICT (student_id, course_id) DO NOTHING',
      [resolved.student.id, COURSE_ID]
    );

    const assignment = await c.query(
      "SELECT teacher_id FROM public.course_assignments WHERE course_id=$1 AND batch=$2 AND role='course_teacher' FOR UPDATE",
      [COURSE_ID, BATCH]
    );
    if (assignment.rows[0] && assignment.rows[0].teacher_id !== resolved.teacher.id) {
      throw new Error('ICT 3205 already has a different Course Teacher for batch 2022-23. Existing assignment was not changed.');
    }

    if (!assignment.rows[0]) {
      await c.query(
        "INSERT INTO public.course_assignments (course_id, batch, teacher_id, role, final_part) VALUES ($1,$2,$3,'course_teacher','A')",
        [COURSE_ID, BATCH, resolved.teacher.id]
      );
      await audit(c, actorId, 'course.assignment.attendance_test_setup', 'course_assignment',
        COURSE_ID + ':' + BATCH, null,
        { course_teacher_id: resolved.teacher.id, course_code: 'ICT 3205', batch: BATCH, final_part: 'A' });
    }

    const sheet = await c.query(
      'SELECT id, status, teacher_status FROM public.result_sheets WHERE course_id=$1 AND batch=$2 FOR UPDATE',
      [COURSE_ID, BATCH]
    );
    if (sheet.rows[0] && (sheet.rows[0].status !== 'draft' || sheet.rows[0].teacher_status !== 'draft')) {
      throw new Error('ICT 3205 result sheet is not in draft status. No existing sheet was modified.');
    }
    await c.query(
      'INSERT INTO public.result_sheets (course_id, batch) VALUES ($1,$2) ON CONFLICT (course_id,batch) DO NOTHING',
      [COURSE_ID, BATCH]
    );
  });

  console.log('\nSETUP COMPLETE');
  console.log('Student enrolled in ICT 3205 — Theory of Computation.');
  console.log('Teacher assigned as Course Teacher for ICT 3205.');
  console.log('Result sheet is available in draft status for the attendance API.');
  console.log('Note: this is an attendance-test assignment only. The result-marking workflow needs a separate Examiner account.');
  console.log('No existing assignment was overwritten.');
}

main()
  .catch((error) => {
    console.error('\nSETUP FAILED:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => {});
  });
