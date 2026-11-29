# Campus Barta backend

Node.js + Express + Supabase PostgreSQL. Flutter communicates with the backend API.

## Run it

```bash
npm install
cp .env.example .env
npm run migrate
npm start
npm test
```

Never commit `.env`. Do not run `npm run seed` against production; the seed script is destructive.

## Required environment

| Variable | Purpose |
|---|---|
| `DATABASE_URL`, `DB_SSL` | PostgreSQL connection |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Supabase Auth verification and password login |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Admin Auth operations; never expose to Flutter |
| `RESEND_API_KEY` | Sends account invitation and recovery emails |
| `EMAIL_FROM` | Sender address verified in Resend |
| `ACCOUNT_SETUP_BASE_URL` | HTTPS URL ending in `/api/auth/setup-password` |

## Account invitation and password security

- Admin creates a Student/Teacher account without supplying a password.
- New accounts remain `invited`; Login ID/email authentication is denied until activation.
- Backend creates a cryptographically random, one-time token and stores only its SHA-256 hash.
- Invitation and recovery links expire after 30 minutes. A successful password update consumes the token in the same database transaction; concurrent reuse is rejected.
- The recipient sets their password on the HTTPS setup page. Successful invitation activates the account.
- Forgot Password issues the same type of one-time, 30-minute link.
- Resend must be configured with a verified sender domain. Set all variables above in local environment and Render environment settings before testing email delivery.

## Apply the new migration

The new migration is `migrations/011_account_setup_tokens.sql`. It creates token storage only. Review it and obtain explicit approval before applying it to the Production database.

## Login API

`POST /api/auth/login` accepts either `identifier` (Login ID or university email) or the legacy `email` field, plus `password`.

## API modules

Admin: `/api/admin`; Teacher: `/api/sheets`; Student: `/api/me`.
