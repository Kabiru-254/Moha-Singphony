import { onValue, serverTimestamp, update } from 'firebase/database';
import { SparkRooms, AccessIssue } from './spark-rooms';
export type Member = {
  id: string;
  name: string;
  uid: string;
  at: number;
  status?: 'active' | 'pending';
};
export type Leadership = { chair?: Member; seats?: Record<string, Member> };
export class SparkLeadership {
  private readonly path;
  constructor(
    store: SparkRooms,
    room: string,
    epoch: string,
    private uid: string,
  ) {
    this.path = store.at('control/' + room + '/' + epoch);
  }
  watch(receive: (s: Leadership) => void, error: () => void) {
    return onValue(this.path, (s) => receive(s.val() || {}), error);
  }
  async act(
    action: string,
    primary: boolean,
    occupied: boolean,
    target: string,
    person?: { id: string; name: string },
  ) {
    const at = serverTimestamp();
    const seat = 'seats/' + this.uid;
    switch (action) {
      case 'lead':
        if (!person) throw new AccessIssue('Choose a leader first.');
        const data = { id: person.id, name: person.name, at };
        if (occupied && !primary)
          return update(this.path, { [seat]: { ...data, status: 'pending' } });
        return update(this.path, {
          chair: { ...data, uid: this.uid },
          [seat]: null,
        });
      case 'heartbeat':
        return update(this.path, { [(primary ? 'chair' : seat) + '/at']: at });
      case 'leave':
        return update(this.path, { [primary ? 'chair' : seat]: null });
      case 'allow':
        return update(this.path, {
          ['seats/' + target + '/status']: 'active',
          ['seats/' + target + '/at']: at,
        });
      case 'deny':
      case 'rescind':
        return update(this.path, { ['seats/' + target]: null });
      default:
        throw new AccessIssue('Unknown leadership action.');
    }
  }
}
