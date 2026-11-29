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
      where ct.role='course_teacher' and ct.batch='2022-23' and c.department_id=(select id from departments where code='ICT')
      order by c.code, ct.batch`);
  res.json({ assignments: rows });
});

router.post('/assignments', async (req, res) => {
  const { course_id, batch, course_teacher_id, course_teacher_final_part, examiner_id } = req.body || {};
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (![course_id, course_teacher_id, examiner_id].every((v) => typeof v === 'string' && uuid.test(v))) {
    throw new ApiError(400, 'course_id, course_teacher_id and examiner_id must be valid UUIDs');
  }
  if (batch !== '2022-23') throw new ApiError(400, 'এই পর্যায়ে শুধু 2022-23 Batch-এর assignment করা যাবে');
  if (!['A', 'B'].includes(course_teacher_final_part)) throw new ApiError(400, 'course_teacher_final_part must be A or B');
  if (course_teacher_id === examiner_id) throw new ApiError(400, 'Course Teacher and Examiner must be two different teachers');

  const result = await withTx(async (c) => {
    const course = await c.query("select c.id, c.department_id from courses c join departments d on d.id=c.department_id where c.id=$1 and d.code='ICT'", [course_id]);
    if (!course.rows[0]) throw new ApiError(404, 'Course not found');
    const teachers = await c.query("select id from users where id = any($1::uuid[]) and role='teacher' and status='active' and department_id=$2", [[course_teacher_id, examiner_id], course.rows[0]?.department_id]);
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
      where s.batch='2022-23' and c.department_id=(select id from departments where code='ICT')
        and ($1::sheet_status is null or s.status = $1::sheet_status) order by c.semester_no, c.code`, [status || null]);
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

// Read-only setup data for the Admin account-creation form.
router.get('/departments', async (req, res) => {
  const { rows } = await pool.query("select id, code, name from departments where code='ICT' order by code");
  res.json({ departments: rows });
});

router.get('/users/teachers', async (req, res) => {
  const { rows } = await pool.query(
    `select id, login_id, name, email
       from users
      where role='teacher' and status='active'
        and department_id=(select id from departments where code='ICT')
      order by name, login_id`
  );
  res.json({ teachers: rows });
});

router.get('/users/students', async (req, res) => {
  const batch = req.query.batch;
  if (batch !== '2022-23') {
    throw new ApiError(400, 'এই পর্যায়ে শুধু 2022-23 Batch-এর Student list পাওয়া যাবে');
  }
  const { rows } = await pool.query(
    `select id, login_id, name, email, batch
       from users
      where role='student' and status='active' and batch='2022-23'
        and department_id=(select id from departments where code='ICT')
      order by login_id`,
    []
  );
  res.json({ students: rows });
});

router.get('/courses', async (req, res) => {
  const departmentId = req.query.department_id;
  if (typeof departmentId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(departmentId)) {
    throw new ApiError(400, 'A valid department_id is required');
  }
  const semester = req.query.semester_no == null ? null : Number(req.query.semester_no);
  if (semester !== null && (!Number.isInteger(semester) || semester < 1 || semester > 8)) {
    throw new ApiError(400, 'semester_no must be between 1 and 8');
  }
  const includeInactive = req.query.include_inactive === 'true';
  const { rows } = await pool.query(
    `select id, code, title, course_type, credit, semester_no, is_active
       from courses
      where department_id=$1 and department_id=(select id from departments where code='ICT') and ($2::int is null or semester_no=$2)
        and ($3::boolean or is_active=true)
      order by semester_no, code`,
    [departmentId, semester, includeInactive]
  );
  res.json({ courses: rows });
});

const COURSE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function validateCourse(body) {
  const department_id = typeof body.department_id === 'string' ? body.department_id.trim() : '';
  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const course_type = body.course_type;
  const credit = Number(body.credit);
  const semester_no = Number(body.semester_no);
  if (!COURSE_UUID.test(department_id)) throw new ApiError(400, 'A valid department_id is required');
  if (!code || code.length > 30) throw new ApiError(400, 'Course code is required (maximum 30 characters)');
  if (!title || title.length > 200) throw new ApiError(400, 'Course title is required (maximum 200 characters)');
  if (!['theory', 'sessional'].includes(course_type)) throw new ApiError(400, 'course_type must be theory or sessional');
  if (!Number.isFinite(credit) || credit <= 0 || credit > 10) throw new ApiError(400, 'credit must be greater than 0 and at most 10');
  if (!Number.isInteger(semester_no) || semester_no < 1 || semester_no > 8) throw new ApiError(400, 'semester_no must be between 1 and 8');
  return { department_id, code, title, course_type, credit, semester_no };
}

router.post('/courses', async (req, res) => {
  const course = validateCourse(req.body || {});
  const dept = await pool.query("select id from departments where id=$1 and code='ICT'", [course.department_id]);
  if (!dept.rows[0]) throw new ApiError(400, 'শুধু ICT Department-এর Course যোগ করা যাবে');
  const created = await withTx(async (c) => {
    const { rows } = await c.query(
      `insert into courses (department_id, code, title, course_type, credit, semester_no)
       values ($1,$2,$3,$4,$5,$6)
       returning id, department_id, code, title, course_type, credit, semester_no, is_active`,
      [course.department_id, course.code, course.title, course.course_type, course.credit, course.semester_no]
    );
    await audit(c, req.user.id, 'course.create', 'course', rows[0].id, null, rows[0]);
    return rows[0];
  });
  res.status(201).json({ ok: true, course: created });
});

router.post('/courses/:id/update', async (req, res) => {
  if (!COURSE_UUID.test(req.params.id)) throw new ApiError(400, 'Invalid course ID');
  const course = validateCourse(req.body || {});
  const dept = await pool.query("select id from departments where id=$1 and code='ICT'", [course.department_id]);
  if (!dept.rows[0]) throw new ApiError(400, 'শুধু ICT Department-এর Course update করা যাবে');
  const updated = await withTx(async (c) => {
    const previous = await c.query('select * from courses where id=$1 for update', [req.params.id]);
    if (!previous.rows[0]) throw new ApiError(404, 'Course not found');
    const { rows } = await c.query(
      `update courses set department_id=$2, code=$3, title=$4, course_type=$5, credit=$6, semester_no=$7
        where id=$1
        returning id, department_id, code, title, course_type, credit, semester_no, is_active`,
      [req.params.id, course.department_id, course.code, course.title, course.course_type, course.credit, course.semester_no]
    );
    await audit(c, req.user.id, 'course.update', 'course', req.params.id, previous.rows[0], rows[0]);
    return rows[0];
  });
  res.json({ ok: true, course: updated });
});

router.post('/courses/:id/deactivate', async (req, res) => {
  if (!COURSE_UUID.test(req.params.id)) throw new ApiError(400, 'Invalid course ID');
  const changed = await withTx(async (c) => {
    const previous = await c.query('select * from courses where id=$1 for update', [req.params.id]);
    if (!previous.rows[0]) throw new ApiError(404, 'Course not found');
    const { rows } = await c.query(
      'update courses set is_active=false where id=$1 returning id, code, is_active', [req.params.id]
    );
    await audit(c, req.user.id, 'course.deactivate', 'course', req.params.id, previous.rows[0], rows[0]);
    return rows[0];
  });
  res.json({ ok: true, course: changed });
});

// Enroll a student in selected courses. Only an administrator can change enrollment.
router.post('/users/:id/enrollments', async (req, res) => {
  const studentId = req.params.id;
  const courseIds = req.body && req.body.course_ids;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(studentId)) throw new ApiError(400, 'Invalid student ID');
  if (!Array.isArray(courseIds) || courseIds.some((id) => typeof id !== 'string' || !uuid.test(id)) || new Set(courseIds).size !== courseIds.length) {
    throw new ApiError(400, 'course_ids must be an array of unique course UUIDs');
  }
  const student = await pool.query("select id, department_id from users where id=$1 and role='student' and status in ('invited','active') and batch='2022-23' and department_id=(select id from departments where code='ICT')", [studentId]);
  if (!student.rows[0]) throw new ApiError(404, 'Student account not found');
  if (courseIds.length) {
    const courses = await pool.query(
      "select id from courses where id = any($1::uuid[]) and department_id=$2 and is_active=true and department_id=(select id from departments where code='ICT')", 
      [courseIds, student.rows[0].department_id]
    );
    if (courses.rows.length !== courseIds.length) throw new ApiError(400, 'One or more courses do not belong to the student department');
    await withTx(async (c) => {
      for (const courseId of courseIds) {
        await c.query('insert into enrollments (student_id, course_id) values ($1,$2) on conflict do nothing', [studentId, courseId]);
      }
      await audit(c, req.user.id, 'student.enrollments.update', 'user', studentId, null, { course_ids: courseIds });
    });
  }
  res.json({ ok: true, enrolled_courses: courseIds.length });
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


const ROUTINE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function validateRoutine(body) {
  const course_id = typeof body.course_id === 'string' ? body.course_id.trim() : '';
  const batch = typeof body.batch === 'string' ? body.batch.trim() : '';
  const semester_no = Number(body.semester_no);
  const weekday = Number(body.weekday);
  const start_time = typeof body.start_time === 'string' ? body.start_time : '';
  const end_time = typeof body.end_time === 'string' ? body.end_time : '';
  const room = typeof body.room === 'string' ? body.room.trim() : null;
  const teacher_id = body.teacher_id == null || body.teacher_id === '' ? null : body.teacher_id;
  if (!ROUTINE_UUID.test(course_id)) throw new ApiError(400, 'A valid course_id is required');
  if (batch !== '2022-23') throw new ApiError(400, 'এই পর্যায়ে শুধু 2022-23 Batch-এর routine তৈরি করা যাবে');
  if (!Number.isInteger(semester_no) || semester_no < 1 || semester_no > 8) throw new ApiError(400, 'semester_no must be between 1 and 8');
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) throw new ApiError(400, 'weekday must be between 1 and 7');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start_time) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end_time) || start_time >= end_time) {
    throw new ApiError(400, 'Valid start_time and end_time are required; end_time must be later');
  }
  if (teacher_id !== null && !ROUTINE_UUID.test(teacher_id)) throw new ApiError(400, 'Invalid teacher_id');
  if (room && room.length > 80) throw new ApiError(400, 'room must be 80 characters or fewer');
  return { course_id, batch, semester_no, weekday, start_time, end_time, room, teacher_id };
}

async function ensureNoRoutineConflict(db, routine, ignoreId = null) {
  // Serialize routine writes for the same weekday to avoid concurrent double-booking.
  await db.query('select pg_advisory_xact_lock($1, $2)', [202223, routine.weekday]);
  const { rows } = await db.query(
    `select r.id, r.batch, r.semester_no, r.weekday, r.start_time, r.end_time,
            r.room, r.teacher_id, c.code as course_code
       from class_routines r
       join courses c on c.id=r.course_id
      where r.weekday=$1
        and r.start_time < $2::time
        and r.end_time > $3::time
        and ($4::uuid is null or r.id <> $4::uuid)
        and (
          (r.batch=$5 and r.semester_no=$6)
          or ($7::uuid is not null and r.teacher_id=$7::uuid)
          or ($8::text is not null and lower(trim(r.room))=lower(trim($8::text)))
        )
      limit 1`,
    [routine.weekday, routine.end_time, routine.start_time, ignoreId,
      routine.batch, routine.semester_no, routine.teacher_id, routine.room]
  );
  if (!rows[0]) return;
  const conflict = rows[0];
  if (conflict.batch === routine.batch && conflict.semester_no === routine.semester_no) {
    throw new ApiError(409, `Student timetable conflict: ${conflict.course_code} already occupies this time for Batch ${conflict.batch}, Semester ${conflict.semester_no}`);
  }
  if (routine.teacher_id && conflict.teacher_id === routine.teacher_id) {
    throw new ApiError(409, `Teacher timetable conflict: the selected teacher is already assigned to ${conflict.course_code} at this time`);
  }
  throw new ApiError(409, `Room conflict: ${conflict.room} is already booked for ${conflict.course_code} at this time`);
}

async function ensureRoutineReferences(db, routine) {
  const course = await db.query(
    "select id from courses where id=$1 and semester_no=$2 and department_id=(select id from departments where code='ICT')",
    [routine.course_id, routine.semester_no]
  );
  if (!course.rows[0]) throw new ApiError(400, 'Course must belong to ICT and match the selected semester');
  if (routine.teacher_id) {
    const assigned = await db.query(
      "select 1 from course_assignments where course_id=$1 and batch=$2 and teacher_id=$3 and role='course_teacher'",
      [routine.course_id, routine.batch, routine.teacher_id]
    );
    if (!assigned.rows[0]) throw new ApiError(400, 'Selected teacher must be the assigned Course Teacher for this course and batch');
  }
}

// Admin manages weekly routine entries for the approved ICT 2022-23 scope.
router.get('/routine', async (req, res) => {
  const batch = req.query.batch || '2022-23';
  const semester = req.query.semester_no == null ? null : Number(req.query.semester_no);
  if (batch !== '2022-23') throw new ApiError(400, 'Only the 2022-23 batch is currently supported');
  if (semester !== null && (!Number.isInteger(semester) || semester < 1 || semester > 8)) throw new ApiError(400, 'semester_no must be between 1 and 8');
  const { rows } = await pool.query(
    `select r.id, r.course_id, c.code, c.title, r.batch, r.semester_no,
            r.weekday, to_char(r.start_time, 'HH24:MI') as start_time,
            to_char(r.end_time, 'HH24:MI') as end_time, r.room,
            r.teacher_id, u.name as teacher_name
       from class_routines r join courses c on c.id=r.course_id
       left join users u on u.id=r.teacher_id
      where r.batch=$1 and ($2::int is null or r.semester_no=$2)
      order by r.semester_no, r.weekday, r.start_time`,
    [batch, semester]
  );
  res.json({ routines: rows });
});

router.post('/routine', async (req, res) => {
  const routine = validateRoutine(req.body || {});
  await ensureRoutineReferences(pool, routine);
  const created = await withTx(async (c) => {
    await ensureNoRoutineConflict(c, routine);
    const { rows } = await c.query(
      `insert into class_routines
        (course_id,batch,semester_no,weekday,start_time,end_time,room,teacher_id,created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       returning id,course_id,batch,semester_no,weekday,start_time,end_time,room,teacher_id`,
      [routine.course_id,routine.batch,routine.semester_no,routine.weekday,routine.start_time,routine.end_time,routine.room,routine.teacher_id,req.user.id]
    );
    await audit(c, req.user.id, 'routine.create', 'class_routine', rows[0].id, null, rows[0]);
    return rows[0];
  });
  res.status(201).json({ ok: true, routine: created });
});

router.post('/routine/:id/update', async (req, res) => {
  if (!ROUTINE_UUID.test(req.params.id)) throw new ApiError(400, 'Invalid routine ID');
  const routine = validateRoutine(req.body || {});
  await ensureRoutineReferences(pool, routine);
  const updated = await withTx(async (c) => {
    const previous = await c.query('select * from class_routines where id=$1 for update', [req.params.id]);
    if (!previous.rows[0]) throw new ApiError(404, 'Routine entry not found');
    await ensureNoRoutineConflict(c, routine, req.params.id);
    const { rows } = await c.query(
      `update class_routines set course_id=$2,batch=$3,semester_no=$4,weekday=$5,
        start_time=$6,end_time=$7,room=$8,teacher_id=$9,updated_at=now()
       where id=$1
       returning id,course_id,batch,semester_no,weekday,start_time,end_time,room,teacher_id`,
      [req.params.id,routine.course_id,routine.batch,routine.semester_no,routine.weekday,routine.start_time,routine.end_time,routine.room,routine.teacher_id]
    );
    await audit(c, req.user.id, 'routine.update', 'class_routine', req.params.id, previous.rows[0], rows[0]);
    return rows[0];
  });
  res.json({ ok: true, routine: updated });
});

router.post('/routine/:id/delete', async (req, res) => {
  if (!ROUTINE_UUID.test(req.params.id)) throw new ApiError(400, 'Invalid routine ID');
  await withTx(async (c) => {
    const previous = await c.query('delete from class_routines where id=$1 returning *', [req.params.id]);
    if (!previous.rows[0]) throw new ApiError(404, 'Routine entry not found');
    await audit(c, req.user.id, 'routine.delete', 'class_routine', req.params.id, previous.rows[0], null);
  });
  res.json({ ok: true });
});

 
// Academic calendar management. Events may be university-wide or targeted to ICT / batch.
const EVENT_TYPES = ['semester', 'holiday', 'exam', 'registration', 'result', 'club', 'general'];
function validateEvent(body) {
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : null;
  const event_type = body.event_type;
  const starts_at = body.starts_at;
  const ends_at = body.ends_at || null;
  const batch = body.batch || null;
  const section = body.section || null;
  const department_id = body.department_id || null;
  if (!title || title.length > 180) throw new ApiError(400, 'Event title is required (maximum 180 characters)');
  if (!EVENT_TYPES.includes(event_type)) throw new ApiError(400, 'Invalid event_type');
  if (!starts_at || Number.isNaN(Date.parse(starts_at))) throw new ApiError(400, 'A valid starts_at date is required');
  if (ends_at && (Number.isNaN(Date.parse(ends_at)) || Date.parse(ends_at) < Date.parse(starts_at))) throw new ApiError(400, 'ends_at must be a valid date after starts_at');
  if (batch !== null && batch !== '2022-23') throw new ApiError(400, 'Only 2022-23 batch targeting is currently supported');
  if (section !== null && (typeof section !== 'string' || section.trim().length > 30)) throw new ApiError(400, 'Invalid section');
  if (department_id !== null && !COURSE_UUID.test(department_id)) throw new ApiError(400, 'Invalid department_id');
  return { title, description, event_type, starts_at, ends_at, batch, section, department_id };
}
router.get('/calendar', async (req, res) => {
  const { rows } = await pool.query(
    `select e.*, d.code as department_code
       from academic_events e left join departments d on d.id=e.department_id
      where (e.batch is null or e.batch='2022-23')
      order by e.starts_at`);
  res.json({ events: rows });
});
router.post('/calendar', async (req, res) => {
  const event = validateEvent(req.body || {});
  if (event.department_id) {
    const d = await pool.query("select id from departments where id=$1 and code='ICT'", [event.department_id]);
    if (!d.rows[0]) throw new ApiError(400, 'Only the ICT department is currently supported');
  }
  const created = await withTx(async (c) => {
    const { rows } = await c.query(
      `insert into academic_events (title,description,event_type,starts_at,ends_at,department_id,batch,section,created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
      [event.title,event.description,event.event_type,event.starts_at,event.ends_at,event.department_id,event.batch,event.section,req.user.id]);
    await audit(c, req.user.id, 'calendar.create', 'academic_event', rows[0].id, null, rows[0]);
    return rows[0];
  });
  res.status(201).json({ ok: true, event: created });
});
router.post('/calendar/:id/update', async (req, res) => {
  if (!COURSE_UUID.test(req.params.id)) throw new ApiError(400, 'Invalid event ID');
  const event = validateEvent(req.body || {});
  if (event.department_id) {
    const d = await pool.query("select id from departments where id=$1 and code='ICT'", [event.department_id]);
    if (!d.rows[0]) throw new ApiError(400, 'Only the ICT department is currently supported');
  }
  const updated = await withTx(async (c) => {
    const previous = await c.query('select * from academic_events where id=$1 for update', [req.params.id]);
    if (!previous.rows[0]) throw new ApiError(404, 'Event not found');
    const { rows } = await c.query(
      `update academic_events set title=$2,description=$3,event_type=$4,starts_at=$5,ends_at=$6,
       department_id=$7,batch=$8,section=$9,updated_at=now() where id=$1 returning *`,
      [req.params.id,event.title,event.description,event.event_type,event.starts_at,event.ends_at,event.department_id,event.batch,event.section]);
    await audit(c, req.user.id, 'calendar.update', 'academic_event', req.params.id, previous.rows[0], rows[0]);
    return rows[0];
  });
  res.json({ ok: true, event: updated });
});
router.post('/calendar/:id/delete', async (req, res) => {
  if (!COURSE_UUID.test(req.params.id)) throw new ApiError(400, 'Invalid event ID');
  await withTx(async (c) => {
    const previous = await c.query('delete from academic_events where id=$1 returning *', [req.params.id]);
    if (!previous.rows[0]) throw new ApiError(404, 'Event not found');
    await audit(c, req.user.id, 'calendar.delete', 'academic_event', req.params.id, previous.rows[0], null);
  });
  res.json({ ok: true });
});


const ROUTINE_CHANGE_TYPES = ['cancelled', 'rescheduled', 'room_changed'];
function validateRoutineChange(body) {
  const routine_id = typeof body.routine_id === 'string' ? body.routine_id.trim() : '';
  const class_date = typeof body.class_date === 'string' ? body.class_date.trim() : '';
  const change_type = body.change_type;
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const new_start_time = body.new_start_time || null;
  const new_end_time = body.new_end_time || null;
  const new_room = typeof body.new_room === 'string' ? body.new_room.trim() : null;
  if (!ROUTINE_UUID.test(routine_id)) throw new ApiError(400, 'A valid routine_id is required');
  const parsedDate = new Date(`${class_date}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(class_date) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== class_date) {
    throw new ApiError(400, 'class_date must use YYYY-MM-DD');
  }
  if (!ROUTINE_CHANGE_TYPES.includes(change_type)) throw new ApiError(400, 'Invalid change_type');
  if (!message || message.length > 500) throw new ApiError(400, 'A message is required (maximum 500 characters)');
  if (change_type === 'rescheduled') {
    if (typeof new_start_time !== 'string' || typeof new_end_time !== 'string' ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(new_start_time) ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(new_end_time) || new_start_time >= new_end_time) {
      throw new ApiError(400, 'A valid new_start_time and new_end_time are required for rescheduling');
    }
  } else if (new_start_time || new_end_time) {
    throw new ApiError(400, 'New time is only allowed for rescheduled classes');
  }
  if (change_type === 'room_changed' && !new_room) throw new ApiError(400, 'new_room is required for a room change');
  if (new_room && new_room.length > 80) throw new ApiError(400, 'new_room must be 80 characters or fewer');
  return { routine_id, class_date, change_type, message, new_start_time, new_end_time, new_room };
}

router.get('/routine-changes', async (req, res) => {
  const { rows } = await pool.query(
    `select ch.id, ch.routine_id, ch.class_date, ch.change_type, ch.new_start_time,
            ch.new_end_time, ch.new_room, ch.message, r.batch, r.semester_no, r.weekday,
            to_char(r.start_time, 'HH24:MI') as start_time,
            to_char(r.end_time, 'HH24:MI') as end_time, r.room as original_room,
            c.code, c.title
       from class_routine_changes ch
       join class_routines r on r.id=ch.routine_id
       join courses c on c.id=r.course_id
      where r.batch='2022-23'
      order by ch.class_date, r.start_time`);
  res.json({ changes: rows });
});

router.post('/routine-changes', async (req, res) => {
  const change = validateRoutineChange(req.body || {});
  const routine = await pool.query(
    "select r.id from class_routines r join courses c on c.id=r.course_id join departments d on d.id=c.department_id where r.id=$1 and r.batch='2022-23' and d.code='ICT'",
    [change.routine_id]);
  if (!routine.rows[0]) throw new ApiError(404, 'ICT 2022-23 routine entry not found');
  const created = await withTx(async (c) => {
    const { rows } = await c.query(
      `insert into class_routine_changes
        (routine_id,class_date,change_type,new_start_time,new_end_time,new_room,message,created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
      [change.routine_id,change.class_date,change.change_type,change.new_start_time,change.new_end_time,change.new_room,change.message,req.user.id]);
    await audit(c, req.user.id, 'routine.change.create', 'class_routine_change', rows[0].id, null, rows[0]);
    return rows[0];
  });
  res.status(201).json({ ok: true, change: created });
});

router.post('/routine-changes/:id/update', async (req, res) => {
  if (!ROUTINE_UUID.test(req.params.id)) throw new ApiError(400, 'Invalid routine change ID');
  const change = validateRoutineChange(req.body || {});
  const updated = await withTx(async (c) => {
    const previous = await c.query('select * from class_routine_changes where id=$1 for update', [req.params.id]);
    if (!previous.rows[0]) throw new ApiError(404, 'Routine change not found');
    const routine = await c.query(
      "select r.id from class_routines r join courses c on c.id=r.course_id join departments d on d.id=c.department_id where r.id=$1 and r.batch='2022-23' and d.code='ICT'",
      [change.routine_id]);
    if (!routine.rows[0]) throw new ApiError(404, 'ICT 2022-23 routine entry not found');
    const { rows } = await c.query(
      `update class_routine_changes set routine_id=$2,class_date=$3,change_type=$4,
        new_start_time=$5,new_end_time=$6,new_room=$7,message=$8,updated_at=now()
       where id=$1 returning *`,
      [req.params.id,change.routine_id,change.class_date,change.change_type,change.new_start_time,change.new_end_time,change.new_room,change.message]);
    await audit(c, req.user.id, 'routine.change.update', 'class_routine_change', req.params.id, previous.rows[0], rows[0]);
    return rows[0];
  });
  res.json({ ok: true, change: updated });
});

router.post('/routine-changes/:id/delete', async (req, res) => {
  if (!ROUTINE_UUID.test(req.params.id)) throw new ApiError(400, 'Invalid routine change ID');
  await withTx(async (c) => {
    const { rows } = await c.query('delete from class_routine_changes where id=$1 returning *', [req.params.id]);
    if (!rows[0]) throw new ApiError(404, 'Routine change not found');
    await audit(c, req.user.id, 'routine.change.delete', 'class_routine_change', req.params.id, rows[0], null);
  });
  res.json({ ok: true });
});


module.exports = router;
