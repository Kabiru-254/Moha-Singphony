import { CatalogueService } from '../../catalogue/catalogue.service';
import { SongPickerService } from '../../catalogue/song-picker.service';
import { LeaderProfileComponent } from '../../catalogue/leader-profile.component';
import { InvitationStatusComponent } from '../../shared/invitation-status/invitation-status.component';
import { CueInboxService } from '../../services/cue-inbox.service';
import { CommonModule } from '@angular/common';

import { Component, OnDestroy, OnInit } from '@angular/core';

import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { combineLatest, Subscription } from 'rxjs';

import {
  CurrentSongState,
  Message,
  MessageService,
  MessageType,
  RecipientRole,
} from '../../services/message.service';
import { BreakpointObserver } from '@angular/cdk/layout';
import { inject } from '@angular/core';

import { RealtimeSyncService } from '../../services/realtime-sync.service';

import {
  MUSICAL_KEYS,
  Setlist,
  SetlistSong,
  SongService,
} from '../../services/song.service';
import { ProjectionShareComponent } from '../../shared/projection-share/projection-share.component';

@Component({
  selector: 'app-songleader',
  standalone: true,
  imports: [
    CommonModule,
    LeaderProfileComponent,
    InvitationStatusComponent,
    FormsModule,
    RouterLink,
    ProjectionShareComponent,
  ],
  templateUrl: './songleader.component.html',
  styleUrl: './songleader.component.css',
})
export class SongleaderComponent implements OnInit, OnDestroy {
  readonly keys = [...MUSICAL_KEYS];
  catalogueNotice = '';
  private readonly breakpoints = inject(BreakpointObserver);
  mobileView = this.breakpoints.isMatched('(max-width: 700px)');
  async chooseCatalogueSong(): Promise<void> {
    await this.picker.open('live', async (selected) => {
      if (!this.realtime.canSend)
        throw new Error('Connection lost. Reconnect and try broadcasting again.');
      await this.catalogue.rememberFirstKey(
        selected.song.catalogueId!, selected.key, selected.leaderId,
      );
      if (!this.realtime.canSend || this.catalogue.selectedLeader() !== selected.leaderId)
        throw new Error('Connection or selected leader changed. Please select the key again.');
      this.songs.broadcastCatalogueSong(selected.song, selected.key);
      this.catalogueNotice = '';
    });
  }

  readonly recipients = [
    { value: RecipientRole.PASTOR, label: 'Pastor' },
    {
      value: RecipientRole.MUSICIAN,
      label: 'Musicians',
    },
    {
      value: RecipientRole.PIANIST,
      label: 'Pianist',
    },
    {
      value: RecipientRole.SOUND_TEAM,
      label: 'Sound team',
    },
    {
      value: RecipientRole.DEACON,
      label: 'Deacon',
    },
    {
      value: RecipientRole.ALL,
      label: 'Everyone',
    },
  ];

  readonly deaconCues = [
    'This song is to call the minister',
    'We are ready to hand over',
    'Should we sing one more song?',
    'Please confirm the minister is ready',
  ];

  // These predefined musical cues target the musicians display.
  readonly cues = [
    'FASTER',
    'SLOWER',
    'BUILD',
    'BREAK IT DOWN',
    'TRANSPOSE BY SEMITONE AFTER CHORUS',
    'KEYS ONLY',
    'KEYS AND STRINGS ONLY',
  ];

  readonly soundCues = [
    "Can't hear myself",
    "Can't hear keys",
    "Can't hear vocals",
    'More monitor please',
    'Less monitor please',
    'Microphone problem',
    'OK now',
  ];

  state: CurrentSongState | null = null;

  broadcast: Setlist | null = null;
  broadcastId: string | null = null;
  nextSong: SetlistSong | null = null;

  customText = '';

  customRecipients: RecipientRole[] = [RecipientRole.MUSICIAN];

  incoming: Message | null = null;
  recent: Message[] = [];

  // Brief feedback identifying the last pressed cue button.
  activeCue = '';

  endSeconds = 30;
  remaining: number | null = null;

  private readonly subscriptions = new Subscription();

  private cueTimer?: ReturnType<typeof setTimeout>;
  private incomingTimer?: ReturnType<typeof setTimeout>;
  private countdownTimer?: ReturnType<typeof setInterval>;

  constructor(
    public catalogue: CatalogueService,
    private picker: SongPickerService,
    private messages: MessageService,
    public inbox: CueInboxService,
    public songs: SongService,
    public realtime: RealtimeSyncService,
  ) {}

  ngOnInit(): void {
    this.subscriptions.add(
      this.breakpoints.observe('(max-width: 700px)').subscribe(
        ({ matches }) => {
          this.mobileView = matches;
        },
      ),
    );
    this.watchLiveState();
    this.watchIncomingMessages();

    this.subscriptions.add(
      this.songs.endingAt$.subscribe(() => {
        this.updateCountdown();
      }),
    );

    // This component only displays the countdown.
    // AppComponent handles completing it and returning Home.
    this.countdownTimer = setInterval(() => {
      this.updateCountdown();
    }, 250);
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();

    if (this.cueTimer) {
      clearTimeout(this.cueTimer);
    }

    if (this.incomingTimer) {
      clearTimeout(this.incomingTimer);
    }

    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
    }
  }

  // --------------------------------------------------
  // Current broadcast state
  // --------------------------------------------------

  private watchLiveState(): void {
    this.subscriptions.add(
      combineLatest([
        this.messages.currentSong$,
        this.songs.broadcastSetlist$,
        this.songs.broadcastSetlistId$,
      ]).subscribe(([state, setlist, broadcastId]) => {
        this.state = state;

        this.broadcast = setlist.id ? setlist : null;

        this.broadcastId = broadcastId;
        this.nextSong = this.songs.getNextSong();
      }),
    );
  }

  // --------------------------------------------------
  // Persistent key controls
  // --------------------------------------------------

  setKey(key: string): void {
    if (!this.realtime.canSend) {
      return;
    }

    this.songs.setDirectKey(key);
  }

  transpose(step: -1 | 1): void {
    if (!this.realtime.canSend) {
      return;
    }

    this.songs.transposeCurrent(step);
  }

  askKey(): void {
    if (!this.realtime.canSend) {
      return;
    }

    // Updates the persistent key and emits one key-change cue.
    // The musicians display will render "?" as "WHAT KEY?".
    this.songs.setDirectKey('?');
  }

  // --------------------------------------------------
  // Song navigation
  // --------------------------------------------------

  previous(): void {
    if (!this.realtime.canSend) {
      return;
    }

    this.songs.previousEntry();
  }

  next(): void {
    if (!this.realtime.canSend) {
      return;
    }

    this.songs.nextEntry();
  }

  selectSong(song: SetlistSong): void {
    if (!this.realtime.canSend) {
      return;
    }

    this.songs.selectEntry(song.entryId);
  }

  setUpNext(entryId: string | null): void {
    if (!this.realtime.canSend) {
      return;
    }

    this.songs.setNext(entryId);
  }

  adhoc(): void {
    if (!this.realtime.canSend) {
      return;
    }

    // Clears song, section and up-next information.
    // The persistent current key is retained.
    this.songs.leaveSetlist();
  }

  stopSong(): void {
    if (this.realtime.canSend) this.songs.stopSong();
  }
  get projectionSteps() {
    return (this.state?.song?.steps ?? []).filter(
      (s) => !/^(whole|entire) song$/i.test(s.label.trim()),
    );
  }
  step(id: string): void {
    if (this.realtime.canSend) this.songs.requestProjection(id);
  }
  resume(): void {
    if (this.realtime.canSend) this.songs.resumeSetlist();
  }
  pray(): void {
    if (this.realtime.canSend) this.songs.prayerNow();
  }
  finishPrayer(): void {
    if (this.realtime.canSend) this.songs.finishPrayer();
  }

  // --------------------------------------------------
  // Temporary musical cues
  // --------------------------------------------------

  cue(text: string): void {
    if (!this.realtime.canSend) {
      return;
    }

    const isTempoCue = text === 'FASTER' || text === 'SLOWER';

    this.messages.sendMessage({
      type: isTempoCue
        ? MessageType.TEMPO_CHANGE
        : MessageType.MUSICAL_INSTRUCTION,

      content: isTempoCue
        ? { direction: text.toLowerCase() }
        : { instruction: text },

      sender: RecipientRole.SONG_LEADER,
      recipients: [RecipientRole.MUSICIAN],
    });

    this.activeCue = text;

    if (this.cueTimer) {
      clearTimeout(this.cueTimer);
    }

    // This timer controls button feedback only.
    // The receiving screen controls the four-second cue display.
    this.cueTimer = setTimeout(() => {
      this.activeCue = '';
    }, 900);
  }

  // --------------------------------------------------
  // Custom messages
  // --------------------------------------------------

  sendCustom(): void {
    const text = this.customText.trim();

    if (!this.realtime.canSend || !text || !this.customRecipients.length) {
      return;
    }

    // "Everyone" already includes all individual roles.
    const recipients = this.customRecipients.includes(RecipientRole.ALL)
      ? [RecipientRole.ALL]
      : [...new Set(this.customRecipients)];

    this.messages.sendMessage({
      type: MessageType.CUSTOM_MESSAGE,
      content: { text },
      sender: RecipientRole.SONG_LEADER,
      recipients,
    });

    this.customText = '';
  }

  sendSoundCue(text: string): void {
    if (!this.realtime.canSend) {
      return;
    }

    this.messages.sendMessage({
      type: MessageType.SOUND_REQUEST,
      content: {
        request: text,
      },
      sender: RecipientRole.SONG_LEADER,
      recipients: [RecipientRole.SOUND_TEAM],
    });

    this.activeCue = text;

    if (this.cueTimer) {
      clearTimeout(this.cueTimer);
    }

    this.cueTimer = setTimeout(() => {
      this.activeCue = '';
    }, 900);
  }

  // --------------------------------------------------
  // Incoming communication
  // --------------------------------------------------

  private watchIncomingMessages(): void {
    this.subscriptions.add(
      this.messages
        .getMessagesForRole(RecipientRole.SONG_LEADER)
        .subscribe((message) => {
          // Do not display our own outgoing cues as incoming alerts.
          if (message.sender === RecipientRole.SONG_LEADER) {
            return;
          }

          if (this.incomingTimer) {
            clearTimeout(this.incomingTimer);
          }

          this.incoming = message;

          this.recent = [message, ...this.recent].slice(0, 5);

          const expiresAt = message.expiresAt ?? Date.now() + 4000;

          const remainingDuration = Math.max(
            0,
            Math.min(4000, expiresAt - Date.now()),
          );

          this.incomingTimer = setTimeout(() => {
            this.incoming = null;
          }, remainingDuration);
        }),
    );
  }

  messageText(message: Message): string {
    const content = message.content;

    if (content.key) {
      return content.key === '?' ? 'WHAT KEY?' : `KEY: ${content.key}`;
    }

    if (content.direction) {
      return String(content.direction).toUpperCase();
    }

    return content.text || content.instruction || content.request || '';
  }

  // --------------------------------------------------
  // Closing the service
  // --------------------------------------------------

  endService(): void {
    if (!this.realtime.canSend || this.songs.endingAt$.value !== null) {
      return;
    }

    const seconds = Number(this.endSeconds);

    if (!Number.isFinite(seconds) || seconds < 1 || seconds > 600) {
      return;
    }

    this.cue('Play groove at your discretion until done');

    this.songs.startEnding(seconds);
  }

  cancelEnding(): void {
    if (!this.realtime.canSend) {
      return;
    }

    this.songs.cancelEnding();
  }

  private updateCountdown(): void {
    const endingAt = this.songs.endingAt$.value;

    this.remaining =
      endingAt === null
        ? null
        : Math.max(0, Math.ceil((endingAt - Date.now()) / 1000));
  }

  toggleRecipient(role: RecipientRole): void {
    if (!this.realtime.canSend) {
      return;
    }

    if (role === RecipientRole.ALL) {
      this.customRecipients = this.customRecipients.includes(RecipientRole.ALL)
        ? []
        : [RecipientRole.ALL];

      return;
    }

    // Selecting an individual role clears "Everyone".
    const selected = this.customRecipients.filter(
      (recipient) => recipient !== RecipientRole.ALL,
    );

    this.customRecipients = selected.includes(role)
      ? selected.filter((recipient) => recipient !== role)
      : [...selected, role];
  }

  sendDeaconCue(text: string): void {
    if (!this.realtime.canSend) {
      return;
    }

    this.messages.sendMessage({
      type: MessageType.SERVICE_COORDINATION,
      content: { text },
      sender: RecipientRole.SONG_LEADER,
      recipients: [RecipientRole.DEACON],
    });

    this.activeCue = text;

    if (this.cueTimer) {
      clearTimeout(this.cueTimer);
    }

    this.cueTimer = setTimeout(() => {
      this.activeCue = '';
    }, 900);
  }
}
