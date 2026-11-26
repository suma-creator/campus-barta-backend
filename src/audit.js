async function audit(c, actorId, action, entity, entityId, oldValue, newValue) {
  await c.query(
    'insert into audit_logs (actor_id, action, entity, entity_id, old_value, new_value) values ($1,$2,$3,$4,$5,$6)',
    [actorId, action, entity, entityId, oldValue === undefined ? null : JSON.stringify(oldValue),
      newValue === undefined ? null : JSON.stringify(newValue)]
  );
}
module.exports = { audit };
