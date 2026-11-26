
const express = require('express');
const router = express.Router();

const { pool } = require('../db');
const { requireAuth } = require('../auth');
const { ApiError } = require('../errors');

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
