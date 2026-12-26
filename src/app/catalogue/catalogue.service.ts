import { catalogueCache } from './catalogue-cache';
import { Injectable, computed, signal } from '@angular/core';
import { SongSearchIndex } from './song-search';
import {
  Database,
  onValue,
  ref,
  update,
  runTransaction,
  set,
} from 'firebase/database';
import {
  CatalogueBook,
  CatalogueSong,
  LeaderProfile,
  SongOverride,
  effectiveSong,
  readSourceSong,
  CORE_BOOKS,
  CUSTOM_BOOK,
  parseLyrics,
} from './catalogue-model';

import { KIROHO, reservedForKiroho } from './kiroho';
import { StoredBook, libraryCatalogueBook, reservedForLibrary } from './songbook-library';
import { readStoredBooks } from './songbook-store';

@Injectable({ providedIn: 'root' })
export class CatalogueService {
  readonly source = signal<Record<string, CatalogueSong>>({});
  readonly books = signal<CatalogueBook[]>([]);
  private readonly custom = signal<Record<string, CatalogueSong>>({});
  private readonly hasKiroho = computed(() =>
    Object.values(this.source()).some(song => song?.book === KIROHO.bookId),
  );
  // Songbooks downloaded to this device. Never written to the room database.
  readonly library = signal<StoredBook[]>([]);
  private libraryLoad?: Promise<void>;
  readonly searchableBooks = computed(() => [
    ...this.books(),
    ...(this.hasKiroho() ? [KIROHO] : []),
    ...this.library().map(book => libraryCatalogueBook(book.info)),
  ]);
  readonly availableBooks = computed(() =>
    Object.keys(this.custom()).length ? [CUSTOM_BOOK, ...this.searchableBooks()] : this.searchableBooks(),
  );
  readonly overrides = signal<Record<string, SongOverride>>({});
  readonly leaders = signal<Record<string, LeaderProfile>>({});
  readonly keys = signal<Record<string, Record<string, string>>>({});
  readonly lockedLeader = signal('');
  readonly selectedLeader = signal('');
  readonly enabledBooks = signal<number[]>([...CORE_BOOKS]);
  readonly activeLeader = computed<LeaderProfile | null>(
    () => this.leaders()[this.selectedLeader()] ?? null,
  );
  readonly songs = computed(() =>
    [...Object.values(this.source()), ...Object.values(this.custom()),
      ...this.library().flatMap(book => book.songs)]
      .filter(Boolean)
      .map((s) => effectiveSong(s, this.overrides()[s.songId])),
  );
  // Shared across picker instances; key/profile/cue changes do not rebuild it.
  readonly searchIndex = computed(() => new SongSearchIndex(this.songs()));
  readonly leadersReady = signal(false);
  readonly leaderLoadError = signal('');
  private rosterStarted = false;
  private readonly catalogueLoaded = signal(false);
  readonly ready = computed(() => this.leadersReady() && this.catalogueLoaded());
  readonly loading = signal(false);
  readonly pending = signal(0);
  private readonly writes = new Set<Promise<unknown>>();
  readonly progress = signal('');
  readonly error = signal('');
  readonly lastSync = signal<number | null>(null);
  private db?: Database;
  private path = '';
  private room = '';
  private requested = false;
  private cacheKey = '';
  private cacheTimer?: ReturnType<typeof setTimeout>;
  private listening = false;
  private writable: () => boolean = () => false;

  configure(db: Database, room: string, writable: () => boolean): void {
    this.db = db;
    this.cacheKey = `${db.app.options.databaseURL}|${room}|${typeof location !== 'undefined' ? new URLSearchParams(location.search).get('backend') || 'live' : 'test'}`;
    this.room = room;
    this.path = `musifyV2/catalogues/${room}`;
    this.writable = writable;
    try {
      this.selectedLeader.set(
        localStorage.getItem(`musify:leader:${room}`) || '',
      );
      const selected = JSON.parse(
        localStorage.getItem(`musify:books:${room}`) || '[]',
      );
      this.enabledBooks.set([
        ...new Set([
          ...CORE_BOOKS,
          ...(Array.isArray(selected) ? selected.filter(Number.isInteger) : []),
        ]),
      ]);
    } catch {
      /* Device preferences are optional. */
    }
    if (this.requested) this.start();
  }
  // Read just the roster; a confirmed empty roster is also ready.
  startLeaders(): void {
    if (!this.db || this.rosterStarted) return;
    this.rosterStarted = true;
    this.leaderLoadError.set('');
    onValue(ref(this.db, this.path + '/leaders'), snapshot => {
      this.leaders.set(snapshot.val() || {});
      this.leadersReady.set(true);
    }, () => {
      this.rosterStarted = false;
      this.leadersReady.set(false);
      this.leaderLoadError.set('Could not load names. Check your room access.');
    });
  }

  start(): void {
    this.requested = true;
    void this.loadLibrary();
    if (!this.db || this.listening) return;
    this.listening = true;
    this.startLeaders();
    // Separate from the live room: cues never re-download the catalogue.
    const loaded = new Set<string>();
    // Warm cached results without ever replacing a newer Firebase snapshot.
    void catalogueCache(this.cacheKey).then((cached) => {
      if (!cached || cached.version !== 1) return;
      if (!loaded.has('customSongs')) this.custom.set(cached.customSongs || {});
      if (!loaded.has('source')) this.source.set(cached.source || {});
      if (!loaded.has('overrides')) this.overrides.set(cached.overrides || {});
      if (!loaded.has('meta')) {
        this.books.set(cached.books || []);
        this.lastSync.set(cached.lastSync || null);
      }
    });
    const persist = () => {
      if (!['source', 'customSongs', 'overrides', 'meta'].every((key) => loaded.has(key))) return;
      clearTimeout(this.cacheTimer);
      this.cacheTimer = setTimeout(() => void catalogueCache(this.cacheKey, {
        version: 1, source: this.source(), customSongs: this.custom(), overrides: this.overrides(),
        books: this.books(), lastSync: this.lastSync(),
      }), 300);
    };
    const listen = (child: string, apply: (data: any) => void) =>
      onValue(
        ref(this.db!, `${this.path}/${child}`),
        (snapshot) => {
          apply(snapshot.val());
          loaded.add(child);
          this.catalogueLoaded.set(['source', 'customSongs', 'meta', 'overrides', 'keys'].every(key => loaded.has(key)));
          if (['source', 'customSongs', 'overrides', 'meta'].includes(child)) persist();
        },
        (error) => this.error.set(`Catalogue could not load: ${error.message}`),
      );
    listen('customSongs', (data) => this.custom.set(data || {}));
    listen('source', (data) => {
      if (JSON.stringify(this.source()) !== JSON.stringify(data || {})) this.source.set(data || {});
    });
    listen('meta', (data) => {
      this.books.set(
        Object.values<CatalogueBook>(data?.books || {}).filter(Boolean),
      );
      this.lastSync.set(data?.lastSync || null);
    });
    listen('overrides', (data) => {
      if (JSON.stringify(this.overrides()) !== JSON.stringify(data || {})) this.overrides.set(data || {});
    });
    listen('keys', (data) => this.keys.set(data || {}));
  }
  // Read the downloaded books once. Room songs still work if storage is blocked.
  loadLibrary(): Promise<void> {
    return this.libraryLoad ??= readStoredBooks().then(
      books => { if (books.length) this.library.set(books); },
      () => undefined,
    );
  }
  addLibraryBook(book: StoredBook): void {
    this.library.update(books => [...books.filter(b => b.info.key !== book.info.key), book]);
    this.toggleBook(libraryCatalogueBook(book.info).bookId, true);
  }
  removeLibraryBook(key: string, bookId: number): void {
    this.library.update(books => books.filter(b => b.info.key !== key));
    this.toggleBook(bookId, false);
  }
  chooseLeader(id: string): void {
    if (this.lockedLeader() || (id && !this.leaders()[id])) return;
    this.selectedLeader.set(id);
    try {
      localStorage.setItem(`musify:leader:${this.room}`, id);
    } catch {}
  }
  async createLeader(name: string): Promise<void> {
    if (!this.db || !this.leadersReady() || !this.writable()) {
      throw new Error('Wait for the room connection before adding a leader.');
    }
    const clean = name.trim();
    if (!clean || clean.length > 80)
      throw new Error('Enter a name of 1–80 characters.');
    const existing = Object.values(this.leaders()).find(
      (p) => p.name.toLowerCase() === clean.toLowerCase(),
    );
    if (existing) {
      this.chooseLeader(existing.id);
      return;
    }
    const id = crypto.randomUUID();
    const profile = { id, name: clean };
    await this.track(set(ref(this.db!, `${this.path}/leaders/${id}`), profile));
    this.leaders.update((map) => ({ ...map, [id]: profile }));
    this.chooseLeader(id);
  }
  toggleBook(id: number, enabled: boolean): void {
    this.enabledBooks.update((ids) => [
      ...new Set([
        ...CORE_BOOKS,
        ...(enabled ? [...ids, id] : ids.filter((n) => n !== id)),
      ]),
    ]);
    try {
      localStorage.setItem(
        `musify:books:${this.room}`,
        JSON.stringify(this.enabledBooks()),
      );
    } catch {}
  }
  preferredKey(songId: number, leaderId = this.selectedLeader()): string {
    return this.keys()[leaderId]?.[songId] || '';
  }
  otherKeys(songId: number): { name: string; key: string }[] {
    return Object.values(this.leaders())
      .filter(
        (p) =>
          p.id !== this.selectedLeader() && this.preferredKey(songId, p.id),
      )
      .map((p) => ({ name: p.name, key: this.preferredKey(songId, p.id) }));
  }
  async rememberFirstKey(
    songId: number,
    key: string,
    leaderId = this.selectedLeader(),
  ): Promise<void> {
    this.requireWrite();
    this.checkLeaderKey(leaderId, key);
    const result = await this.track(
      runTransaction(
        ref(this.db!, `${this.path}/keys/${leaderId}/${songId}`),
        (current) => current || key,
        { applyLocally: false },
      ),
    );
    this.keys.update((map) => ({
      ...map,
      [leaderId]: { ...map[leaderId], [songId]: result.snapshot.val() },
    }));
  }
  async setPreferredKey(songId: number, key: string): Promise<void> {
    this.requireWrite();
    const leaderId = this.selectedLeader();
    this.checkLeaderKey(leaderId, key);
    await this.track(
      set(ref(this.db!, `${this.path}/keys/${leaderId}/${songId}`), key),
    );
  }
  async addCustomSong(title: string, lyrics: string): Promise<{song: CatalogueSong; created: boolean}> {
    this.requireWrite();
    title = title.trim();
    lyrics = lyrics.replace(/\r\n?/g, '\n').trim();
    if (!title || title.length > 180) throw new Error('Enter a title of up to 180 characters.');
    if (lyrics.length > 50000 || !parseLyrics(lyrics).some(block => block.text.trim()))
      throw new Error('Enter lyrics of up to 50,000 characters, including at least one line to sing.');

    const matches = (song: CatalogueSong) =>
      song.title.trim().toLowerCase() === title.toLowerCase() && song.lyrics.trim() === lyrics;
    const existing = this.songs().find(s => s.book === CUSTOM_BOOK.bookId && matches(s));
    if (existing) return {song: existing, created: false};

    // Reserve only the new song's slot. Two devices can propose the same
    // number; the loser reuses identical content or moves to the next slot.
    let number = Object.values(this.custom()).reduce((n, song) => Math.max(n, song.songNo), 0);
    for (let attempt = 0; attempt < 12; attempt++) {
      this.requireWrite();
      number++;
      const song: CatalogueSong = {
        songId: -number, songNo: number, book: CUSTOM_BOOK.bookId, title, lyrics, alias: '',
      };
      const result = await this.track(runTransaction(
        ref(this.db!, `${this.path}/customSongs/${song.songId}`),
        current => current == null ? song : undefined,
        { applyLocally: false },
      ));
      if (result.committed) return {song, created: true};
      const taken = result.snapshot.val() as CatalogueSong | null;
      if (taken) {
        const effective = effectiveSong(taken, this.overrides()[taken.songId]);
        if (matches(effective)) return {song: effective, created: false};
      }
    }
    throw new Error('Several songs were added together. Try saving again.');
  }

  async saveOverride(
    songId: number,
    patch: Partial<SongOverride>,
  ): Promise<void> {
    this.requireWrite();
    const source = this.custom()[songId] ?? this.source()[songId] ??
      this.library().flatMap(book => book.songs).find(song => song.songId === songId);
    if (!source) throw new Error('Song no longer available.');
    if (source.book === CUSTOM_BOOK.bookId && patch.lyrics !== undefined &&
        (patch.lyrics.length > 50000 || !parseLyrics(patch.lyrics).some(b => b.text.trim()))) {
      throw new Error('Keep at least one line of lyrics, up to 50,000 characters.');
    }
    const updates: Record<string, string | null> = {};
    for (const field of ['title', 'lyrics', 'notes'] as const) {
      if (patch[field] === undefined) continue;
      const value = patch[field]!;
      if (field === 'title' && !value.trim())
        throw new Error('The title cannot be empty.');
      updates[field] =
        field !== 'notes' && value === source[field] ? null : value;
    }
    await this.track(
      update(ref(this.db!, `${this.path}/overrides/${songId}`), updates),
    );
  }
  async useSource(songId: number): Promise<void> {
    if (songId < 0) throw new Error('Custom songs have no SongLib original.');
    this.requireWrite();
    await this.track(
      update(ref(this.db!, `${this.path}/overrides/${songId}`), {
        title: null,
        lyrics: null,
      }),
    );
  }
  async importKiroho(songs: CatalogueSong[]): Promise<void> {
    if (this.loading()) throw new Error('Wait for the current import to finish.');
    this.requireWrite();
    const changes: Record<string, CatalogueSong> = {};
    for (const song of songs) {
      const current = this.source()[song.songId];
      if (song.book !== KIROHO.bookId || !reservedForKiroho(song.songId) ||
          (current && (current.book !== song.book || current.songNo !== song.songNo)))
        throw new Error('Unexpected song ID for hymn ' + song.songNo + '.');
      if (!current || current.title !== song.title || current.lyrics !== song.lyrics)
        changes['source/' + song.songId] = song;
    }
    this.loading.set(true);
    this.error.set('');
    this.progress.set('Saving Nyimbo Cia Kiroho…');
    try {
      const count = Object.keys(changes).length;
      if (count) await this.track(update(ref(this.db!, this.path), changes));
      this.toggleBook(KIROHO.bookId, true);
      this.progress.set('Nyimbo Cia Kiroho · ' + songs.length + ' checked · ' + count + ' updated');
    } catch (error) {
      this.progress.set('');
      throw error;
    } finally {
      this.loading.set(false);
    }
  }
  async refresh(): Promise<void> {
    if (this.loading()) return;
    this.loading.set(true);
    this.error.set('');
    try {
      this.requireWrite();
      const books = await this.fetchJson('/books');
      if (
        !Array.isArray(books) ||
        !books.length ||
        books.some(
          (b) => !Number.isInteger(b.bookId) || typeof b.title !== 'string',
        )
      )
        throw new Error('Invalid songbook response. Try again later.');
      const imported: Record<string, CatalogueSong> = {};
      for (let index = 0; index < books.length; index++) {
        const book = books[index];
        let page = 1,
          more = true;
        while (more) {
          this.progress.set(
            `${index + 1}/${books.length} · ${book.title} · page ${page}`,
          );
          const payload = await this.fetchJson(
            `/songs/books/${book.bookId}?page=${page}&limit=1000`,
            true,
          );
          if (payload === null) break; // Empty book returns 404 in SongLib.
          if (
            !Array.isArray(payload.data) ||
            !payload.pagination ||
            typeof payload.pagination.hasMore !== 'boolean'
          )
            throw new Error(
              'Invalid song response. Nothing has been imported.',
            );
          for (const raw of payload.data) {
            const song = readSourceSong(raw);
            if (reservedForKiroho(song.songId) || song.book === KIROHO.bookId)
              throw new Error('SongLib returned an ID reserved for Nyimbo Cia Kiroho.');
            if (reservedForLibrary(song.songId))
              throw new Error('SongLib returned an ID reserved for the songbook library.');
            if (song.book !== book.bookId)
              throw new Error('Unexpected songbook in response.');
            imported[song.songId] = song;
          }
          more = payload.pagination.hasMore;
          if (more && !payload.data.length)
            throw new Error('SongLib pagination did not advance.');
          if (++page > 100)
            throw new Error('Too many catalogue pages. Try again later.');
        }
      }
      this.requireWrite();
      const changes: Record<string, unknown> = {};
      // Update individual source entries; never touch overrides, keys or removed-source songs.
      for (const [id, song] of Object.entries(imported))
        if (JSON.stringify(song) !== JSON.stringify(this.source()[id]))
          changes[`source/${id}`] = song;
      changes['meta/books'] = Object.fromEntries(
        books.map((b) => [
          b.bookId,
          { bookId: b.bookId, title: b.title, subTitle: b.subTitle || '' },
        ]),
      );
      changes['meta/lastSync'] = Date.now();
      await this.track(update(ref(this.db!, this.path), changes));
      this.progress.set(
        `Catalogue up to date · ${Object.keys(imported).length.toLocaleString()} songs checked`,
      );
    } catch (error) {
      this.error.set(
        error instanceof Error ? error.message : 'Import failed. Try again.',
      );
    } finally {
      this.loading.set(false);
    }
  }
  async flush(): Promise<void> {
    await Promise.all([...this.writes]);
  }
  private async track<T>(write: Promise<T>): Promise<T> {
    this.writes.add(write);
    this.pending.update((n) => n + 1);
    try {
      return await write;
    } finally {
      this.writes.delete(write);
      this.pending.update((n) => n - 1);
    }
  }
  private async fetchJson(path: string, emptyBook = false): Promise<any> {
    const response = await fetch('https://songlive.vercel.app/api/v2' + path, {
      signal: AbortSignal.timeout(30000),
    });
    if (emptyBook && response.status === 404) {
      const body = await response.json();
      if (body.error === 'No songs found for the specified books') return null;
    }
    if (!response.ok)
      throw new Error(
        `SongLib request failed (${response.status}). Your existing catalogue is unchanged. Please retry later.`,
      );
    return response.json();
  }
  private checkLeaderKey(id: string, key: string): void {
    if (!this.leaders()[id]) throw new Error('Choose who is leading first.');
    if (
      ![
        'C',
        'C#',
        'D',
        'D#',
        'E',
        'F',
        'F#',
        'G',
        'G#',
        'A',
        'Bb',
        'B',
      ].includes(key)
    )
      throw new Error('Choose a valid key.');
  }
  private requireWrite(): void {
    if (!this.db || !this.ready() || !this.writable())
      throw new Error(
        'Wait for the church connection before saving catalogue changes.',
      );
  }
  readonly allBooksEnabled = computed(() => {
    const ids = [
      ...new Set([
        ...CORE_BOOKS,
        ...this.searchableBooks().map((book) => book.bookId),
      ]),
    ];

    return (
      this.searchableBooks().length > 0 &&
      ids.every((id) => this.enabledBooks().includes(id))
    );
  });

  toggleAllBooks(): void {
    const next = this.allBooksEnabled()
      ? [...CORE_BOOKS]
      : [
        ...new Set([
          ...CORE_BOOKS,
          ...this.searchableBooks().map((book) => book.bookId),
        ]),
      ];

    this.enabledBooks.set(next);

    try {
      localStorage.setItem(
        `musify:books:${this.room}`,
        JSON.stringify(next),
      );
    } catch {
      // Search still works if device preferences cannot be stored.
    }
  }
}
