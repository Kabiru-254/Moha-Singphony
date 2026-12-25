import { bandDisplay, bandCue } from '../projection/band-display';
import { RoomAccessService } from '../access/room-access.service';
import {
  ProjectionAction,
  ProjectionKeyChange,
  reduceProjection,
  reduceProjectionPerformance,
} from '../projection/projection-reducer';
import { displayFrame } from '../projection/public-display';
import type { LiveServiceSnapshot } from './song.service';
import { CatalogueService } from '../catalogue/catalogue.service';
import { computed, Injectable, NgZone, signal } from '@angular/core';
import { initializeApp } from 'firebase/app';
import {
  Database,
  getDatabase,
  onValue,
  ref,
  update,
  runTransaction,
  serverTimestamp,
} from 'firebase/database';
import {
  recordProjectionDiagnostic,
  recordProjectionReceipt,
  traceProjectionTransaction,
} from '../projection/projection-diagnostics';

import { Message, MessageService } from './message.service';

import { Setlist, SongService } from './song.service';

interface RealtimeConfig {
  firebaseDatabaseUrl: string;
  apiKey?: string;
  authDomain?: string;
  appId?: string;
  projectId?: string;
  roomId?: string;
  catalogueId?: string;
}
interface ProjectionCuePacket {
  id: string;
  committedAt: number;
  messages: Message[];
}

interface ProjectionKeySave {
  id: string;
  setlistId: string;
  changes: ProjectionKeyChange[];
}

@Injectable({
  providedIn: 'root',
})
export class RealtimeSyncService {
  readonly connected = signal(false);
  readonly ready = signal(false);

  // Number of writes awaiting Firebase confirmation.
  readonly pending = signal(0);

  readonly failed = signal(false);
  readonly error = signal('');

  readonly mode = signal('MOHA Singphony');
  readonly room = signal('local-test');

  private db?: Database;
  private path = '';
  private initialized = false;
  readonly configUnavailable = signal(false);
  readonly checkingConfig = signal(false);
  readonly configIssue = signal<'connection' | 'configuration'>('connection');

  readonly deviceOffline = signal(
    typeof navigator !== 'undefined' && navigator.onLine === false,
  );
  private readonly interrupted = signal(this.deviceOffline());
  private connectedBefore = false;

  // An initial false from .info/connected is normal. Block immediately on
  // a real disconnect, but allow a normal first connection to start quietly.
  readonly controlsPaused = computed(() =>
    this.deviceOffline() ||
    this.configUnavailable() ||
    (this.interrupted() && (
      !this.connected() || (!this.ready() && !this.error())
    )),
  );

  setDeviceOnline(online: boolean): void {
    this.deviceOffline.set(!online);
    if (!online) this.interrupted.set(true);
    // An online event alone never marks the Firebase connection as ready.
    // The configuration retry listener and the SDK handle their own retries.
  }

  // Retry only when the configuration failed before Firebase was created.
  // After startup the Firebase SDK owns reconnection.
  readonly retryConfig = (): void => {
    if (!this.configUnavailable() || this.checkingConfig() || this.db) return;
    window.removeEventListener('online', this.retryConfig);
    this.error.set('');
    this.initialized = false;
    void this.initFromConfig();
  };
  // Only writes that change live service state or invitation state.
  private readonly pendingLiveWrites = new Set<Promise<void>>();

  private serverTimeOffset = 0;
  private lastProjectionCueId = '';

// Saved-key copies run in order, separately from navigation.
  private keySaveTail: Promise<void> = Promise.resolve();

  private readonly failedKeySaves =
    new Map<string, ProjectionKeySave>();

  readonly setlistsReady = signal(false);

  private liveLoaded = false;
  private invitationLoaded = false;

  private readonly clientId =
    crypto.randomUUID?.() ??
    `client_${Date.now()}_${Math.random().toString(36).slice(2)}`;

  private updates: Record<string, unknown> = {};
  private failedUpdates: Record<string, unknown> = {};

  private scheduled = false;

  private knownLists: Record<string, Setlist> = {};

  private readonly pendingWrites = new Set<Promise<void>>();

  private messagesLoaded = false;
  private seenMessages = new Set<string>();

  private cueSlot = 0;

  constructor(
    public access: RoomAccessService,
    private catalogue: CatalogueService,
    private messages: MessageService,
    private songs: SongService,
    private zone: NgZone,
  ) {}

  get canSend(): boolean {
    const editsSavedSetlists =
      /\/(song-leader|song-list-creation)(\/|$)/.test(
        location.pathname,
      );

    return (
      this.access.phase() === "member" &&
      !this.controlsPaused() &&
      this.connected() &&
      this.ready() &&
      !this.error() &&
      (!editsSavedSetlists || this.setlistsReady())
    );
  }

  async initFromConfig(): Promise<void> {
    if (this.initialized) {
      return;
    }

    this.initialized = true;

    try {
      let config: RealtimeConfig;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      this.checkingConfig.set(true);
      let badConfig = false;
      try {
        const response = await fetch('/config.json', {
          cache: 'no-store',
          headers: { 'ngsw-bypass': 'true' },
          signal: controller.signal,
        });
        if (!response.ok) {
          badConfig = response.status >= 400 && response.status < 500;
          throw new Error('Configuration request failed.');
        }
        const data = await response.json();
        if (!data?.realtime || typeof data.realtime !== 'object' || !data.realtime.firebaseDatabaseUrl) {
          badConfig = true;
          throw new Error('Invalid realtime configuration.');
        }
        config = data.realtime;
        if (this.configUnavailable()) this.interrupted.set(true);
        this.configUnavailable.set(false);
        window.removeEventListener('online', this.retryConfig);
      } catch (err) {
        const invalid = badConfig || err instanceof SyntaxError;
        this.configIssue.set(invalid ? 'configuration' : 'connection');
        this.configUnavailable.set(true);
        this.error.set(invalid
          ? 'Musify configuration unavailable.'
          : 'Cannot connect to Musify.');
        window.addEventListener('online', this.retryConfig, { once: true });
        return;
      } finally {
        clearTimeout(timeout);
        this.checkingConfig.set(false);
      }

      if (!config.apiKey || !config.authDomain || !config.projectId || !config.appId) {
        throw new Error('Complete the Firebase web settings in config.json.');
      }
      const app = initializeApp({
        apiKey: config.apiKey, appId: config.appId, authDomain: config.authDomain,
        databaseURL: config.firebaseDatabaseUrl, projectId: config.projectId,
      }, 'musify-device');
      const db = getDatabase(app);
      if (!await this.access.open(app, db)) return;
      this.db = db;
      const roomId = this.access.room();
      this.room.set(roomId);
      this.mode.set('MOHA Singphony');
      this.path = 'musifyV2/rooms/' + roomId;
      this.listenForConnection();
      this.catalogue.configure(this.db, roomId, () => this.canSend);
      // Request names ahead of setlists and song data on both entry paths.
      if (this.access.leading() || ['/', '/role-selection', '/role-selection/'].includes(location.pathname)) {
        this.catalogue.startLeaders();
      }
      this.access.watchControl();
      this.listenForState();
      this.listenForMessages();
      this.bindLocalChanges();
      this.registerPendingSaveWarning();
    } catch (error) {
      this.access.phase.set("error");
      // Surface setup/validation errors separately from a connection loss.
      if (!this.connectedBefore) this.interrupted.set(false);
      this.error.set(this.errorMessage(error));
    }
  }

  // --------------------------------------------------
  // Incoming Firebase updates
  // --------------------------------------------------

  private listenForConnection(): void {
    if (!this.db) return;

    onValue(
      ref(this.db, '.info/serverTimeOffset'),
      (snapshot) => {
        const offset = Number(snapshot.val());

        this.serverTimeOffset =
          Number.isFinite(offset) ? offset : 0;
      },
    );

    const firstConnectionTimer = setTimeout(() => {
      if (!this.connectedBefore && !this.error()) this.interrupted.set(true);
    }, 10000);

    onValue(
      ref(this.db, '.info/connected'),
      (snapshot) => {
        this.zone.run(() => {
          const online = snapshot.val() === true;
          if (online) {
            clearTimeout(firstConnectionTimer);
            this.connectedBefore = true;
          } else if (this.connectedBefore) {
            this.interrupted.set(true);
          }
          this.connected.set(online);
        });
      },
    );
  }

  private listenForState(): void {
    if (!this.db) return;

    const updateReady = () => {
      this.ready.set(
        this.liveLoaded && this.invitationLoaded,
      );
    };

    const listen = (
      child: string,
      apply: (value: any) => void,
    ) => {
      onValue(
        ref(this.db!, `${this.path}/${child}`),
        (snapshot) => {
          this.zone.run(() => apply(snapshot.val()));
        },
        (error) => {
          this.zone.run(() => {
            this.error.set(
              `Could not load ${child}: ${error.message}`,
            );
          });
        },
      );
    };

    listen('live', (value) => {
      const receivedAt = performance.now();
      const initialSnapshot = !this.liveLoaded;

      if (
        initialSnapshot ||
        value?._originId !== this.clientId ||
        !!value?._projectionRevision
      ) {
        this.songs.ingestLive(value || null);
      }

      this.receiveProjectionCues(
        value?._projectionCue ?? null,
        initialSnapshot,
      );

      this.liveLoaded = true;
      updateReady();

      // Diagnostic frame callbacks should not trigger extra
      // Angular change-detection cycles.
      this.zone.runOutsideAngular(() => {
        recordProjectionReceipt(
          value?._projectionRevision,
          receivedAt,
          initialSnapshot,
        );
      });
    });

    listen('invitation', (value) => {
      this.songs.ingestInvitation(value ?? null);
      this.invitationLoaded = true;
      updateReady();
    });

    // Preparation data has separate subscriptions.
    listen('setlists', (value) => {
      const next = value || {};

      if (
        !this.setlistsReady() ||
        JSON.stringify(next) !== JSON.stringify(this.knownLists)
      ) {
        this.knownLists = next;
        this.songs.setSetlistsFromRemote(next);
      }

      this.setlistsReady.set(true);
    });

    listen('templates', (value) => {
      this.songs.templates$.next(value ?? {});
    });

    listen('projectionPreview', (value) => {
      this.songs.ingestProjectionPreview(value ?? null);
    });
  }



  private listenForMessages(): void {
    if (!this.db) {
      return;
    }

    onValue(
      ref(this.db, `${this.path}/cues`),
      (snapshot) => {
        this.zone.run(() => {
          const values = Object.values(snapshot.val() || {}) as Message[];

          for (const message of values) {
            if (!message?.id) {
              continue;
            }

            // The initial snapshot contains existing cues.
            // Remember them without replaying them.
            if (!this.messagesLoaded) {
              this.seenMessages.add(message.id);
              continue;
            }

            if (this.seenMessages.has(message.id)) {
              continue;
            }

            this.seenMessages.add(message.id);

            const sentByThisDevice = message.originId === this.clientId;

            const stillVisible = (message.expiresAt || 0) > Date.now();

            if (!sentByThisDevice && stillVisible) {
              this.messages.receiveExternalMessage(message);
            }
          }

          this.messagesLoaded = true;

          // Bound the device's duplicate-tracking memory.
          if (this.seenMessages.size > 1000) {
            this.seenMessages = new Set(
              values
                .filter((message) => !!message?.id)
                .map((message) => message.id),
            );
          }
        });
      },
      (error) => {
        this.zone.run(() => {
          this.error.set(`Message access failed: ${error.message}`);
        });
      },
    );
  }

  // --------------------------------------------------
  // Outgoing local changes
  // --------------------------------------------------

  private bindLocalChanges(): void {
    this.songs.songStarted$.subscribe((song) => {
      const leader = this.catalogue.activeLeader();
      if (
        leader &&
        song.catalogueId &&
        !this.catalogue.preferredKey(song.catalogueId, leader.id)
      ) {
        void this.catalogue
          .rememberFirstKey(song.catalogueId, song.keys[0], leader.id)
          .catch((error) =>
            this.catalogue.error.set(
              `Starting key was not saved: ${this.errorMessage(error)}`,
            ),
          );
      }
    });
    this.songs.invitationLocal$.subscribe((patch) => {
      for (const [key, value] of Object.entries(patch))
        this.queue(`invitation/${key}`, value);
    });
    this.songs.templatesLocal$.subscribe(({ id, value }) =>
      this.queue(`templates/${id}`, value),
    );
    this.songs.setlistsLocal$.subscribe((map) => {
      const ids = new Set([
        ...Object.keys(this.knownLists),
        ...Object.keys(map),
      ]);

      // Write only changed setlists instead of replacing
      // the entire collection on every edit.
      for (const id of ids) {
        const nextValue = JSON.stringify(map[id]);
        const previousValue = JSON.stringify(this.knownLists[id]);

        if (nextValue !== previousValue) {
          this.queue(`setlists/${id}`, map[id] ?? null);
        }
      }

      this.knownLists = structuredClone(map);
    });

    this.songs.liveLocal$.subscribe(() => {
      this.queue('live', this.songs.snapshot());
    });
    this.songs.projectionPreviewLocal$.subscribe((preview) => {
      this.queue('projectionPreview', preview);
    });

    // Important: subscribe to messagesLocal$, not messages$.
    // Received messages must never be published back to Firebase.
    this.messages.messagesLocal$.subscribe((message) => {
      if (!this.canSend || !this.access.admitted()) {
        this.error.set('Not connected. This cue was not delivered.');
        return;
      }

      // Rolling transient buffer with at most 128 slots.
      // Each message still has its own ID for duplicate detection.
      const slot = (Date.now() + this.cueSlot++) % 128;

      const compact = bandCue(message, serverTimestamp());
      if (compact) this.queue('bandCue', compact);
      this.queue(`cues/${slot}`, {
        ...message,
        ...(this.access.leading() && this.access.me() ? { leaderName: this.access.me()!.name } : {}),
        originId: this.clientId,
      });
    });
  }

  private queue(path: string, value: unknown): void {
    this.updates[path] = value;

    if (this.scheduled) {
      return;
    }

    this.scheduled = true;

    // Group synchronous changes from a single action.
    // For example: updated setlist keys + updated live state.
    queueMicrotask(() => {
      this.scheduled = false;
      this.sendBatch();
    });
  }

  private sendBatch(): void {
    if (
      !this.db ||
      Object.keys(this.updates).length === 0
    ) {
      return;
    }

    const data: Record<string, unknown> = JSON.parse(
      JSON.stringify({
        ...this.updates,
        _originId: this.clientId,
      }),
    );

    if (
      data['live'] &&
      typeof data['live'] === 'object'
    ) {
      const live = data['live'] as LiveServiceSnapshot;
      const fields = {...live, bandDisplay: bandDisplay(live),
        publicDisplay: displayFrame(live), _originId: this.clientId};
      if (live.ended) {
        data['live'] = fields;
      } else {
        // A leader edit must not write back an obsolete scripture cursor or owner.
        delete data['live'];
        for (const [name, value] of Object.entries(fields)) {
          if (name === 'desk' || name === 'projectionOptions' || name === 'projectionHidden') continue;
          if (name === 'publicDisplay' && (live.desk?.bible || live.desk?.deck)) continue;
          data['live/' + name] = value;
        }
        data['live/_projectionRevision'] = null;
        data['live/_projectionCue'] = null;
      }
    }

    const affectsLiveState = Object.keys(data).some(
      (path) =>
        path === 'live' ||
        path.startsWith('live/') ||
        path === 'invitation' ||
        path.startsWith('invitation/'),
    );

    this.updates = {};

    this.pending.update((count) => count + 1);

    const write = update(
      ref(this.db, this.path),
      data,
    )
      .then(() => {
        this.zone.run(() => {
          if (!this.failed()) {
            this.error.set('');
          }
        });
      })
      .catch((error) => {
        this.failedUpdates = {
          ...this.failedUpdates,
          ...data,
        };

        this.zone.run(() => {
          this.failed.set(true);

          this.error.set(
            `Save failed: ${this.errorMessage(error)}. ` +
            'Keep this window open and retry.',
          );
        });

        throw error;
      })
      .finally(() => {
        this.zone.run(() => {
          this.pending.update((count) => count - 1);

          this.pendingWrites.delete(write);
          this.pendingLiveWrites.delete(write);
        });
      });

    this.pendingWrites.add(write);

    if (affectsLiveState) {
      this.pendingLiveWrites.add(write);
    }

    void write.catch(() => {});
  }

  // --------------------------------------------------
  // Explicit saving and retry
  // --------------------------------------------------

  async project(action: ProjectionAction): Promise<void> {
    if (!this.db || !this.canSend) {
      throw new Error('Wait for the service connection.');
    }

    const revision = crypto.randomUUID();
    const preparationStartedAt = performance.now();

    this.sendBatch();

    const precedingWrites = [...this.pendingLiveWrites];

    await Promise.all(precedingWrites);

    recordProjectionDiagnostic(revision, 'before-transaction', {
      action: action.kind,
      precedingLiveWrites: precedingWrites.length,
      preparationMs: Math.round(
        performance.now() - preparationStartedAt,
      ),
      firebaseConnected: this.connected(),
      pendingWrites: this.pendingWrites.size,
    });

    if (this.error()) {
      throw new Error(this.error());
    }

    const withProjectionMetadata = (
      live: any,
      cues: Message[],
    ): any => {
      const messages = cues.map((cue, index) => ({
        ...cue,
        id: `${revision}_${index}`,
        originId: this.clientId,
      }));

      return JSON.parse(
        JSON.stringify({
          ...live,
          _originId: this.clientId,
          _projectionRevision: revision,
          // The TV frame commits with the slide, including transaction retries.
          bandDisplay: bandDisplay(live, messages, serverTimestamp()),
          publicDisplay: displayFrame(live),

          // State and cues commit together.
          // No second message write is required.
          _projectionCue: messages.length
            ? {
              id: revision,
              committedAt: serverTimestamp(),
              messages,
            }
            : null,
        }),
      );
    };

    const write = (async () => {
      let committed = false;

      let keyChanges: ProjectionKeyChange[] = [];
      let changedSetlistId = '';

      const calculationStartedAt = performance.now();

      const canUsePerformance = !!reduceProjectionPerformance(
        this.songs.snapshot(),
        action,
      );

      recordProjectionDiagnostic(revision, 'choose-transaction', {
        calculationMs: Math.round(
          performance.now() - calculationStartedAt,
        ),
        liveTransactionEligible: canUsePerformance,
      });


      // A projection operator can start a fresh room before a leader broadcasts.
      // A selection from an old service must still match its playback ID.
      const canInitialize = action.kind === 'deck' || action.kind === 'scripture' || action.kind === 'options' ||
        (action.kind === 'select-song' && !action.playbackId);

      if (canUsePerformance) {
        const result = await traceProjectionTransaction(
          revision,
          'live-transaction',
          ref(this.db!, `${this.path}/live`),
          (live) => {
            // This callback can run more than once.
            // Keep only effects from its latest attempt.
            keyChanges = [];
            changedSetlistId = '';

            // Initialize only through the transaction, so concurrent writes are retried.
            if (live === null) {
              if (!canInitialize) return null;
              const initialized = reduceProjection({}, action);
              return initialized ? withProjectionMetadata(initialized.room.live, []) : undefined;
            }

            const next = reduceProjectionPerformance(
              live,
              action,
            );

            if (!next) return;

            keyChanges = next.keyChanges;
            changedSetlistId = next.setlistId;

            return withProjectionMetadata(
              next.live,
              next.cues,
            );
          },
          { applyLocally: false },
        );

        const value = result.snapshot.val();

        committed =
          result.committed &&
          value?._projectionRevision === revision;
      }

      if (!committed) {
        recordProjectionDiagnostic(revision, 'use-room-transaction', {
          reason: canUsePerformance
            ? 'Live transaction did not confirm this revision'
            : 'Initial calculation required the room path',
        });
        // Invitation transitions and lyric edits retain
        // the existing room-level consistency checks.
        keyChanges = [];
        changedSetlistId = '';

        const result = await traceProjectionTransaction(
          revision,
          'room-transaction',
          ref(this.db!, this.path),
          (current) => {
            if (current === null && !canInitialize) return null;

            const next = reduceProjection(
              current ?? {},
              action,
            );

            if (!next) return;

            return {
              ...next.room,
              live: withProjectionMetadata(
                next.room.live,
                next.cues,
              ),
              _originId: this.clientId,
            };
          },
          { applyLocally: false },
        );

        const value = result.snapshot.val();

        if (
          !result.committed ||
          value?.live?._projectionRevision !== revision
        ) {
          throw new Error(
            'Projection could not apply this action. ' +
            'Check whether the song leader changed the song, ' +
            'setlist or upcoming item.',
          );
        }
      }

      // The live listener applies committed state and cues.
      // Do not reapply the transaction result here: a newer
      // song-leader update may already have arrived.

      if (changedSetlistId && keyChanges.length) {
        this.queueProjectionKeySave({
          id: revision,
          setlistId: changedSetlistId,
          changes: keyChanges,
        });
      }
    })();

    this.pending.update((count) => count + 1);
    this.pendingWrites.add(write);
    this.pendingLiveWrites.add(write);

    try {
      await write;
    } finally {
      this.pendingWrites.delete(write);
      this.pendingLiveWrites.delete(write);
      this.pending.update((count) => count - 1);
    }
  }

  async flush(): Promise<void> {
    this.sendBatch();

    await Promise.all([...this.pendingWrites, this.catalogue.flush()]);

    if (this.error()) {
      throw new Error(this.error());
    }
  }

  async retry(): Promise<void> {
    if (!this.connected()) return;

    this.updates = {
      ...this.failedUpdates,
      ...this.updates,
    };

    this.failedUpdates = {};

    const keyJobs = [...this.failedKeySaves.values()];
    this.failedKeySaves.clear();

    this.failed.set(false);
    this.error.set('');

    for (const job of keyJobs) {
      this.queueProjectionKeySave(job);
    }

    try {
      await this.flush();
    } catch {
      // The connection strip displays the save error.
    }
  }

  // --------------------------------------------------
  // Helpers
  // --------------------------------------------------

  private registerPendingSaveWarning(): void {
    window.addEventListener('beforeunload', (event) => {
      const hasPendingChanges =
        this.pending() > 0 ||
        this.catalogue.pending() > 0 ||
        this.catalogue.loading() ||
        Object.keys(this.updates).length > 0 ||
        this.failed();

      if (hasPendingChanges) {
        event.preventDefault();
        event.returnValue = '';
      }
    });
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private receiveProjectionCues(
    packet: ProjectionCuePacket | null,
    initialSnapshot = false,
  ): void {
    if (!packet?.id) return;

    if (packet.id === this.lastProjectionCueId) {
      return;
    }

    this.lastProjectionCueId = packet.id;

    // Opening or refreshing a page restores state without
    // replaying the last stored cue.
    if (initialSnapshot) return;

    if (
      typeof packet.committedAt !== 'number' ||
      !Number.isFinite(packet.committedAt)
    ) {
      return;
    }

    const localNow = Date.now();
    const serverNow = localNow + this.serverTimeOffset;

    const age = Math.max(
      0,
      serverNow - packet.committedAt,
    );

    const remaining = 4000 - age;

    if (remaining <= 0) return;

    for (const message of Object.values(packet.messages ?? {})) {
      this.messages.receiveExternalMessage({
        ...message,

        // Use local timestamps for the existing cue expiry checks.
        timestamp: new Date(localNow - age),
        expiresAt: localNow + remaining,
      });
    }
  }

  private queueProjectionKeySave(
    job: ProjectionKeySave,
  ): void {
    this.pending.update((count) => count + 1);

    const write = this.keySaveTail
      .then(() => this.saveProjectionKeys(job))
      .then(() => {
        this.failedKeySaves.delete(job.id);
      })
      .catch((error) => {
        this.failedKeySaves.set(job.id, job);

        this.zone.run(() => {
          this.failed.set(true);

          this.error.set(
            'The live key was delivered, but its saved-setlist ' +
            `copy failed: ${this.errorMessage(error)}. ` +
            'Keep this window open and retry.',
          );
        });
      })
      .finally(() => {
        this.zone.run(() => {
          this.pending.update((count) => count - 1);
          this.pendingWrites.delete(write);
        });
      });

    // Keep background key changes ordered, independently
    // of the projection-navigation queue.
    this.keySaveTail = write;

    this.pendingWrites.add(write);
  }

  private async saveProjectionKeys(
    job: ProjectionKeySave,
  ): Promise<void> {
    if (!this.db) {
      throw new Error('Database connection is unavailable.');
    }

    const changes = new Map(
      job.changes.map((change) => [
        change.entryId,
        change,
      ]),
    );

    await runTransaction(
      ref(
        this.db,
        `${this.path}/setlists/${job.setlistId}`,
      ),
      (saved) => {
        // Allow Firebase to load an uncached value.
        // A deleted setlist is never recreated.
        if (saved === null) return null;

        let changed = false;

        const patchSong = (song: any): any => {
          const change = changes.get(song.entryId);

          if (!change) return song;

          const savedKey =
            song.liveKey ??
            song.keys?.[0] ??
            song.plannedKey;

          // Preserve a key explicitly edited since this
          // projection operation started.
          if (savedKey !== change.before) {
            return song;
          }

          changed = true;

          return {
            ...song,
            liveKey: change.after,
            keys: [change.after],
          };
        };

        let next: any;

        if (Array.isArray(saved.sections)) {
          const sections = saved.sections.map(
            (section: any) => ({
              ...section,
              songs: (section.songs ?? []).map(patchSong),
            }),
          );

          next = {
            ...saved,
            sections,
            songs: sections.flatMap(
              (section: any) => section.songs,
            ),
          };
        } else {
          // Compatibility with older flat setlists.
          next = {
            ...saved,
            songs: (saved.songs ?? []).map(patchSong),
          };
        }

        if (!changed) return;

        return {
          ...next,
          lastUpdated: serverTimestamp(),
        };
      },
      { applyLocally: false },
    );
  }

}
