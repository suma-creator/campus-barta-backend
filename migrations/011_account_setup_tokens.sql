-- One-time password setup/recovery links. Raw tokens are never stored.
CREATE TABLE account_setup_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash char(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  purpose text NOT NULL CHECK (purpose IN ('setup', 'recovery')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (used_at IS NULL OR used_at >= created_at)
);

CREATE INDEX account_setup_tokens_user_purpose_idx
  ON account_setup_tokens (user_id, purpose, created_at DESC);

-- At most one unused setup/recovery link may exist for a user and purpose.
-- This also closes the race between simultaneous reset requests.
CREATE UNIQUE INDEX IF NOT EXISTS account_setup_tokens_one_unused_idx
  ON account_setup_tokens (user_id, purpose)
  WHERE used_at IS NULL;

CREATE INDEX account_setup_tokens_expiry_idx
  ON account_setup_tokens (expires_at)
  WHERE used_at IS NULL;


-- Enforce case-insensitive uniqueness even when two administrators create
-- accounts concurrently with different letter casing.
CREATE UNIQUE INDEX IF NOT EXISTS users_login_id_lower_uidx
  ON public.users (lower(login_id));
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_uidx
  ON public.users (lower(email));

-- Password setup tokens are server-only. The backend connects with its
-- server-side database credentials; client roles must never access this table.
ALTER TABLE account_setup_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE account_setup_tokens FROM PUBLIC, anon, authenticated;
