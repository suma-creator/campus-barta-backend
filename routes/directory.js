const express = require('express');
const db = require('../db');
const { authRequired, requireRole } = require('../middleware/auth');

const router = express.Router();

// সব রুটে লগইন লাগবে
router.use(authRequired);

function isId(v) {
  return /^\d+$/.test(String(v));
}

// বিভাগের তালিকা (সবাই দেখতে পারবে)
router.get('/departments', async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM departments ORDER BY name');
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// শিক্ষকের তালিকা (?department_id=1 আর ?search=নাম দিয়ে ছাঁকা যায়)
router.get('/faculty', async (req, res) => {
  try {
    const { department_id, search } = req.query;
    let sql =
      'SELECT f.*, d.name AS department_name, d.code AS department_code ' +
      'FROM faculty f JOIN departments d ON f.department_id = d.id WHERE 1=1';
    const params = [];

    if (department_id) {
      if (!isId(department_id)) {
        return res.status(400).json({ message: 'Invalid department' });
      }
      params.push(department_id);
      sql += ' AND f.department_id = $' + params.length;
    }
    if (search) {
      params.push('%' + search + '%');
      sql += ' AND f.name ILIKE $' + params.length;
    }
    sql += ' ORDER BY f.name';

    const result = await db.query(sql, params);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// নতুন শিক্ষক (শুধু অ্যাডমিন)
router.post('/faculty', requireRole('admin'), async (req, res) => {
  try {
    const { name, designation, email, phone, room, department_id } = req.body;
    if (!name || !designation || !department_id) {
      return res
        .status(400)
        .json({ message: 'Name, designation and department are required' });
    }
    if (!isId(department_id)) {
      return res.status(400).json({ message: 'Invalid department' });
    }
    const result = await db.query(
      'INSERT INTO faculty (name, designation, email, phone, room, department_id) ' +
        'VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
      [name, designation, email || null, phone || null, room || null, department_id]
    );
    res.status(201).json({ id: result.rows[0].id });
  } catch (err) {
    if (err.code === '23503') {
      return res.status(400).json({ message: 'Invalid department' });
    }
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// শিক্ষকের তথ্য বদল (শুধু অ্যাডমিন)
router.put('/faculty/:id', requireRole('admin'), async (req, res) => {
  try {
    if (!isId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid id' });
    }
    const { name, designation, email, phone, room, department_id } = req.body;
    if (!name || !designation || !department_id || !isId(department_id)) {
      return res
        .status(400)
        .json({ message: 'Name, designation and department are required' });
    }
    const result = await db.query(
      'UPDATE faculty SET name=$1, designation=$2, email=$3, phone=$4, room=$5, department_id=$6 WHERE id=$7',
      [name, designation, email || null, phone || null, room || null, department_id, req.params.id]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ message: 'Faculty not found' });
    }
    res.json({ message: 'Updated' });
  } catch (err) {
    if (err.code === '23503') {
      return res.status(400).json({ message: 'Invalid department' });
    }
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// শিক্ষক মোছা (শুধু অ্যাডমিন)
router.delete('/faculty/:id', requireRole('admin'), async (req, res) => {
  try {
    if (!isId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid id' });
    }
    const result = await db.query('DELETE FROM faculty WHERE id = $1', [req.params.id]);
    if (result.rowCount === 0) {
      return res.status(404).json({ message: 'Faculty not found' });
    }
    res.json({ message: 'Deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;