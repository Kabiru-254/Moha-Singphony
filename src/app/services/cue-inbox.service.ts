import { Injectable, OnDestroy, signal } from '@angular/core';
import { Router, NavigationEnd } from '@angular/router';
import { Subscription } from 'rxjs';
import { Message, MessageService, RecipientRole } from './message.service';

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
@Injectable({ providedIn: 'root' })
export class CueInboxService implements OnDestroy {
  readonly active = signal<Message | null>(null);
  readonly urgency = signal(1);
  readonly pulse = signal(0);
  readonly role = signal<RecipientRole | null>(null);
  readonly recent = signal<Message[]>([]);
  private queue: Message[] = [];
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
        const current = this.active();
        if (
          current &&
          current.sender === message.sender &&
          cueText(current) === cueText(message)
        ) {
          this.urgency.update((n) => Math.min(3, n + 1));
          this.show(message, false);
          return;
        }
        if (!current) {
          this.show(message);
          return;
        }
        this.queue = this.queue.filter(
          (m) =>
            !(m.sender === message.sender && cueText(m) === cueText(message)),
        );
        this.queue.push(message);
        this.queue = this.queue.slice(-6);
      }),
    );
  }
  text(message: Message): string {
    return cueText(message);
  }
  private show(message: Message, reset = true): void {
    if (this.timer) clearTimeout(this.timer);
    if (reset) this.urgency.set(1);
    this.active.set(message);
    this.pulse.update((n) => n + 1);
    this.timer = setTimeout(
      () => {
        this.active.set(null);
        // Accepted cues get a brief reading queue, but never become a stale backlog.
        this.queue = this.queue.filter(
          (m) => Date.now() - new Date(m.timestamp).getTime() < 12000,
        );
        const next = this.queue.shift();
        if (next) this.show(next);
      },
      this.queue.length ? 2000 : 4000,
    );
  }
  private clear(): void {
    if (this.timer) clearTimeout(this.timer);
    this.active.set(null);
    this.queue = [];
  }
  ngOnDestroy(): void {
    this.clear();
    this.subscriptions.unsubscribe();
  }
}
