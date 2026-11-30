
const express = require('express');
const router = express.Router();

const { pool } = require('../db');
const { requireAuth } = require('../auth');
const { ApiError } = require('../errors');

// Admin, Teacher and Student Login
router.post('/login', async (req, res) => {
  const { identifier, email: legacyEmail, password } = req.body || {};
  const loginIdentifier = typeof identifier === 'string' ? identifier.trim() :
    (typeof legacyEmail === 'string' ? legacyEmail.trim() : '');

  if (!loginIdentifier || typeof password !== 'string' || !password) {
    throw new ApiError(400, 'Student ID and password are required');
  }

  // Resolve Student ID or legacy email to the private Supabase Auth email.
  const profile = await pool.query(
    `SELECT email FROM public.users
      WHERE lower(login_id) = lower($1) OR lower(email) = lower($1)
      LIMIT 1`,
    [loginIdentifier]
  );
  const authEmail = profile.rows[0]?.email;
  if (!authEmail) throw new ApiError(401, 'Invalid Student ID or password');

  const supabaseUrl = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !anonKey) {
    throw new ApiError(500, 'Authentication configuration is missing');
  }

  const response = await fetch(
    `${supabaseUrl.replace(/\/$/, '')}/auth/v1/token?grant_type=password`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey
      },
      body: JSON.stringify({
        email: authEmail,
        password
      })
    }
  );

  const authData = await response.json();

  if (!response.ok) {
    throw new ApiError(401, 'Invalid email or password');
  }

  const { rows } = await pool.query(
    `SELECT id, login_id, name, email, role, status,
            department_id, batch, section, current_semester,
            preferred_language, must_change_password
     FROM public.users
     WHERE id = $1`,
    [authData.user.id]
  );

  const user = rows[0];

  if (!user) {
    throw new ApiError(403, 'User profile not found');
  }

  if (user.status !== 'active') {
    throw new ApiError(403, 'Account is not active');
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


// Request Password Reset Email
router.post('/forgot-password', async (req, res) => {
  const { email } = req.body || {};

  if (typeof email !== 'string' || !email.trim()) {
    throw new ApiError(400, 'Email is required');
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  const redirectUrl = process.env.PASSWORD_RESET_REDIRECT_URL;

  if (!supabaseUrl || !anonKey || !redirectUrl) {
    throw new ApiError(500, 'Password reset configuration is missing');
  }

  const response = await fetch(
    `${supabaseUrl.replace(/\/$/, '')}/auth/v1/recover?redirect_to=${encodeURIComponent(redirectUrl)}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey
      },
      body: JSON.stringify({
        email: email.trim()
      })
    }
  );

  if (!response.ok) {
    throw new ApiError(502, 'Unable to send password reset email');
  }

  res.json({
    ok: true,
    message: 'If an account exists with this email, a password reset email has been sent.'
  });
});


// Get the currently authenticated user's profile
router.get('/me', (req, res, next) => requireAuth(req, res, next, { allowPasswordChange: true }), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, login_id, name, email, role, status,
            department_id, batch, section, current_semester,
            preferred_language, must_change_password
     FROM public.users
     WHERE id = $1`,
    [req.user.id]
  );

  const user = rows[0];

  if (!user) {
    throw new ApiError(404, 'User profile not found');
  }

  res.json({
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


// Change the temporary password. This is the only authenticated write available before the change.
router.post('/change-password',
  (req, res, next) => requireAuth(req, res, next, { allowPasswordChange: true }),
  async (req, res) => {
    const password = req.body?.new_password;
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      throw new ApiError(400, 'New password must contain 8 to 128 characters');
    }
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const supabaseUrl = process.env.SUPABASE_URL?.replace(/\\/+$/, '');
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
