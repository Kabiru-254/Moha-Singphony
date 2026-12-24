import { Injectable, computed, signal } from '@angular/core';
import { FirebaseApp, initializeApp } from 'firebase/app';
import {
  Auth,
  browserSessionPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInAnonymously,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  Database,
  getDatabase,
  remove,
  get,
  onValue,
  ref,
} from 'firebase/database';
import {
  AccessIssue,
  Device,
  DevicePairing,
  Managed,
  SparkRooms,
  Ticket,
  denied,
  normal,
  roomOK,
} from './spark-rooms';
import { Leadership, Member, SparkLeadership } from './spark-leadership';
import { NavigationEnd, Router } from '@angular/router';
import { CatalogueService } from '../catalogue/catalogue.service';

const url = new URLSearchParams(location.search);
const leaderRoute = () =>
  /^\/(song-leader|song-list-creation|catalogue)\/?$/.test(location.pathname);
const valid = /^[a-zA-Z0-9_-]{1,80}$/;
@Injectable({ providedIn: 'root' })
export class RoomAccessService {
  readonly phase = signal<'loading' | 'join' | 'admin' | 'member' | 'error'>(
    'loading',
  );
  readonly error = signal('');
  readonly notice = signal('');
  readonly working = signal(false);
  readonly room = signal('');
  readonly adminUid = signal('');
  readonly email = signal('');
  readonly platform = signal(false);
  readonly rooms = signal<Managed[]>([]);
  readonly leading = signal(leaderRoute());
  readonly control = signal<Leadership>({});
  readonly uid = signal('');
  readonly now = signal(Date.now());
  private offset = 0;
  private auth!: Auth;
  private admin!: Auth;
  private store!: SparkRooms;
  private pairs!: DevicePairing;
  private leadership!: SparkLeadership;
  private stopPair?: () => void;
  private stopDevices?: () => void;
  readonly devices = signal<Device[]>([]);
  readonly viewing = signal('');
  readonly pairing = signal<{
    room: string;
    code: string;
    request: Ticket;
  } | null>(null);
  readonly matching = signal<{ code: string; request: Ticket } | null>(null);
  readonly seconds = computed(() =>
    Math.max(
      0,
      Math.ceil(
        ((this.pairing()?.request.at || 0) + 120000 - this.now()) / 1000,
      ),
    ),
  );
  private deviceLabel() {
    return /iPhone/.test(navigator.userAgent)
      ? 'iPhone'
      : /iPad/.test(navigator.userAgent)
        ? 'iPad'
        : /Android/.test(navigator.userAgent)
          ? 'Android device'
          : /Windows/.test(navigator.userAgent)
            ? 'Windows computer'
            : 'Web browser';
  }
  deviceName = this.deviceLabel();
  get label() {
    return this.deviceName.trim().slice(0, 48) || this.deviceLabel();
  }

  private epoch = '';
  readonly controlReady = signal(false);
  private watching = false;
  private joined = false;
  private lastBeat = 0;
  readonly chair = computed(() => this.fresh(this.control().chair));
  readonly members = computed(() => [
    ...(this.chair() ? [this.chair()!] : []),
    ...this.seats('active'),
  ]);
  readonly requests = computed(() => this.seats('pending'));
  readonly me = computed(() =>
    this.members().find((m) => m.uid === this.uid()),
  );
  readonly waiting = computed(() =>
    this.requests().find((m) => m.uid === this.uid()),
  );
  readonly primary = computed(() => this.chair()?.uid === this.uid());
  readonly admitted = computed(
    () => this.phase() === 'member' && (!this.leading() || !!this.me()),
  );
  readonly cleanOutput = location.pathname === '/projection-output';
  readonly remembered = signal<string[]>([]);
  readonly management = url.get('manage') === '1' && !this.cleanOutput;
  readonly roomsReady = signal(false);
  constructor(
    public catalogue: CatalogueService,
    private readonly router: Router,
  ) {
    router.events.subscribe((event) => {
      if (!(event instanceof NavigationEnd)) return;
      const was = this.leading();
      this.leading.set(leaderRoute());
      if (this.phase() !== 'member') return;
      if (this.leading()) this.watchControl();
      else if (was && (this.me() || this.waiting())) void this.release();
    });
  }
  private fresh(m?: Member) {
    return m && m.at > this.now() - 120000 ? m : undefined;
  }
  private seats(status: string) {
    return Object.entries(this.control().seats || {})
      .filter(
        ([uid, m]) =>
          this.fresh(m) && m.status === status && uid !== this.chair()?.uid,
      )
      .map(([uid, m]) => ({ ...m, uid }));
  }
  link(room = '', admin = false, ask = false) {
    const u = new URL('/role-selection', location.origin);
    if (room) u.searchParams.set('room', room);
    if (admin) u.searchParams.set('manage', '1');
    if (ask) u.searchParams.set('switch', '1');
    return u.toString();
  }
  async open(app: FirebaseApp, db: Database): Promise<boolean> {
    this.store = new SparkRooms(db);
    this.pairs = new DevicePairing(this.store);
    let last = '';
    try {
      last = localStorage.getItem('musify:last-room') || '';
    } catch {}
    const room = url.get('room') ?? (url.has('switch') ? '' : last);
    if (valid.test(room)) this.room.set(room);
    if (this.management) {
      // Admin sessions must not replace a participant's identity in other tabs.
      const manager = initializeApp(app.options, 'musify-management');
      this.admin = getAuth(manager);
      this.store = new SparkRooms(getDatabase(manager));
      await setPersistence(this.admin, browserSessionPersistence);
      await this.admin.authStateReady();
      this.phase.set('admin');
      if (this.admin.currentUser) await this.run(() => this.refresh());
      return false;
    }
    this.auth = getAuth(app);
    onValue(ref(db, '.info/serverTimeOffset'), (s) => {
      this.offset = Number(s.val()) || 0;
    });
    setInterval(() => {
      if (this.pairing()) this.now.set(Date.now() + this.offset);
    }, 1000);
    await this.auth.authStateReady();
    const token = normal(
      new URLSearchParams(location.hash.slice(1)).get('invite') || '',
    );
    if (token && !this.cleanOutput && valid.test(room)) {
      history.replaceState(
        history.state,
        '',
        location.pathname + location.search,
      );
      this.phase.set('join');
      await this.join(room, token);
      return false;
    }
    const user = this.auth.currentUser;
    if (this.cleanOutput && (!user || !this.room())) {
      location.replace(this.displayLink());
      return false;
    }
    if (!user || !this.room() || url.has('switch')) {
      if (user && url.has('switch')) {
        try {
          this.remembered.set(
            JSON.parse(
              localStorage.getItem('musify:rooms:' + user.uid) || '[]',
            ).filter((id: string) => valid.test(id)),
          );
        } catch {}
      }
      this.phase.set('join');
      return false;
    }
    this.uid.set(user.uid);
    const grant = this.store.grant(room, user.uid);
    const epoch = this.store.at('registry/' + room + '/epoch');
    const paused = this.store.at('registry/' + room + '/paused');
    const [saved, active] = await Promise.all([
      get(grant).then((s) => s.val()?.epoch),
      this.store.epoch(room),
    ]);
    if (!saved || saved !== active) {
      if (this.cleanOutput) {
        location.replace(this.displayLink());
        return false;
      }
      this.phase.set('join');
      if (saved)
        this.notice.set(
          active
            ? 'Room access has changed. Join again.'
            : 'This room is paused.',
        );
      return false;
    }
    this.epoch = saved;
    const revoke = () => {
      if (this.phase() !== 'member') return;
      this.phase.set('loading');
      location.replace(this.cleanOutput ? this.displayLink() : this.link(room));
    };
    this.phase.set('member');
    for (const path of [grant, epoch, paused]) {
      onValue(
        path,
        (s) => {
          if (
            path === paused
              ? s.val() !== false
              : (path === grant ? s.val()?.epoch : s.val()) !== saved
          )
            revoke();
        },
        revoke,
      );
    }
    onAuthStateChanged(this.auth, (u) => {
      if (u?.uid !== user.uid) revoke();
    });
    try {
      localStorage.setItem('musify:last-room', room);
      const key = 'musify:rooms:' + user.uid;
      const recent: string[] = JSON.parse(localStorage.getItem(key) || '[]');
      localStorage.setItem(
        key,
        JSON.stringify(
          [room, ...recent.filter((r) => r !== room)].slice(0, 12),
        ),
      );
    } catch {}
    return true;
  }
  displayLink() {
    const u = new URL('/display.html', location.origin);
    if (this.room()) u.searchParams.set('room', this.room());
    return u.toString();
  }
  async run(task: () => Promise<void>) {
    if (this.working()) return;
    this.working.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      await task();
    } catch (e: any) {
      const code = String(e?.code || '');
      const issues: Record<string, string> = {
        'auth/popup-closed-by-user': 'Sign-in cancelled.',
        'auth/popup-blocked': 'Allow pop-ups for Musify, then try again.',
        'auth/unauthorized-domain':
          'Firebase has not authorised ' +
          location.hostname +
          ' for Google sign-in.',
        'auth/operation-not-allowed': this.management
          ? 'Enable Google sign-in in Firebase Authentication.'
          : 'Enable Anonymous sign-in in Firebase Authentication.',
        'auth/configuration-not-found':
          'Enable Firebase Authentication for this project.',
        'auth/invalid-api-key': 'Check the Firebase web app settings.',
        'auth/network-request-failed':
          'Cannot reach Google sign-in. Check your internet connection.',
        'auth/web-storage-unsupported': 'Enable browser storage to sign in.',
      };
      this.error.set(
        issues[code] ||
          (e instanceof AccessIssue
            ? e.message
            : denied(e)
              ? 'Access denied. Check your room, permissions or invitation.'
              : 'Could not complete that action. Check your connection and try again.'),
      );
      if (code) console.warn('[Musify access]', code);
    } finally {
      this.working.set(false);
    }
  }
  async join(room: string, pin: string) {
    await this.run(async () => {
      if (!this.auth.currentUser) await signInAnonymously(this.auth);
      await this.store.join(room, this.auth.currentUser!.uid, pin, this.label);
      location.replace(this.link(room));
    });
  }
  async forget() {
    await this.run(async () => {
      const room = this.room();
      if (this.me() || this.waiting()) await this.release();
      try {
        const key = 'musify:rooms:' + this.uid();
        const recent: string[] = JSON.parse(localStorage.getItem(key) || '[]');
        localStorage.setItem(
          key,
          JSON.stringify(recent.filter((r) => r !== room)),
        );
        localStorage.removeItem('musify:last-room');
      } catch {}
      await remove(this.store.grant(room, this.uid()));
      location.replace(this.link(room));
    });
  }
  async login() {
    await this.run(async () => {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(this.admin, provider);
      await this.refresh();
    });
  }
  async logout() {
    this.closeDevices();
    await signOut(this.admin);
    this.error.set('');
    this.notice.set('');
    this.roomsReady.set(false);
    this.adminUid.set('');
    this.rooms.set([]);
    this.platform.set(false);
    this.email.set('');
  }
  reloadRooms() {
    return this.run(() => this.refresh());
  }
  async refresh() {
    this.roomsReady.set(false);
    this.adminUid.set(this.admin.currentUser?.uid || '');
    this.email.set(this.admin.currentUser?.email || '');
    const data = await this.store.list(this.admin.currentUser!);
    this.rooms.set(data.rooms || []);
    this.platform.set(!!data.platform);
    this.roomsReady.set(true);
  }
  async manage(action: string, room: string, target: string) {
    this.closeDevices();
    await this.store.manage(
      this.admin.currentUser!,
      action,
      room,
      target,
      this.rooms().find((r) => r.room === room),
    );
    await this.refresh();
    this.notice.set('Saved · ' + room);
  }
  viewDevices(item: Managed) {
    this.closeDevices();
    this.viewing.set(item.room);
    this.stopDevices = this.store.watchDevices(
      item,
      (rows) => this.devices.set(rows),
      () => {
        this.closeDevices();
        this.error.set('Refresh your rooms first.');
      },
    );
  }
  closeDevices() {
    this.stopDevices?.();
    this.viewing.set('');
    this.devices.set([]);
  }
  revokeDevice(uid: string) {
    return this.run(async () => {
      await remove(this.store.grant(this.viewing(), uid));
      this.notice.set('Device removed.');
    });
  }
  startPair(room: string) {
    return this.run(async () => {
      if (!roomOK(room))
        throw new AccessIssue('Enter the room name to pair this device.');
      if (!this.auth.currentUser) await signInAnonymously(this.auth);
      const uid = this.auth.currentUser!.uid;
      const grant = this.store.grant(room, uid);
      const epoch = await this.store.epoch(room);
      if (epoch && (await get(grant)).val()?.epoch === epoch) {
        location.replace(this.link(room));
        return;
      }
      const { code, request } = await this.pairs.request(room, uid, this.label);
      this.now.set(Date.now() + this.offset);
      this.pairing.set({ room, code, request });
      this.stopPair = onValue(grant, (s) => {
        if (this.pairing()?.code === code && s.val()?.epoch === request.epoch)
          location.replace(this.link(room));
      });
    });
  }
  cancelPair() {
    const p = this.pairing();
    this.stopPair?.();
    this.pairing.set(null);
    if (p && p.request.at + 120000 > Date.now() + this.offset)
      void this.pairs.cancel(p.room, p.code).catch(() => {
        this.error.set('Request may remain valid until its two-minute expiry.');
      });
  }
  checkPair(input: string) {
    return this.run(async () => {
      const code = normal(input);
      const request = await this.pairs.lookup(
        this.room(),
        code,
        Date.now() + this.offset,
      );
      this.matching.set({ code, request });
    });
  }
  acceptPair() {
    return this.run(async () => {
      const current = this.matching();
      if (!current) return;
      await this.pairs.approve(
        this.room(),
        current.code,
        current.request,
        this.uid(),
      );
      this.matching.set(null);
      this.notice.set(current.request.label + ' joined ' + this.room() + '.');
    });
  }
  async openLeader() {
    // Close the outlet before navigation so live controls never mount early.
    this.leading.set(true);
    try {
      const ok = await this.router.navigate(['/song-leader'], {queryParams: {room: this.room()}});
      if (!ok) this.leading.set(leaderRoute());
      return ok;
    } catch (error) {
      this.leading.set(leaderRoute());
      throw error;
    }
  }
  watchControl() {
    if (this.watching || !this.leading() || this.phase() !== 'member') return;
    this.watching = true;
    this.catalogue.startLeaders();
    this.leadership = new SparkLeadership(
      this.store,
      this.room(),
      this.epoch,
      this.uid(),
    );
    this.leadership.watch(
      (state) => {
        const waiting = !!this.waiting();
        this.now.set(Date.now() + this.offset);
        this.control.set(state);
        this.controlReady.set(true);
        const mine = this.me();
        this.catalogue.lockedLeader.set(mine?.id || '');
        if (mine) {
          this.catalogue.selectedLeader.set(mine.id);
          // Song search, lyrics and keys load separately from profile selection.
          this.catalogue.start();
        }
        if (waiting && !this.waiting() && !mine)
          this.notice.set('Request declined or cancelled.');
        if (this.joined && !mine)
          this.notice.set('Your leadership session has ended.');
        this.joined = !!mine;
      },
      () => {
        this.controlReady.set(false);
        this.control.set({});
        this.error.set('Rejoin the room to check leadership.');
      },
    );
    const beat = async () => {
      this.now.set(Date.now() + this.offset);
      const mine = this.me();
      if (!mine) this.catalogue.lockedLeader.set('');
      if (!this.leading() || !mine || Date.now() - this.lastBeat < 35000)
        return;
      this.lastBeat = Date.now();
      try {
        if (!this.chair())
          await this.leadership.act('lead', false, false, '', mine);
        else await this.leadership.act('heartbeat', this.primary(), true, '');
      } catch {
        this.lastBeat = 0;
      }
    };
    setInterval(() => void beat(), 5000);
    window.addEventListener('focus', () => void beat());
  }
  command(action: string, target = '', profile = '') {
    return this.run(async () => {
      await this.leadership.act(
        action,
        this.primary(),
        !!this.chair(),
        target,
        this.catalogue.leaders()[profile],
      );
      if (action === 'leave') this.notice.set('You have left the controls.');
    });
  }
  async release() {
    try {
      await this.leadership.act('leave', this.primary(), true, '');
    } catch {
      /* Expires automatically. */
    }
  }
}
