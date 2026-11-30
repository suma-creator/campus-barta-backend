# Local Backend Validation Report — 2026-11-30

## Scope

This report records the Campus Barta backend checks completed against a locally running API at `http://localhost:3000` on 2026-11-30.

**Important provenance note:** These are user-reported local test results from the development session. The exact local Git commit/source tree used by the running server was not captured, so this report does not claim that the tested local code is byte-for-byte identical to this GitHub branch or to `main`.

## Environment and database change

- Backend was started locally with `npm start`.
- `GET /health` returned `ok = true`.
- The following Supabase PostgreSQL schema migration was applied manually to the development database:

```sql
ALTER TABLE public.users
ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
```

- The column was verified to exist as `boolean` with default `false`.
- No credentials, passwords, access tokens, or refresh tokens are recorded here.

## Tests reported as successful

| Check | Result | Evidence recorded |
|---|---|---|
| Admin login | PASS | Login response identified the account role as `admin`. |
| Admin department lookup | PASS | `GET /api/admin/departments` returned the ICT department. |
| Disposable student account creation | PASS | Admin API created a test student account in the ICT, `2022-23` batch. |
| First student login | PASS | Login response identified role `student` and `mustChangePassword = true`. |
| Forced password change | PASS | `POST /api/auth/change-password` succeeded using request field `new_password`. |
| Login after password change | PASS | New-password login succeeded and returned `mustChangePassword = false`. |
| Student blocked from Admin API | PASS | Student bearer token received HTTP `403` from `GET /api/admin/departments`. |

## Not yet validated

- Student-owned results and marksheet endpoints against the live local database.
- Attendance endpoint behavior and its authorization/data scoping.
- Cross-student data isolation using a second disposable test account or a source-level test.
- Automated backend test suite (`npm test`).
- Flutter integration, `flutter analyze`, APK build, and device testing.
- Whether the local API source exactly matches any current GitHub branch.

## Security and data handling

- Test passwords and tokens were intentionally excluded.
- Do not commit `.env`, Supabase service-role keys, JWTs, passwords, or other secrets.
- The disposable test account was created in the development Supabase database. This report does not delete or modify that account.
- The schema change above is a development database change; this document does not represent a production migration or deployment.

## Next steps

1. Capture the local backend branch, commit, and working-tree state.
2. Compare the local source against the intended GitHub feature branch before syncing source files.
3. Review and test student routes, especially results, marksheet, attendance, and per-student scoping.
4. Run automated backend and Flutter checks before considering the relevant pull requests ready to merge.
