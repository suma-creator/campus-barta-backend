const test = require('node:test');
const assert = require('node:assert/strict');
const { bestCtSum, attendanceResult, gradeFor, computeResult, gpa } = require('../src/calc');

test('249/300 is 83.00 (A+)', () => {
  // best3 = 57, attendance 27, A 85, B 80 -> 249
  const r = computeResult({ ct: [19, 19, 19, 12], present: 17, held: 20, partA: 85, partB: 80 });
  assert.equal(r.total, 249); assert.equal(r.score, 83); assert.equal(r.grade, 'A+'); assert.equal(r.gradePoint, 4);
});
test('256/300 is 85.33', () => {
  const r = computeResult({ ct: [18, 18, 18, 15], present: 17, held: 20, partA: 88, partB: 87 });
  assert.equal(r.total, 256); assert.equal(r.score, 85.33);
});
test('best 3 of 4 CT/Assignment, blanks ignored', () => {
  assert.equal(bestCtSum([10, 20, 15, 5]).sumCents, 4500);
  assert.equal(bestCtSum([null, 12, 14, 9]).sumCents, 3500);
  assert.equal(bestCtSum([18, null, null, null]).entered, 1);
});
test('attendance boundaries (marks out of 30)', () => {
  const m = (p, h) => attendanceResult(p, h).marks;
  assert.equal(m(18, 20), 30);   // 90%
  assert.equal(m(17, 20), 27);   // 85%
  assert.equal(m(899, 1000), 27); // 89.9% stays in the lower band
  assert.equal(m(12, 20), 12);   // 60%
  assert.equal(m(11, 20), 0);    // 55%
  assert.equal(m(0, 0), 0);
  assert.throws(() => attendanceResult(5, 4), RangeError);
});
test('grade boundaries', () => {
  assert.equal(gradeFor(80).grade, 'A+'); assert.equal(gradeFor(79.99).grade, 'A');
  assert.equal(gradeFor(40).grade, 'D'); assert.equal(gradeFor(39.99).grade, 'F');
  assert.equal(gradeFor(75).point, 3.75);
});
test('missing Part B, Part A or fewer than 3 CT is rejected', () => {
  const base = { ct: [10, 10, 10, null], present: 10, held: 10, partA: 50, partB: 50 };
  assert.throws(() => computeResult({ ...base, partB: null }), RangeError);
  assert.throws(() => computeResult({ ...base, partA: undefined }), RangeError);
  assert.throws(() => computeResult({ ...base, ct: [10, 10, null, null] }), RangeError);
});
test('GPA weights credits and excludes F', () => {
  assert.equal(gpa([{ credit: 3, point: 4, grade: 'A+' }, { credit: 3, point: 3.75, grade: 'A' }]).gpa, 3.88);
  assert.deepEqual(gpa([{ credit: 3, point: 4, grade: 'A+' }, { credit: 3, point: 0, grade: 'F' }]), { gpa: 4, creditsEarned: 3 });
  assert.equal(gpa([{ credit: 0.75, point: 3.5, grade: 'A-' }, { credit: 3, point: 3.25, grade: 'B+' }]).gpa, 3.3);
  assert.deepEqual(gpa([]), { gpa: 0, creditsEarned: 0 });
});
