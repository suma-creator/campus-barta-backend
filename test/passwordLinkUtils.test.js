const test = require('node:test');
const assert = require('node:assert/strict');
const { hashToken, isValidToken, escapeHtml } = require('../src/services/passwordLinkUtils');

test('password token hash is a fixed-length SHA-256 digest', () => {
  const digest = hashToken('a'.repeat(64));
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.equal(hashToken('same-token'), hashToken('same-token'));
  assert.notEqual(hashToken('token-one'), hashToken('token-two'));
});

test('only 64-character hexadecimal tokens are accepted', () => {
  assert.equal(isValidToken('a'.repeat(64)), true);
  assert.equal(isValidToken('A'.repeat(64)), true);
  assert.equal(isValidToken('a'.repeat(63)), false);
  assert.equal(isValidToken('g'.repeat(64)), false);
  assert.equal(isValidToken(null), false);
});

test('HTML output escapes user-controlled characters', () => {
  assert.equal(
    escapeHtml(`<script>alert("x") & 'y'</script>`),
    '&lt;script&gt;alert(&quot;x&quot;) &amp; &#39;y&#39;&lt;/script&gt;'
  );
  assert.equal(escapeHtml(null), '');
});
