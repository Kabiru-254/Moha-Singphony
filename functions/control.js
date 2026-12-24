'use strict';
// Leadership is per browser identity. Profiles describe people, not login credentials.
const lease = 120000;
function transition(previous, uid, action, person, target, now) {
  const current = previous || {};
  const active = new Map(
    Object.entries(current.active || {}).filter(([, v]) => v.until > now),
  );
  const pending = new Map(
    Object.entries(current.pending || {}).filter(([, v]) => v.until > now),
  );
  const first = () => [...active.keys()].sort()[0] || '';
  let primary = active.has(current.primary) ? current.primary : first();
  if (action === 'lead' && person) {
    const entry = { id: person.id, name: person.name, until: now + lease };
    if (active.has(uid) && active.get(uid).id !== person.id) return;
    if (!primary || active.has(uid)) {
      primary ||= uid;
      active.set(uid, entry);
      pending.delete(uid);
    } else {
      pending.set(uid, entry);
    }
  } else if (action === 'heartbeat') {
    if (!active.has(uid)) return;
    active.set(uid, { ...active.get(uid), until: now + lease });
  } else if (action === 'leave') {
    active.delete(uid);
    pending.delete(uid);
    if (primary === uid) primary = first();
  } else if (primary === uid && target && target !== uid) {
    if (action === 'rescind' && active.has(target)) active.delete(target);
    else if ((action === 'allow' || action === 'deny') && pending.has(target)) {
      if (action === 'allow')
        active.set(target, { ...pending.get(target), until: now + lease });
      pending.delete(target);
    } else return;
  } else return;
  return {
    primary,
    active: Object.fromEntries(active),
    pending: Object.fromEntries(pending),
  };
}
module.exports = { transition };
