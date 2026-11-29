const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveLoginUser } = require('../src/services/authUtils');

test('login identifier resolves when exactly one account matches', () => {
  const user = { id: 'user-1', login_id: 'ICT001', email: 'student@cstu.ac.bd' };
  assert.equal(resolveLoginUser([user]), user);
});

test('login identifier is rejected when email and login ID match different accounts', () => {
  const byLoginId = { id: 'user-1', login_id: 'same-value' };
  const byEmail = { id: 'user-2', email: 'same-value' };
  assert.equal(resolveLoginUser([byLoginId, byEmail]), null);
});

test('login identifier is rejected when no account matches', () => {
  assert.equal(resolveLoginUser([]), null);
  assert.equal(resolveLoginUser(null), null);
});
