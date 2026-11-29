const express = require('express');
const helmet = require('helmet');
const { ApiError } = require('./errors');
const { requireAuth, requireRole } = require('./auth');

const app = express();

app.disable('x-powered-by');
app.use(helmet());
app.use(express.json({ limit: '200kb' }));
app.use(express.urlencoded({ extended: false, limit: '10kb' }));

app.get('/health', (req, res) => res.json({ ok: true }));

app.use('/api/auth', require('./routes/auth'));

app.use('/api/sheets', requireAuth, requireRole('teacher'), require('./routes/sheets'));
app.use('/api/admin', requireAuth, requireRole('admin'), require('./routes/admin'));
app.use('/api/me', requireAuth, requireRole('student'), require('./routes/me'));

const contentRoutes = require('./routes/content');
app.use('/api/admin', requireAuth, requireRole('admin'), contentRoutes.admin);
app.use('/api/me', requireAuth, requireRole('student'), contentRoutes.student);
app.use('/api/sheets', requireAuth, requireRole('teacher'), contentRoutes.teacher);

app.use((req, res) => res.status(404).json({ error: 'Not found' }));

app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err instanceof ApiError) {
    return res.status(err.status).json({ error: err.message, details: err.details });
  }
  if (err.expose && err.status && err.status < 500) {
    return res.status(err.status).json({ error: 'Invalid request' });
  }
  if (err.code && String(err.code).startsWith('23')) {
    return res.status(409).json({ error: 'Data conflict' });
  }
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

module.exports = app;
