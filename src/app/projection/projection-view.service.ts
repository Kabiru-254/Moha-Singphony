import { Injectable, NgZone, OnDestroy } from '@angular/core';
import { BehaviorSubject, combineLatest, map, Subscription, auditTime } from 'rxjs';
import {
  CurrentSongState,
  MessageService,
} from '../services/message.service';
import { SongService, LiveServiceSnapshot } from '../services/song.service';
import { RealtimeSyncService } from '../services/realtime-sync.service';
import { ProjectionAction, reduceProjection } from './projection-reducer';
import { audienceState, projectionState } from './projection-state';
import { projectionOptions } from './projection-model';
import { outputFingerprint } from './projection-display.service';
interface VisualFrame {
  id: string;
  live: LiveServiceSnapshot;
  basePlaybackId: string;
  pending: boolean;
  contexts?: string[];
  previousOwner?: string;
}
// Visual fast path only. Musical actions and durable state still come from Firebase.
@Injectable({ providedIn: 'root' })
export class ProjectionViewService implements OnDestroy {
  private visual = new BehaviorSubject<VisualFrame | null>(null);
  private channel?: BroadcastChannel;
  private expiry?: ReturnType<typeof setTimeout>;
  private subscription: Subscription;
  readonly vm$;
  constructor(private songs: SongService, private messages: MessageService,
    private realtime: RealtimeSyncService, private zone: NgZone) {
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel('musify-projection-visual-v1');
        this.channel.onmessage = (event) => this.zone.run(() => this.receive(event.data));
      } catch { /* Firebase remains available when browser messaging is blocked. */ }
    }
    this.vm$ = combineLatest([messages.currentSong$, songs.projectionOptions$,
      songs.projectionSelection$, songs.ended$, this.visual]).pipe(map(() => {
        const live = this.live;
        return { current: projectionState(live), audience: audienceState(live), options: projectionOptions(live.projectionOptions),
          pending: !!this.visual.value?.pending };
      }));
    this.subscription = combineLatest([
      messages.currentSong$,
      songs.projectionOptions$,
      songs.projectionSelection$,
      songs.ended$,
    ])
      .pipe(auditTime(0))
      .subscribe(([current]) => {
        const frame = this.visual.value;
        if (!frame) return;

        const unexpectedServiceChange =
          !this.acceptsState(frame, current);

        if (
          unexpectedServiceChange ||
          songs.ended$.value ||
          this.confirmed(frame)
        ) {
          this.clear();
        }
      });

  }
  get live(): LiveServiceSnapshot { return this.visual.value?.live || this.songs.snapshot(); }
  private scope() {
    return `${this.realtime.room()}|${new URLSearchParams(location.search).get('backend') || 'live'}`;
  }
  stage(action: ProjectionAction): string | null {
    const before = this.live;
    const next = action.kind==='scripture' && !before.ended &&
        (action.take || (before.desk?.owner===action.actor && before.desk?.token===action.token && before.desk?.bible))
      ? {room:{live:{...before,desk:{owner:action.actor,token:action.token,bible:action.frame}}}}
      : reduceProjection({ live: before }, action);

    if (!next) return null;

    const id = crypto.randomUUID();

    const contexts = [
      ...new Set([
        ...(this.visual.value?.contexts ?? []),
        this.context(this.messages.getCurrentSongState()),
        this.context(before.current),
        this.context(next.room.live.current),
      ]),
    ];

    const frame: VisualFrame = {
      id,
      live: next.room.live,
      basePlaybackId:
        this.messages.getCurrentSongState().playbackId || '',
      previousOwner: this.visual.value?.previousOwner ?? this.songs.snapshot().desk?.owner ?? '',
      contexts,
      pending: true,
    };

    this.set(frame);

    this.channel?.postMessage({
      type: 'frame',
      scope: this.scope(),
      frame,
    });

    return id;
  }
  settle(id: string, succeeded: boolean) {
    const frame = this.visual.value;
    if (!frame || frame.id !== id) return;
    if (succeeded) {
      const committed: VisualFrame = { ...frame, live: this.songs.snapshot(), pending: false };
      // Sending the committed frame avoids a flash back while the other window's
      // independent Firebase connection catches up.
      this.channel?.postMessage({ type: 'frame', scope: this.scope(), frame: committed });
    } else this.channel?.postMessage({ type: 'cancel', scope: this.scope(), id });
    this.clear();
  }
  cancel() {
    const id = this.visual.value?.id;
    if (id) this.channel?.postMessage({ type: 'cancel', scope: this.scope(), id });
    this.clear();
  }
  private receive(data: any): void {
    if (data?.scope !== this.scope()) return;

    if (data.type === 'cancel') {
      if (data.id === this.visual.value?.id) {
        this.clear();
      }

      return;
    }

    const frame = data.frame as VisualFrame;

    if (
      data.type !== 'frame' ||
      !frame?.live?.current ||
      !frame.id ||
      !this.realtime.ready() ||
      this.songs.ended$.value ||
      !this.acceptsState(
        frame,
        this.messages.getCurrentSongState(),
      )
    ) {
      return;
    }

    this.set(frame);
  }
  private confirmed(frame: VisualFrame): boolean {
    const live = this.songs.snapshot();
    return !frame.pending && outputFingerprint(audienceState(live), projectionOptions(live.projectionOptions)) ===
      outputFingerprint(audienceState(frame.live), projectionOptions(frame.live.projectionOptions));
  }
  private set(frame: VisualFrame) {
    if (this.confirmed(frame)) { this.clear(); return; }
    this.visual.next(frame);
    clearTimeout(this.expiry);
    // If a controller disappears or a message is lost, return to the database.
    this.expiry = setTimeout(() => this.clear(), frame.pending ? 10000 : 2500);
  }
  private clear() { clearTimeout(this.expiry); this.visual.next(null); }
  ngOnDestroy() { this.subscription.unsubscribe(); this.clear(); this.channel?.close(); }
  private context(state: CurrentSongState): string {
    return [
      state.playbackId || '',
      state.isPrayer ? 'prayer' : 'song',
    ].join('|');
  }

  private acceptsState(
    frame: VisualFrame,
    state: CurrentSongState,
  ): boolean {
    const owner = this.songs.snapshot().desk?.owner;
    if (owner && owner !== frame.previousOwner && owner !== frame.live.desk?.owner) return false;
    if (frame.contexts?.length) {
      return frame.contexts.includes(this.context(state));
    }

    // Compatibility with an output window using the previous format.
    return (
      frame.basePlaybackId === (state.playbackId || '') &&
      !state.isPrayer
    );
  }
}
