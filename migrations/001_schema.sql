-- Campus Barta: result management schema
create extension if not exists pgcrypto;

create type user_role        as enum ('student','teacher','admin');
create type account_status   as enum ('invited','active','disabled');
create type sheet_status     as enum ('draft','submitted','published','correction');
create type component_status as enum ('draft','submitted');
create type assignment_role  as enum ('course_teacher','examiner');

create table departments (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  name_bn text
);

create table users (
  id uuid primary key default gen_random_uuid(),
  login_id text not null unique,
  email text not null unique,
  name text not null,
  role user_role not null,
  status account_status not null default 'invited',
  password_hash text,
  token_version int not null default 0,
  department_id uuid references departments(id),
  batch text,
  section text,
  current_semester int,
  preferred_language text not null default 'en',
  created_at timestamptz not null default now()
);

create table courses (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references departments(id),
  code text not null unique,
  title text not null,
  course_type text not null check (course_type in ('theory','sessional')),
  credit numeric(4,2) not null check (credit > 0),
  semester_no int not null check (semester_no between 1 and 8)
);

create table enrollments (
  student_id uuid not null references users(id) on delete cascade,
  course_id uuid not null references courses(id),
  primary key (student_id, course_id)
);

-- Who may do what on a course for a batch: the course teacher (CT/assignment, Part A,
-- attendance) and the examiner (Part B only). One of each per course+batch.
create table course_assignments (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references courses(id),
  batch text not null,
  teacher_id uuid not null references users(id),
  role assignment_role not null,
  unique (course_id, batch, role)
);

create function check_course_assignment() returns trigger language plpgsql as $$
begin
  if (select role from users where id = new.teacher_id) <> 'teacher' then
    raise exception 'Only users with the teacher role can be assigned';
  end if;
  if exists (select 1 from course_assignments
             where course_id = new.course_id and batch = new.batch
               and teacher_id = new.teacher_id and role <> new.role and id <> new.id) then
    raise exception 'The same teacher cannot be both course teacher and examiner for a course';
  end if;
  return new;
end $$;
create trigger trg_check_course_assignment before insert or update on course_assignments
  for each row execute function check_course_assignment();

-- One sheet per course+batch. Each component (teacher side / examiner side) is locked on submit.
create table result_sheets (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references courses(id),
  batch text not null,
  status sheet_status not null default 'draft',
  teacher_status component_status not null default 'draft',
  examiner_status component_status not null default 'draft',
  teacher_submitted_at timestamptz,
  examiner_submitted_at timestamptz,
  published_at timestamptz,
  published_by uuid references users(id),
  correction_reason text,
  correction_by uuid references users(id),
  correction_at timestamptz,
  created_at timestamptz not null default now(),
  unique (course_id, batch)
);

create table marks (
  sheet_id uuid not null references result_sheets(id) on delete cascade,
  student_id uuid not null references users(id),
  ct1 numeric(5,2) check (ct1 between 0 and 20),
  ct2 numeric(5,2) check (ct2 between 0 and 20),
  ct3 numeric(5,2) check (ct3 between 0 and 20),
  ct4 numeric(5,2) check (ct4 between 0 and 20),
  part_a numeric(5,2) check (part_a between 0 and 105),
  part_b numeric(5,2) check (part_b between 0 and 105),
  updated_at timestamptz not null default now(),
  primary key (sheet_id, student_id)
);

create table attendance_records (
  id bigserial primary key,
  sheet_id uuid not null references result_sheets(id) on delete cascade,
  class_date date not null,
  class_no smallint not null default 1 check (class_no between 1 and 4),
  student_id uuid not null references users(id),
  present boolean not null,
  recorded_by uuid not null references users(id),
  recorded_at timestamptz not null default now(),
  unique (sheet_id, class_date, class_no, student_id)
);
create index attendance_sheet_student_idx on attendance_records (sheet_id, student_id);

create table grading_scale (
  min_score numeric(5,2) primary key,
  grade text not null,
  grade_point numeric(3,2) not null
);

-- Attendance marks are out of 30.
create table attendance_scale (
  min_percent numeric(5,2) primary key,
  marks numeric(5,2) not null
);

-- Snapshot written only when the administrator publishes. Students read ONLY this table,
-- and only while the sheet is in 'published' status.
create table results (
  sheet_id uuid not null references result_sheets(id) on delete cascade,
  student_id uuid not null references users(id),
  course_id uuid not null references courses(id),
  attendance_held int not null,
  attendance_present int not null,
  attendance_percent numeric(5,2) not null,
  attendance_marks numeric(5,2) not null,
  ct_best3 numeric(5,2) not null,
  part_a numeric(5,2) not null,
  part_b numeric(5,2) not null,
  total_300 numeric(6,2) not null,
  score_100 numeric(5,2) not null,
  grade text not null,
  grade_point numeric(3,2) not null,
  published_at timestamptz not null default now(),
  primary key (sheet_id, student_id)
);
create index results_student_idx on results (student_id);

create sequence marksheet_serial_seq;
create table marksheets (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references users(id),
  semester_no int not null,
  serial text not null unique,
  generated_at timestamptz not null default now(),
  unique (student_id, semester_no)
);

create table audit_logs (
  id bigserial primary key,
  actor_id uuid references users(id),
  action text not null,
  entity text not null,
  entity_id text,
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz not null default now()
);
create function audit_logs_append_only() returns trigger language plpgsql as $$
begin raise exception 'audit_logs is append-only'; end $$;
create trigger trg_audit_logs_append_only before update or delete on audit_logs
  for each row execute function audit_logs_append_only();
