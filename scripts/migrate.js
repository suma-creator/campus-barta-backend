require('dotenv').config();
const fs = require('fs'), path = require('path');
const { pool, withTx } = require('../src/db');

(async () => {
  await pool.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz default now())');
  const done = new Set((await pool.query('select name from schema_migrations')).rows.map((r) => r.name));
  const dir = path.join(__dirname, '..', 'migrations');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    if (done.has(f)) { console.log('skip', f); continue; }
    await withTx(async (c) => {
      await c.query(fs.readFileSync(path.join(dir, f), 'utf8'));
      await c.query('insert into schema_migrations (name) values ($1)', [f]);
    });
    console.log('applied', f);
  }
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
