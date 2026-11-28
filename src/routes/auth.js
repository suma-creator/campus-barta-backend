const express = require('express');
const router = express.Router();
const { pool } = require('../db');
const { requireAuth } = require('../auth');
const { ApiError } = require('../errors');

// Fetch the authenticated account. This endpoint is allowed before the first password change.
router.get('/me', (req, res, next) => requireAuth(req, res, next, { allowPasswordChange: true }), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, login_id, name, email, role, status, department_id, batch, section,
            current_semester, preferred_language, must_change_password
       FROM public.users WHERE id = $1`, [req.user.id]);
  const user = rows[0];
  if (!user) throw new ApiError(404, 'User profile not found');
  res.json({ user: {
    id: user.id, loginId: user.login_id, name: user.name, email: user.email,
    role: user.role, status: user.status, departmentId: user.department_id,
    batch: user.batch, section: user.section, currentSemester: user.current_semester,
    preferredLanguage: user.preferred_language,
    mustChangePassword: user.must_change_password === true
  }});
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
    const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, '');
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
