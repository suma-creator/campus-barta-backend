
const express = require('express');
const router = express.Router();

const { pool } = require('../db');
const { requireAuth } = require('../auth');
const { ApiError } = require('../errors');

// Admin, Teacher and Student Login
router.post('/login', async (req, res) => {
  const { email, password } = req.body || {};

  if (
    typeof email !== 'string' ||
    typeof password !== 'string' ||
    !email.trim() ||
    !password
  ) {
    throw new ApiError(400, 'Email and password are required');
  }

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
        email: email.trim(),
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
            preferred_language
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
      preferredLanguage: user.preferred_language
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
router.get('/me', requireAuth, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, login_id, name, email, role, status,
            department_id, batch, section, current_semester,
            preferred_language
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
      preferredLanguage: user.preferred_language
    }
  });
});

module.exports = router;
