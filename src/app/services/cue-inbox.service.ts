import { Injectable, OnDestroy, signal } from '@angular/core';
import { Router, NavigationEnd } from '@angular/router';
import { Subscription } from 'rxjs';
import { Message, MessageService, MessageType, RecipientRole } from './message.service';

export function cueText(message: Message): string {
  const c = message.content;
  return String(
    c.text ||
      c.instruction ||
      c.request ||
      (c.key ? (c.key === '?' ? 'WHAT KEY?' : `KEY ${c.key}`) : '') ||
      c.direction ||
      '',
  );
}
// Importance decides admission only. The uninterrupted run of visible
// commands decides the colour, regardless of importance.
export enum CuePriority { Info, Direction, Critical }
const info = new Set([
  'All ready', 'Ready', 'On my way', 'Sound check in progress',
  'Backup microphone ready', 'OK now', 'Sound is OK now', 'The minister is ready',
]);
const critical = new Set([
  'Please hold — technical issue', 'Please hold before inviting the minister',
  'Call the pastor as soon as possible', 'Microphone problem',
  'The pastor’s microphone has a problem', 'Backup microphone needed',
  'INVITATION ON HOLD · Please wait', 'COME TO THE PULPIT',
  'HOLD CLEARED · Not yet time to come',
]);
export function cuePriority(message: Message, role: RecipientRole): CuePriority {
  const { Info, Direction, Critical } = CuePriority;
  const text = cueText(message).trim();
  switch (message.type) {
    case MessageType.ACKNOWLEDGMENT: return Info;
    case MessageType.CUSTOM_MESSAGE:
    case MessageType.TEMPO_CHANGE:
    case MessageType.KEY_CHANGE: return Direction;
    case MessageType.MUSICAL_INSTRUCTION:
      return /^(STOP|STOP PLAYING)$/i.test(text) ? Critical : Direction;
    case MessageType.SOUND_REQUEST:
      if (info.has(text) || role !== RecipientRole.SOUND_TEAM) return Info;
      return critical.has(text) ? Critical : Direction;
    case MessageType.SERVICE_COORDINATION:
      if (text.startsWith('Setlist shared for preparation:')) return Info;
      if (text.startsWith('TECHNICAL HITCH ·') || text.startsWith('TECHNICAL ISSUE RESOLVED ·'))
        return [RecipientRole.SONG_LEADER, RecipientRole.DEACON, RecipientRole.PASTOR].includes(role)
          ? Critical : Info;
      // Copied service messages must not block instructions to the band.
      if (role === RecipientRole.MUSICIAN && critical.has(text)) return Info;
      break;
  }
  if (message.content.replyTo || info.has(text)) return Info;
  return critical.has(text) ? Critical : Direction;
}

@Injectable({ providedIn: 'root' })
export class CueInboxService implements OnDestroy {
  readonly active = signal<Message | null>(null);
  readonly urgency = signal(1);
  readonly pulse = signal(0);
  readonly role = signal<RecipientRole | null>(null);
  readonly recent = signal<Message[]>([]);
  readonly repeated = signal(false);
  private readonly lastShown = new Map<string, number>();
  private visibleUntil = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private subscriptions = new Subscription();
  constructor(router: Router, messages: MessageService) {
    const select = () => {
      const path = router.url.split('?')[0];
      const roles: Record<string, RecipientRole> = {
        '/song-leader': RecipientRole.SONG_LEADER,
        '/song-list-creation': RecipientRole.SONG_LEADER,
        '/catalogue': RecipientRole.SONG_LEADER,
        '/musician': RecipientRole.MUSICIAN,
        '/pianist': RecipientRole.PIANIST,
        '/sound-team': RecipientRole.SOUND_TEAM,
        '/deacon': RecipientRole.DEACON,
        '/pastor': RecipientRole.PASTOR,
        '/interpreter': RecipientRole.INTERPRETER,
        '/projection-team': RecipientRole.PROJECTION_TEAM,
      };
      const next = roles[path] ?? null;
      if (next !== this.role()) {
        this.clear();
        this.recent.set([]);
      }
      this.role.set(next);
    };
    select();
    this.subscriptions.add(
      router.events.subscribe((event) => {
        if (event instanceof NavigationEnd) select();
      }),
    );
    this.subscriptions.add(
      messages.messages$.subscribe((message) => {
        const role = this.role();
        if (
          !role ||
          message.sender === role ||
          !message.recipients.some(
            (r) => r === role || r === RecipientRole.ALL,
          ) ||
          (message.expiresAt ?? 0) <= Date.now()
        )
          return;
        this.recent.update((list) => [message, ...list].slice(0, 20));
        const now = Date.now();
        const timestamp = new Date(message.timestamp).getTime();
        // Never order different devices by their unsynchronised wall clocks.
        const origin = message.originId || message.sender;
        if (!Number.isFinite(timestamp) || timestamp < (this.lastShown.get(origin) ?? 0)) return;
        const current = now < this.visibleUntil ? this.active() : null;
        const leaderDirection = role === RecipientRole.MUSICIAN &&
          message.sender === RecipientRole.SONG_LEADER &&
          current?.sender === RecipientRole.SONG_LEADER &&
          [MessageType.MUSICAL_INSTRUCTION, MessageType.KEY_CHANGE,
           MessageType.TEMPO_CHANGE].includes(message.type);
        if (current && !leaderDirection &&
            cuePriority(message, role) < cuePriority(current, role)) return;

        // One visible command. Anything displaced is history, never a backlog.
        this.lastShown.set(origin, timestamp);
        for (const [id, at] of this.lastShown) {
          if (at < now - 4000) this.lastShown.delete(id);
        }
        this.visibleUntil = now + 4000;
        this.repeated.set(!!current && current.sender === message.sender &&
          cueText(current) === cueText(message));
        this.urgency.set(current ? Math.min(7, this.urgency() + 1) : 1);
        this.active.set(message);
        this.pulse.update(n => n + 1);
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.clearVisible(), 4000);
      }),
    );
  }
  text(message: Message): string {
    return cueText(message);
  }
  private clearVisible(): void {
    this.active.set(null);
    this.urgency.set(1);
    this.repeated.set(false);
    this.visibleUntil = 0;
  }
  private clear(): void {
    clearTimeout(this.timer);
    this.clearVisible();
    this.lastShown.clear();
  }
  ngOnDestroy(): void {
    this.clear();
    this.subscriptions.unsubscribe();
  }
}
