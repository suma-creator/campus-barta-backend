const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveLoginUser } = require('../src/services/authUtils');

test('Campus Barta login accepts a unique student Login ID or email match', () => {
  const byLoginId = { id: 'student-1', login_id: 'CB2023001', email: 'student@cstu.ac.bd' };
  assert.equal(resolveLoginUser([byLoginId]), byLoginId);
});

test('Campus Barta login accepts a unique admin email match', () => {
  const admin = { id: 'admin-1', login_id: 'ADMIN001', email: 'admin@cstu.ac.bd', role: 'admin' };
  assert.equal(resolveLoginUser([admin]), admin);
});

test('Campus Barta login fails closed for ambiguous cross-column matches', () => {
  const student = { id: 'student-1', login_id: 'shared', email: 'student@cstu.ac.bd' };
  const teacher = { id: 'teacher-1', login_id: 'TCH001', email: 'shared' };
  assert.equal(resolveLoginUser([student, teacher]), null);
});

test('Campus Barta login rejects missing matches', () => {
  assert.equal(resolveLoginUser([]), null);
});
