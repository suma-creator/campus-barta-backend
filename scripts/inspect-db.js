// READ-ONLY inspection. Changes nothing. Prints table structure and row counts only
// (no passwords, no emails, no personal data).
// Save as: D:\campus_barta_backend\scripts\inspect-db.js
// Run:     node scripts\inspect-db.js
require('dotenv').config();
const { pool } = require('../src/db');

(async () => {
  const c = await pool.connect();
  try {
    await c.query('begin read only');

    console.log('\n== 1. Row count of every table ==');
    const tables = (await c.query(
      `select tablename from pg_tables where schemaname='public' order by tablename`)).rows;
    for (const t of tables) {
      const n = (await c.query(`select count(*)::int as n from public."${t.tablename}"`)).rows[0].n;
      console.log(`${t.tablename.padEnd(22)} ${n}`);
    }

    console.log('\n== 2. Columns of users, departments, faculty ==');
    const cols = await c.query(
      `select table_name, column_name, data_type, is_nullable
         from information_schema.columns
        where table_schema='public' and table_name in ('users','departments','faculty')
        order by table_name, ordinal_position`);
    for (const r of cols.rows) {
      console.log(`${r.table_name}.${r.column_name}  ${r.data_type}  nullable=${r.is_nullable}`);
    }

    console.log('\n== 3. Tables that point to departments (foreign keys) ==');
    const fks = await c.query(
      `select conrelid::regclass::text as from_table, conname
         from pg_constraint
        where contype='f' and confrelid='public.departments'::regclass
        order by 1`);
    for (const r of fks.rows) console.log(`${r.from_table}  (${r.conname})`);

    console.log('\n== 4. Users by role and status ==');
    const u = await c.query(
      `select role::text, status::text, count(*)::int as n from users group by 1,2 order by 1,2`);
    if (!u.rows.length) console.log('(no users)');
    for (const r of u.rows) console.log(`${r.role}  ${r.status}  ${r.n}`);

    console.log('\n== 5. Department codes ==');
    const d = await c.query(`select code from departments order by code`);
    console.log(d.rows.length ? d.rows.map((r) => r.code).join(', ') : '(none)');

    await c.query('rollback');
  } catch (e) {
    console.error('Error:', e.message);
  } finally {
    c.release();
    await pool.end();
  }
})();
