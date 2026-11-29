const express = require('express');
const router = express.Router();

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

const { pool } = require('../db');
const { requireAuth } = require('../auth');
const { ApiError } = require('../errors');
const {
  issuePasswordLink,
  renderPasswordPage,
  completePasswordLink
} = require('../services/passwordLinkService');

// Admin, Teacher and Student login using university Login ID or email.
router.post('/login', async (req, res) => {
  const identifier = req.body?.identifier ?? req.body?.email;
  const password = req.body?.password;
  if (typeof identifier !== 'string' || typeof password !== 'string' ||
      !identifier.trim() || !password) {
    throw new ApiError(400, 'Login ID/email and password are required');
  }

  const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, '');
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) throw new ApiError(500, 'Authentication configuration is missing');

  const { rows } = await pool.query(
    `SELECT id, login_id, name, email, role, status,
            department_id, batch, section, current_semester,
            preferred_language, must_change_password
       FROM public.users
      WHERE lower(email) = lower($1) OR lower(login_id) = lower($1)
      LIMIT 1`,
    [identifier.trim()]
  );
  const user = rows[0];
  if (!user || user.status !== 'active') {
    throw new ApiError(401, 'Invalid Login ID/email or password');
  }

  const response = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: anonKey },
    body: JSON.stringify({ email: user.email, password })
  });
  const authData = await response.json().catch(() => ({}));
  if (!response.ok || authData.user?.id !== user.id) {
    throw new ApiError(401, 'Invalid Login ID/email or password');
  }

  res.json({
    ok: true,
    access_token: authData.access_token,
    refresh_token: authData.refresh_token,
    token_type: authData.token_type,
    expires_in: authData.expires_in,
    user: {
      id: user.id,
      loginId: user.login_id,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      departmentId: user.department_id,
      batch: user.batch,
      section: user.section,
      currentSemester: user.current_semester,
      preferredLanguage: user.preferred_language,
      mustChangePassword: user.must_change_password === true
    }
  });
});

// Public recovery request. The response does not reveal whether an email exists.
router.post('/forgot-password', async (req, res) => {
  const email = req.body?.email;
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    throw new ApiError(400, 'A valid university email is required');
  }

  const { rows } = await pool.query(
    `SELECT id, email, name FROM public.users
      WHERE lower(email) = lower($1) AND status IN ('active', 'invited')
      LIMIT 1`,
    [email.trim()]
  );
  if (rows[0]) {
    try {
      await issuePasswordLink({
        userId: rows[0].id,
        email: rows[0].email,
        name: rows[0].name,
        purpose: rows[0].status === 'invited' ? 'setup' : 'recovery'
      });
    } catch (error) {
      // Keep the response identical for existing and unknown email addresses.
      console.error('Password recovery email could not be sent:', error.message);
    }
  }

  res.json({
    ok: true,
    message: 'If an active account exists with this email, a password reset link has been sent.'
  });
});

// The email link opens this lightweight password form in the browser.
router.get('/setup-password', async (req, res) => {
  const result = await renderPasswordPage(req.query.token);
  res.set({
    'Cache-Control': 'no-store, no-cache, must-revalidate, private',
    Pragma: 'no-cache',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff'
  });
  res.status(result.status).type('html').send(result.html);
});

// A setup/recovery token is consumed atomically with its successful password update.
router.post('/setup-password', async (req, res) => {
  const { token, password, confirm_password: confirmPassword } = req.body || {};
  if (password !== confirmPassword) {
    const result = await renderPasswordPage(token);
    return res.status(400).type('html').send(
      result.status === 200
        ? result.html.replace('</form>', '<p class="error">Passwords do not match. Please try again.</p></form>')
        : result.html
    );
  }
  try {
    await completePasswordLink({ token, password });
    return res.status(200).type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Password updated</title><body style="font-family:Arial,sans-serif;padding:32px;color:#231f20"><h2>Password updated successfully</h2><p>Your Campus Barta account is now ready. You can return to the Campus Barta app and sign in using your University ID or email.</p></body></html>`);
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    const result = await renderPasswordPage(token);
    return res.status(error.status).type('html').send(
      result.status === 200 ? result.html.replace('</form>', `<p class="error">${escapeHtml(error.message)}</p></form>`) : result.html
    );
  }
});

// Get the currently authenticated user's profile.
router.get('/me', (req, res, next) =>
  requireAuth(req, res, next, { allowPasswordChange: true }), async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, login_id, name, email, role, status,
              department_id, batch, section, current_semester,
              preferred_language, must_change_password
         FROM public.users WHERE id = $1`,
      [req.user.id]
    );
    const user = rows[0];
    if (!user) throw new ApiError(404, 'User profile not found');
    res.json({
      user: {
        id: user.id, loginId: user.login_id, name: user.name, email: user.email,
        role: user.role, status: user.status, departmentId: user.department_id,
        batch: user.batch, section: user.section, currentSemester: user.current_semester,
        preferredLanguage: user.preferred_language,
        mustChangePassword: user.must_change_password === true
      }
    });
  }
);

// Retained for older accounts that still have the first-login password flag.
router.post('/change-password',
  (req, res, next) => requireAuth(req, res, next, { allowPasswordChange: true }),
  async (req, res) => {
    const password = req.body?.new_password;
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      throw new ApiError(400, 'New password must contain 8 to 128 characters');
    }
    const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, '');
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!serviceKey || !supabaseUrl) throw new ApiError(500, 'Password service is not configured');
    const response = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(req.user.id)}`, {
      method: 'PUT',
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });
    if (!response.ok) {
      console.error('Supabase password update failed:', response.status);
      throw new ApiError(502, 'Could not update password. Please try again.');
    }
    await pool.query('UPDATE public.users SET must_change_password = false WHERE id = $1', [req.user.id]);
    res.json({ ok: true, message: 'Password changed successfully. Please continue to Campus Barta.' });
  }
);

module.exports = router;
