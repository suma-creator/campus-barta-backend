# Campus Barta backend: result management (vertical slice)

Node.js + Express + Supabase PostgreSQL. Flutter never talks to the database; it only calls this API.

## Run it

```bash
npm install
cp .env.example .env        # fill in DATABASE_URL, DB_SSL, JWT_SECRET (never commit .env)
npm run migrate             # creates tables, scales, row-level security
npm run seed                # 1 dept, batch 2022-23, 10 students, 4 teachers, 1 admin (wipes data; dev only)
npm run token B220102008    # prints a 1-day JWT for testing (real login is Day 2)
npm start
npm test                    # unit tests
RUN_INTEGRATION=1 npm test  # API + access-control tests (needs migrated+seeded DB; re-run `npm run seed` afterwards)
```

## Secrets: what goes where

| Secret | Put it in | Never in |
|---|---|---|
| `DATABASE_URL` (Supabase pooler URI) | `.env`, Render env vars | Flutter, GitHub |
| `JWT_SECRET` (32+ random chars) | `.env`, Render env vars | Flutter, GitHub |
| `API_BASE_URL` (not secret) | Flutter config (`http://10.0.2.2:3000` on emulator, Render URL in production) | n/a |

Rotate any key that was ever pasted in chat, committed, or shown on screen.

## Marks (per course, total 300)

| Component | Marks | Entered by |
|---|---:|---|
| Best 3 of CT-1..CT-4 / Assignment (each out of 20) | 60 | Course teacher |
| Attendance (from records, automatic) | 30 | Course teacher records classes |
| Part A | 105 | Admin-assigned evaluator (Course Teacher or Examiner) |
| Part B | 105 | Admin-assigned evaluator (Course Teacher or Examiner) |

Score out of 100 = total / 3 (249 gives 83.00). Grade and grade point come from the UGC scale on that score.
GPA/CGPA = sum(GP x credit) / sum(credit); F courses are excluded from credits and GPA (curriculum rule).

## API

Teacher / examiner (`/api/sheets`, role teacher, and assigned to the sheet):
`GET /mine`, `GET /:id`, `PUT /:id/marks` (CT1-4 + Course Teacher's assigned Part A or B), `PUT /:id/exam-marks` (Examiner's opposite part; legacy `/part-b` alias retained),
`GET /:id/attendance?class_date=YYYY-MM-DD&class_no=1` (course teacher; load/review one class session), `POST /:id/attendance` (course teacher; save one class session for every enrolled student), `POST /:id/submit` (locks your side).

Admin (`/api/admin`): `GET /assignments`, `POST /assignments` `{course_id, batch, course_teacher_id, course_teacher_final_part: A|B, examiner_id}` (Examiner automatically gets the opposite part), `GET /sheets?status=`, `GET /sheets/:id/preview`, `POST /sheets/:id/publish`,
`POST /sheets/:id/correction` `{component: teacher|examiner|both, reason}`. No route edits marks.

Student (`/api/me`, id always from the JWT):
`GET /attendance` (view-only, course-wise held/present/absent, attendance percentage and marks for the authenticated student), `GET /results` (all semesters, GPA, CGPA), `GET /results/:semester`, `GET /marksheet/:semester` (PDF).

## How the rules are enforced

- Role and account status are re-read from the DB on every request; identity is never taken from the body.
- Admin selects whether the Course Teacher evaluates Part A or Part B; the assigned Examiner automatically evaluates the opposite part.
- The two roles must belong to different active teachers. The database trigger enforces this and permits only one assignment per role for each course+batch.
- Each teacher can read/write only their assigned final part. The Course Teacher additionally manages CT/Assignment and attendance; the Examiner cannot read CT/attendance or the Course Teacher's final part. Attendance rosters include only enrolled users with the student role and the assigned batch.
- An assignment cannot be changed after marks or attendance have been entered, or after either side has been submitted.
- Submitting locks that side (409 on later edits). Only an admin correction reopens it, with a reason, in the audit log.
- Students read only the `results` snapshot written at publish, only for sheets with status `published`.
  During a correction the sheet leaves `published`, so its results disappear until republished.
- Every mark and attendance change, submit, publish and correction goes to the append-only `audit_logs`.
- All tables have row-level security with no policies, so Supabase's public API exposes nothing.
  This backend connects with the table-owner (`postgres`) role, which is not subject to those policies.

## Assumptions to confirm with your supervisor

1. Attendance marks out of 30 are the university table (out of 10) multiplied by 3: 90%+ = 30, 85+ = 27, ... 60+ = 12, below 60 = 0.
   Change them in the `attendance_scale` table, no code change needed.
2. CT/Assignment has 4 slots out of 20; best 3 count; at least 3 must be entered.
3. The 300-mark scheme is applied to every course, including sessionals and the project. The curriculum gives no split for those.
4. Marksheet needs every course of the semester published; the PDF carries a unique serial per student and semester.
5. Passing is not modelled beyond grade F and the 2.20 good-standing warning.

## Not in this slice yet

Real login and password links (Day 2), push notification when results publish (message must not contain marks), Flutter admin assignment screen (backend assignment API is available).
