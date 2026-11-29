function resolveLoginUser(rows) {
  // A login identifier must resolve to exactly one account. Separate unique
  // indexes on email and login_id do not prevent cross-column collisions.
  return Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
}

module.exports = { resolveLoginUser };
