const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAuthEmail } = require('../src/services/accountService');

test('generated Supabase aliases are valid, deterministic and safe for special Login IDs', () => {
  const alias = buildAuthEmail('ICT/22-23#001', null);
  assert.match(alias, /^login-[a-f0-9]+@users\\.campusbarta\\.invalid$/);
  assert.equal(alias, buildAuthEmail('ICT/22-23#001', null));
  assert.ok(alias.length <= 254);
});

test('different Login IDs cannot collide after alias generation', () => {
  assert.notEqual(
    buildAuthEmail('student/01', null),
    buildAuthEmail('student-01', null)
  );
  assert.notEqual(
    buildAuthEmail('A.B', null),
    buildAuthEmail('A_B', null)
  );
});

test('provided personal email remains the Supabase Auth identifier', () => {
  assert.equal(
    buildAuthEmail('ICT-001', 'Student.Name@example.com'),
    'student.name@example.com'
  );
});

test('longest supported Login ID still produces an email within RFC length limits', () => {
  const loginId = 'x'.repeat(50);
  assert.ok(buildAuthEmail(loginId, null).length <= 254);
});
