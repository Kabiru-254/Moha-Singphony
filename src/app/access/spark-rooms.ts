import {
  Database,
  ref,
  get,
  set,
  update,
  remove,
  serverTimestamp,
  query,
  orderByChild,
  equalTo,
  onValue,
} from 'firebase/database';
import type { User } from 'firebase/auth';
export type Managed = {
  room: string;
  owner: string;
  ownerEmail?: string;
  slot: string;
  code: string;
  epoch: string;
  paused: boolean;
  blocked: boolean;
};
export type Device = {
  uid: string;
  epoch: string;
  label: string;
  via: string;
  at: number;
};
export type Ticket = { uid: string; label: string; at: number; epoch: string };
export class AccessIssue extends Error {}
export const base = 'musifySpark/';
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const normal = (s: string) => s.toUpperCase().replace(/[\s-]/g, '');
export const format = (s: string) =>
  normal(s)
    .match(/.{1,4}/g)
    ?.join('-') || '';
export const validCode = (s: string) => /^[A-HJ-NP-Z2-9]{12}$/.test(normal(s));
function generate() {
  return Array.from(
    crypto.getRandomValues(new Uint8Array(12)),
    (n) => alphabet[n % 32],
  ).join('');
}
export const roomOK = (s: string) => /^[A-Za-z0-9_-]{1,80}$/.test(s);
export const denied = (e: any) =>
  /permission.denied/i.test(String(e.code) + ' ' + String(e.message));
const rows = <T>(obj: Record<string, T> | null) =>
  Object.entries(obj || ({} as Record<string, T>));

export class SparkRooms {
  constructor(readonly db: Database) {}
  at(path: string) {
    return ref(this.db, base + path);
  }
  async list(user: User) {
    let platform = true;
    try {
      await get(this.at('platform'));
    } catch (e) {
      if (!denied(e)) throw e;
      platform = false;
    }
    const index = this.at('registry');
    const snap = await get(
      platform ? index : query(index, orderByChild('owner'), equalTo(user.uid)),
    );
    const rooms = rows<Managed>(snap.val()).map(([room, r]) => ({
      ...r,
      room,
    }));
    return { platform, rooms };
  }
  async reserve(owner: string, room: string) {
    const path = 'slots/' + owner;
    const slots = (await get(this.at(path))).val() || {};
    const existing = Object.keys(slots).find((k) => slots[k] === room);
    if (existing) return existing;
    for (const slot of ['s1', 's2', 's3', 's4', 's5'].sort(
      (a, b) => Number(!!slots[a]) - Number(!!slots[b]),
    )) {
      try {
        await set(this.at(path + '/' + slot), room);
        return slot;
      } catch (e) {
        if (!denied(e)) throw e;
      }
    }
    throw new AccessIssue('This account already has five rooms.');
  }
  async manage(
    user: User,
    action: string,
    room: string,
    target: string,
    old?: Managed,
  ) {
    if (!roomOK(room)) throw new AccessIssue('Check the room name.');
    const path = this.at('registry/' + room);
    if (action === 'create' || action === 'adopt') {
      if (old) throw new AccessIssue('This room is already registered.');
      const slot = await this.reserve(user.uid, room);
      try {
        await set(path, {
          owner: user.uid,
          ownerEmail: user.email,
          slot,
          code: generate(),
          epoch: crypto.randomUUID(),
          paused: false,
          blocked: false,
        });
      } catch (e) {
        if (!denied(e)) throw e;
        throw new AccessIssue(
          'That name is reserved or already in use. Try another room name.',
        );
      }
      return;
    }
    if (!old) throw new AccessIssue('Refresh your rooms first.');
    switch (action) {
      case 'rotate':
        return update(path, { code: generate() });
      case 'reset':
        return update(path, { code: generate(), epoch: crypto.randomUUID() });
      case 'pause':
        return update(path, { paused: true });
      case 'block':
        return update(path, { paused: true, blocked: true });
      case 'resume':
        return update(path, { paused: false, blocked: false });
      case 'transfer': {
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(target) || target === old.owner)
          throw new AccessIssue('Provide a different Google Firebase UID.');
        const slot = await this.reserve(target, room);
        return update(path, {
          slot,
          owner: target,
          ownerEmail: null,
          code: generate(),
          epoch: crypto.randomUUID(),
        });
      }
      default:
        throw new AccessIssue('Unknown room action.');
    }
  }
  async epoch(room: string) {
    const [e, p] = await Promise.all(
      ['epoch', 'paused'].map((key) =>
        get(this.at('registry/' + room + '/' + key)),
      ),
    );
    return p.val() === false && typeof e.val() === 'string'
      ? (e.val() as string)
      : '';
  }
  grant(room: string, uid: string) {
    return this.at('devices/' + room + '/' + uid);
  }
  async join(room: string, uid: string, input: string, label: string) {
    const code = normal(input);
    if (!roomOK(room) || !validCode(code))
      throw new AccessIssue('Enter the room and its 12-character code.');
    const epoch = await this.epoch(room);
    if (epoch) {
      if ((await get(this.grant(room, uid))).val()?.epoch === epoch) return;
      try {
        await set(this.grant(room, uid), {
          epoch,
          label,
          at: serverTimestamp(),
          via: 'code',
          proof: code,
        });
        return;
      } catch (e) {
        if (!denied(e)) throw e;
      }
    }
    throw new AccessIssue(
      'Check the room and access code, or ask if this room is paused.',
    );
  }
  watchDevices(room: Managed, show: (d: Device[]) => void, error: () => void) {
    return onValue(
      this.at('devices/' + room.room),
      (s) =>
        show(
          rows<Device>(s.val())
            .filter(([, d]) => d.epoch === room.epoch)
            .map(([uid, d]) => ({ ...d, uid })),
        ),
      error,
    );
  }
}

export class DevicePairing {
  constructor(private readonly store: SparkRooms) {}
  async request(room: string, uid: string, label: string) {
    if (!roomOK(room)) throw new AccessIssue('Enter a room first.');
    const epoch = await this.store.epoch(room);
    if (!epoch)
      throw new AccessIssue(
        'Check the room name or ask if this room is paused.',
      );
    const code = String(
      crypto.getRandomValues(new Uint32Array(1))[0] % 1000000,
    ).padStart(6, '0');
    const at = serverTimestamp();
    const path = 'pairs/' + room + '/' + code;
    try {
      await update(this.store.at(''), {
        [path]: { at, uid, label, epoch },
        ['tickets/' + uid]: { at, room, code },
      });
    } catch (e) {
      if (!denied(e)) throw e;
      throw new AccessIssue('Wait five seconds and request a new code.');
    }
    const request = (await get(this.store.at(path))).val() as Ticket | null;
    if (request?.uid !== uid)
      throw new AccessIssue('Request expired. Try again.');
    return { code, request };
  }
  async lookup(room: string, code: string, now: number) {
    if (!/^\d{6}$/.test(code)) throw new AccessIssue('Enter six digits.');
    const ticket = (
      await get(this.store.at('pairs/' + room + '/' + code))
    ).val() as Ticket | null;
    if (!ticket || ticket.at + 120000 <= now)
      throw new AccessIssue(
        'No current request for this code. Check both screens.',
      );
    return ticket;
  }
  async approve(room: string, code: string, request: Ticket, by: string) {
    const { uid, label, epoch } = request;
    await update(this.store.at(''), {
      ['devices/' + room + '/' + uid]: {
        epoch,
        label,
        at: serverTimestamp(),
        via: by,
        pair: code,
      },
      ['pairs/' + room + '/' + code]: null,
    });
  }
  cancel(room: string, code: string) {
    return remove(this.store.at('pairs/' + room + '/' + code));
  }
}
