export async function audit(db, entity, entityId, action, actorId, details = null) {
  await db.query('INSERT INTO audit_log(entity, entity_id, action, actor_id, details) VALUES ($1,$2,$3,$4,$5)', [entity, entityId, action, actorId, details ? JSON.stringify(details) : null]);
}
