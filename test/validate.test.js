const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMark, parseEntries, parseAttendance, parseAttendanceSession } = require('../src/validate');

const id = '123e4567-e89b-42d3-a456-426614174000';
test('marks validation rejects blank, text, negative, above max, too many decimals', () => {
  assert.equal(parseMark('12.5', 20, 'ct1'), 12.5);
  for (const bad of ['', '  ', 'abc', '1e3', '0x10', -1, 21, 12.345, null, undefined, true, NaN])
    assert.throws(() => parseMark(bad, 20, 'ct1'), (e) => e.status === 400, String(bad));
});
test('dynamic final-part permissions: either assigned part is accepted, the opposite is rejected', () => {
  const teacherA = ['ct1', 'ct2', 'ct3', 'ct4', 'part_a'];
  const teacherB = ['ct1', 'ct2', 'ct3', 'ct4', 'part_b'];
  const examinerA = ['part_a'];
  const examinerB = ['part_b'];
  assert.deepEqual(parseEntries([{ student_id: id, part_a: '50' }], teacherA)[0].values, { part_a: 50 });
  assert.deepEqual(parseEntries([{ student_id: id, part_b: '50' }], teacherB)[0].values, { part_b: 50 });
  assert.deepEqual(parseEntries([{ student_id: id, part_b: '60' }], examinerB)[0].values, { part_b: 60 });
  assert.deepEqual(parseEntries([{ student_id: id, part_a: '60' }], examinerA)[0].values, { part_a: 60 });
  assert.throws(() => parseEntries([{ student_id: id, part_b: 50 }], teacherA), (e) => e.status === 403);
  assert.throws(() => parseEntries([{ student_id: id, part_a: 50 }], examinerB), (e) => e.status === 403);
  assert.throws(() => parseEntries([{ student_id: id, bogus: 1 }], teacherA), (e) => e.status === 400);
  assert.throws(() => parseEntries([{ student_id: id, part_a: 106 }], teacherA), (e) => e.status === 400);
});
test('attendance body validation', () => {
  const ok = { class_date: '2026-08-01', records: [{ student_id: id, present: true }] };
  assert.equal(parseAttendance(ok).classNo, 1);
  assert.throws(() => parseAttendance({ ...ok, class_date: '2026-02-30' }), (e) => e.status === 400);
  assert.throws(() => parseAttendance({ ...ok, class_date: '2999-01-01' }), (e) => e.status === 400);
  assert.throws(() => parseAttendance({ ...ok, records: [{ student_id: id, present: 'yes' }] }), (e) => e.status === 400);
});

test('attendance session query validation', () => {
  assert.deepEqual(parseAttendanceSession('2026-08-01', '2'), {
    classDate: '2026-08-01', classNo: 2
  });
  assert.throws(() => parseAttendanceSession('2026-02-30', '1'), (e) => e.status === 400);
  assert.throws(() => parseAttendanceSession('2026-08-01', '5'), (e) => e.status === 400);
});
