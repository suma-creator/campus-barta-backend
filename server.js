require('dotenv').config();
const express = require('express');
const cors = require('cors');
const db = require('./db');

const app = express();
app.use(cors());
app.use(express.json());

app.get('/', (req, res) => {
  res.json({ message: 'Campus Barta API is running' });
});

app.get('/api/health', async (req, res) => {
  try {
       const result = await db.query('SELECT COUNT(*)::int AS total FROM users');
    res.json({ status: 'ok', users: result.rows[0].total });
  } catch (err) {
    console.error(err);
    res.status(500).json({ status: 'error', message: err.message });
  }
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api/directory', require('./routes/directory'));

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log('Server running on port ' + PORT);
});