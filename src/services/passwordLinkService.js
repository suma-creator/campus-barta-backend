const crypto = require('node:crypto');
const { pool, withTx } = require('../db');
const { ApiError } = require('../errors');

const TOKEN_TTL_MINUTES = 30;

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function setupPage(token, error = '') {
  const safeToken = escapeHtml(token);
  const safeError = escapeHtml(error);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>Campus Barta — Set Password</title>
<style>
body{font-family:Arial,sans-serif;background:#f7f7f7;color:#231f20;margin:0;padding:24px}
main{max-width:420px;margin:8vh auto;background:#fff;padding:28px;border-radius:16px;box-shadow:0 8px 32px #0001}
h1{font-size:24px;margin-top:0}p{color:#666;line-height:1.5}
label{display:block;font-weight:600;margin:18px 0 7px}input{box-sizing:border-box;width:100%;padding:13px;border:1px solid #bbb;border-radius:8px;font-size:16px}
button{width:100%;margin-top:22px;padding:14px;border:0;border-radius:8px;background:#E8A835;color:#231F20;font-weight:700;font-size:16px}
.error{color:#a12626}.hint{font-size:13px}
</style></head><body><main>
<h1>Set your Campus Barta password</h1>
<p>Choose a password with at least 8 characters. This secure link can be used once and expires after 30 minutes.</p>
${safeError ? `<p class="error">${safeError}</p>` : ''}
<form method="post" action="/api/auth/setup-password">
<input type="hidden" name="token" value="${safeToken}">
<label for="password">New password</label><input id="password" name="password" type="password" minlength="8" maxlength="128" autocomplete="new-password" required>
<label for="confirm">Confirm password</label><input id="confirm" name="confirm_password" type="password" minlength="8" maxlength="128" autocomplete="new-password" required>
<p class="hint">Do not share this link or your password with anyone.</p>
<button type="submit">Set password</button>
</form></main></body></html>`;
}

async function sendEmail({ to, name, link, purpose }) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) {
    throw new ApiError(503, 'Email delivery is not configured. Set RESEND_API_KEY and EMAIL_FROM.');
  }

  const subject = purpose === 'setup'
    ? 'Welcome to Campus Barta — Set your password'
    : 'Campus Barta — Reset your password';
  const action = purpose === 'setup' ? 'Set Password' : 'Reset Password';
  const safeName = escapeHtml(name || 'there');
  const safeLink = escapeHtml(link);
  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#231f20;line-height:1.6">
  <div style="max-width:560px;margin:auto;padding:24px">
  <h2 style="color:#231f20">Welcome to Campus Barta</h2>
  <p>Hello ${safeName},</p>
  <p>${purpose === 'setup' ? 'Your university account has been created. Set a password to activate your account.' : 'We received a request to reset your Campus Barta password.'}</p>
  <p><a href="${safeLink}" style="display:inline-block;background:#E8A835;color:#231f20;text-decoration:none;font-weight:bold;padding:13px 22px;border-radius:8px">${action}</a></p>
  <p>This link expires in 30 minutes and can be used only once. If you did not request this, you can ignore this email.</p>
  <p>Campus Barta<br>Chandpur Science and Technology University</p>
  </div></body></html>`;

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ from, to: [to], subject, html })
  });
  if (!response.ok) {
    const details = await response.text().catch(() => '');
    console.error('Password email delivery failed:', response.status, details.slice(0, 500));
    throw new ApiError(502, 'Could not send the password email. Please try again.');
  }
}

async function issuePasswordLink({ userId, email, name, purpose, createdBy = null }) {
  if (!['setup', 'recovery'].includes(purpose)) {
    throw new ApiError(400, 'Invalid password link purpose');
  }
  const baseUrl = process.env.ACCOUNT_SETUP_BASE_URL?.replace(/\/+$/, '');
  if (!baseUrl || !/^https:\/\//i.test(baseUrl)) {
    throw new ApiError(503, 'A valid HTTPS ACCOUNT_SETUP_BASE_URL is required');
  }

  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);

  await withTx(async (client) => {
    await client.query(
      `UPDATE account_setup_tokens
          SET used_at = now()
        WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`,
      [userId, purpose]
    );
    await client.query(
      `INSERT INTO account_setup_tokens
        (user_id, token_hash, purpose, expires_at, created_by)
       VALUES ($1, $2, $3, now() + interval '30 minutes', $4)`,
      [userId, tokenHash, purpose, createdBy]
    );
  });

  const link = `${baseUrl}?token=${encodeURIComponent(token)}`;
  try {
    await sendEmail({ to: email, name, link, purpose });
  } catch (error) {
    await pool.query(
      'UPDATE account_setup_tokens SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL',
      [tokenHash]
    );
    throw error;
  }

  return { expiresInMinutes: TOKEN_TTL_MINUTES };
}

async function renderPasswordPage(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token)) {
    return { status: 400, html: setupPage('', 'This password link is invalid.') };
  }
  const { rows } = await pool.query(
    `SELECT id FROM account_setup_tokens
      WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()`,
    [hashToken(token)]
  );
  if (!rows[0]) {
    return { status: 410, html: setupPage('', 'This link has expired or has already been used. Request a new password email.') };
  }
  return { status: 200, html: setupPage(token) };
}

async function updateSupabasePassword(userId, password) {
  const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    throw new ApiError(500, 'Password service is not configured');
  }

  const response = await fetch(
    `${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`,
    {
      method: 'PUT',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ password, email_confirm: true })
    }
  );
  if (!response.ok) {
    console.error('Supabase password activation failed:', response.status);
    throw new ApiError(502, 'Could not save the password. Please try again.');
  }
}

async function completePasswordLink({ token, password }) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token)) {
    throw new ApiError(400, 'This password link is invalid');
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new ApiError(400, 'Password must contain 8 to 128 characters');
  }

  // Claim and consume the token in a short transaction BEFORE calling Supabase.
  // This guarantees a second request cannot replay the same link, even if the
  // external Auth request succeeds but the application process later crashes.
  const record = await withTx(async (client) => {
    const { rows } = await client.query(
      `SELECT t.id, t.user_id, t.purpose, u.status
         FROM account_setup_tokens t
         JOIN public.users u ON u.id = t.user_id
        WHERE t.token_hash = $1
          AND t.used_at IS NULL
          AND t.expires_at > now()
        FOR UPDATE OF t, u`,
      [hashToken(token)]
    );
    const current = rows[0];
    if (!current) {
      throw new ApiError(410, 'This link has expired or has already been used. Request a new password email.');
    }
    if (current.purpose === 'setup' && current.status !== 'invited') {
      throw new ApiError(410, 'This invitation is no longer valid. Contact the administrator.');
    }
    if (current.purpose === 'recovery' && current.status !== 'active') {
      throw new ApiError(410, 'This account cannot reset its password.');
    }

    const claimed = await client.query(
      `UPDATE account_setup_tokens
          SET used_at = now()
        WHERE id = $1 AND used_at IS NULL
        RETURNING id`,
      [current.id]
    );
    if (!claimed.rows[0]) {
      throw new ApiError(410, 'This password link has already been used. Request a new email.');
    }
    return current;
  });

  // If Supabase is temporarily unavailable, the user can request a fresh link.
  await updateSupabasePassword(record.user_id, password);
  await pool.query(
    `UPDATE public.users
        SET status = CASE WHEN $2 = 'setup' THEN 'active' ELSE status END,
            must_change_password = false
      WHERE id = $1`,
    [record.user_id, record.purpose]
  );
}

module.exports = {
  issuePasswordLink,
  renderPasswordPage,
  completePasswordLink
};
