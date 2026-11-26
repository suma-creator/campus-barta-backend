require('dotenv').config();
const bcrypt = require('bcryptjs');
const db = require('./db');

const users = [
  { name: 'Admin', email: 'admin@campus.com', password: 'admin123', role: 'admin' },
  { name: 'Test Teacher', email: 'teacher@campus.com', password: 'teacher123', role: 'teacher' },
];

(async () => {
  for (const u of users) {
    const hash = await bcrypt.hash(u.password, 10);
    const result = await db.query(
      'INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING RETURNING id',
      [u.name, u.email, hash, u.role]
    );
    if (result.rows.length > 0) {
      console.log('Created:', u.email, '(' + u.role + ')');
    } else {
      console.log('Already exists:', u.email);
    }
  }
  await db.end();
})();