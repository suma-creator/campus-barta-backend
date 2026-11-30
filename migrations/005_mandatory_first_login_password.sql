-- Force newly provisioned accounts to replace their temporary password.
-- Existing accounts remain usable without an unnecessary password reset.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;
