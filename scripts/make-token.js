// Development helper: node scripts/make-token.js <login_id>   (prints a JWT valid for 1 day)
// Real login (ID/email + password) is built on Day 2; this lets you test the API today.
require('dotenv').config();
const jwt = require('jsonwebtoken');
const { pool } = require('../src/db');
(async () => {
  const loginId = process.argv[2];
  if (!loginId) { console.error('Usage: node scripts/make-token.js <login_id>'); process.exit(1); }
  const { rows } = await pool.query('select id, token_version, status from users where login_id=$1', [loginId]);
  if (!rows[0] || rows[0].status !== 'active') { console.error('No active user with that login_id'); process.exit(1); }
  console.log(jwt.sign({ sub: rows[0].id, tv: rows[0].token_version }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1d' }));
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
