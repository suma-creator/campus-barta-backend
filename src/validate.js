const { ApiError } = require('./errors');
const CFG = require('./config');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v) => typeof v === 'string' && UUID.test(v);

const MAX = { ct1: CFG.CT_MAX, ct2: CFG.CT_MAX, ct3: CFG.CT_MAX, ct4: CFG.CT_MAX, part_a: CFG.PART_A_MAX, part_b: CFG.PART_B_MAX };

/** Rejects blank, non-numeric, negative, above-maximum and >2-decimal values. */
function parseMark(v, max, field) {
  if (typeof v !== 'number' && typeof v !== 'string') throw new ApiError(400, `${field} must be a number`);
  if (typeof v === 'string') {
    v = v.trim();
    if (v === '') throw new ApiError(400, `${field} must not be blank`);
    if (!/^\d+(\.\d+)?$/.test(v)) throw new ApiError(400, `${field} must be a number`);
    v = Number(v);
  }
  if (!Number.isFinite(v)) throw new ApiError(400, `${field} must be a number`);
  if (v < 0 || v > max) throw new ApiError(400, `${field} must be between 0 and ${max}`);
  if (Math.round(v * 100) / 100 !== v) throw new ApiError(400, `${field} can have at most 2 decimal places`);
  return v;
}

/** entries: [{student_id, <field>: value}]. Fields outside `allowed` are refused with 403. */
function parseEntries(entries, allowed) {
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > 500) {
    throw new ApiError(400, 'entries must be a non-empty array (max 500)');
  }
  const seen = new Set();
  return entries.map((e) => {
    if (!e || !isUuid(e.student_id)) throw new ApiError(400, 'Each entry needs a valid student_id');
    if (seen.has(e.student_id)) throw new ApiError(400, 'Duplicate student in entries');
    seen.add(e.student_id);
    const values = {};
    for (const k of Object.keys(e)) {
      if (k === 'student_id') continue;
      if (!allowed.includes(k)) {
        if (k in MAX) throw new ApiError(403, `You are not allowed to enter "${k}"`);
        throw new ApiError(400, `Unknown field "${k}"`);
      }
      values[k] = parseMark(e[k], MAX[k], k);
    }
    if (!Object.keys(values).length) throw new ApiError(400, 'Nothing to update for a student');
    return { student_id: e.student_id, values };
  });
}


function parseAttendanceSession(classDate, classNoValue) {
  if (typeof classDate !== 'string' || !/^\\d{4}-\\d{2}-\\d{2}$/.test(classDate)) {
    throw new ApiError(400, 'class_date must be YYYY-MM-DD');
  }
  const date = new Date(classDate + 'T00:00:00Z');
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== classDate) {
    throw new ApiError(400, 'class_date is not a valid date');
  }
  if (date.getTime() > Date.now() + 36 * 3600 * 1000) {
    throw new ApiError(400, 'class_date cannot be in the future');
  }
  const classNo = classNoValue === undefined ? 1 : Number(classNoValue);
  if (!Number.isInteger(classNo) || classNo < 1 || classNo > 4) {
    throw new ApiError(400, 'class_no must be 1 to 4');
  }
  return { classDate, classNo };
}

function parseAttendance(body) {
  if (!body || typeof body !== 'object') throw new ApiError(400, 'Invalid body');
  const d = body.class_date;
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new ApiError(400, 'class_date must be YYYY-MM-DD');
  const t = new Date(d + 'T00:00:00Z');
  if (Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== d) throw new ApiError(400, 'class_date is not a valid date');
  if (t.getTime() > Date.now() + 36 * 3600 * 1000) throw new ApiError(400, 'class_date cannot be in the future');
  const classNo = body.class_no === undefined ? 1 : body.class_no;
  if (!Number.isInteger(classNo) || classNo < 1 || classNo > 4) throw new ApiError(400, 'class_no must be 1 to 4');
  if (!Array.isArray(body.records) || !body.records.length) throw new ApiError(400, 'records must be a non-empty array');
  const seen = new Set();
  const records = body.records.map((r) => {
    if (!r || !isUuid(r.student_id)) throw new ApiError(400, 'Each record needs a valid student_id');
    if (typeof r.present !== 'boolean') throw new ApiError(400, 'present must be true or false');
    if (seen.has(r.student_id)) throw new ApiError(400, 'Duplicate student in records');
    seen.add(r.student_id);
    return { student_id: r.student_id, present: r.present };
  });
  return { classDate: d, classNo, records };
}

module.exports = { isUuid, parseMark, parseEntries, parseAttendance, parseAttendanceSession };
