// Supabase Auth requires an email identifier even when a user has no personal email.
// Encode the Login ID to keep aliases valid and prevent collisions.
function buildAuthEmail(loginId, email) {
  if (email) return email.toLowerCase();
  const encodedLoginId = Buffer.from(loginId, 'utf8').toString('hex');
  return `login-${encodedLoginId}@users.campusbarta.invalid`;
}

module.exports = { buildAuthEmail };
