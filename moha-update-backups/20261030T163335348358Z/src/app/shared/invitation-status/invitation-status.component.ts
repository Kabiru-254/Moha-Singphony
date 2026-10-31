import { CommonModule } from '@angular/common';
import { Component, Input } from '@angular/core';
import { SongService } from '../../services/song.service';
import { RealtimeSyncService } from '../../services/realtime-sync.service';
@Component({
  selector: 'app-invitation-status',
  standalone: true,
  imports: [CommonModule],
  template: `<section
    *ngIf="songs.invitation$ | async as status"
    class="invitation"
    [class.prepare]="!status.hold && status.stage === 'prepare'"
    [class.come]="!status.hold && status.stage === 'come'"
    [class.hold]="status.hold"
  >
    <small>MINISTER INVITATION</small>
    <strong>{{
      status.hold
        ? 'ON HOLD — PLEASE WAIT'
        : status.stage === 'come'
          ? 'COME TO THE PULPIT'
          : status.stage === 'prepare'
            ? 'PREPARE TO TAKE THE PULPIT'
            : 'NOT YET TIME TO COME'
    }}</strong>
    <p *ngIf="status.hold">
      {{
        status.resolved
          ? 'Technical issue resolved. Await the song leader’s signal.'
          : 'Technical issue. Song leader: please buy a few minutes.'
      }}
    </p>
    <div *ngIf="sound">
      <button [disabled]="!realtime.canSend" (click)="songs.holdInvitation()">
        Technical hitch — buy a few minutes
      </button>
      <button
        *ngIf="status.hold"
        [disabled]="!realtime.canSend || status.resolved"
        (click)="songs.resolveInvitationIssue()"
      >
        Technical issue resolved
      </button>
    </div>
    <div *ngIf="leader">
      <button
        *ngIf="status.hold"
        [disabled]="!realtime.canSend || !status.resolved"
        (click)="songs.continueInvitation()"
      >
        Continue invitation
      </button>
      <button [disabled]="!realtime.canSend" (click)="reset()">
        Reset invitation
      </button>
    </div>
  </section>`,
  styles: [
    `
      :host {
        display: block;
      }
      .invitation {
        padding: 18px;
        border-radius: 16px;
        background: #ffe2dc;
        border: 3px solid #aa3e31;
        color: #6e211b;
      }
      .invitation.prepare {
        background: #fff0a5;
        border-color: #ac7600;
        color: #634300;
      }
      .invitation.come {
        background: #c9f4cf;
        border-color: #257638;
        color: #174a24;
      }
      .invitation.hold {
        background: #fff0a5;
        border: 5px solid #9e3329;
        color: #63231f;
      }
      p {
        color: inherit;
      }
      small {
        display: block;
        font-weight: 800;
        letter-spacing: 0.1em;
      }
      strong {
        display: block;
        font-size: clamp(22px, 3vw, 40px);
        line-height: 1.15;
        margin-top: 8px;
      }
      p {
        margin: 10px 0 0;
      }
      button {
        padding: 12px;
        min-height: 44px;
        border: 1px solid currentColor;
        border-radius: 10px;
        background: white;
        color: #253d33;
        margin: 10px 8px 0 0;
        font: inherit;
        font-weight: 700;
      }
      button:disabled {
        opacity: 0.55;
      }
    `,
  ],
})
export class InvitationStatusComponent {
  @Input() sound = false;
  @Input() leader = false;
  constructor(
    public songs: SongService,
    public realtime: RealtimeSyncService,
  ) {}
  reset(): void {
    if (
      this.realtime.canSend &&
      confirm('Reset minister invitation to Not yet time to come?')
    )
      this.songs.resetInvitation();
  }
}
