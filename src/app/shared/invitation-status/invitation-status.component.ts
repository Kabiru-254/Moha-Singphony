import { ConfirmationService } from '../confirmation/confirmation.service';
import { CommonModule } from '@angular/common';
import { Component, Input, ElementRef, HostListener } from '@angular/core';
import { SongService } from '../../services/song.service';
import { RealtimeSyncService } from '../../services/realtime-sync.service';
@Component({
  selector: 'app-invitation-status',
  standalone: true,
  imports: [CommonModule],
  template: `@if (songs.invitation$ | async; as status) {
  <section
    class="invitation"
    [class.compact]="leader"
    [class.prepare]="!status.hold && status.stage === 'prepare'"
    [class.come]="!status.hold && status.stage === 'come'"
    [class.hold]="status.hold"
    >
    @if (leader) {
      <details class="leader-status">
        <summary>
          <i class="status-dot" aria-hidden="true"></i>
          <span>Pastor · {{ status.hold ? (status.resolved ? 'Ready to continue' : 'On hold') : status.stage === 'come' ? 'Called' : status.stage === 'prepare' ? 'Preparing' : 'Waiting' }}</span>
        </summary>
        <div class="status-menu">
          <p>{{ status.hold ? (status.resolved ? 'Sound issue resolved. Continue when ready.' : 'Sound issue reported. Please allow more time.') : status.stage === 'come' ? 'The pastor has been invited to the pulpit.' : status.stage === 'prepare' ? 'The team is preparing to call the pastor.' : 'The pastor has not yet been called.' }}</p>
          @if (status.hold) {
            <button type="button" [disabled]="!realtime.canSend || !status.resolved" (click)="songs.continueInvitation()">Continue invitation</button>
          }
          <button type="button" [disabled]="!realtime.canSend" (click)="reset()">Reset invitation</button>
        </div>
      </details>
    } @else {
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
      @if (status.hold) {
        <p>
          {{
          status.resolved
          ? 'Technical issue resolved. Await the song leader’s signal.'
          : 'Technical issue. Song leader: please buy a few minutes.'
          }}
        </p>
      }
      @if (sound) {
        <div>
          <button [disabled]="!realtime.canSend" (click)="songs.holdInvitation()">
            Technical hitch — buy a few minutes
          </button>
          @if (status.hold) {
            <button
              [disabled]="!realtime.canSend || status.resolved"
              (click)="songs.resolveInvitationIssue()"
              >
              Technical issue resolved
            </button>
          }
        </div>
      }
    }
  </section>
}`,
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
      .invitation.compact {
        padding: 0;
        border: 0;
        border-radius: 0;
        background: transparent;
        color: #526747;
      }
      .leader-status { position: relative; }
      summary {
        display: flex;
        align-items: center;
        gap: 9px;
        min-height: 44px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        list-style: none;
      }
      summary::-webkit-details-marker { display: none; }
      summary::after { content: '⌄'; color: #788575; }
      summary:focus-visible, button:focus-visible {
        outline: 2px solid #769669;
        outline-offset: 3px;
      }
      .status-dot {
        width: 8px;
        height: 8px;
        flex: 0 0 8px;
        border-radius: 50%;
        background: #b75d50;
        box-shadow: 0 0 0 3px #b75d5014;
      }
      .prepare .status-dot { background: #b88b32; box-shadow: 0 0 0 3px #b88b3214; }
      .come .status-dot { background: #5a8760; box-shadow: 0 0 0 3px #5a876014; }
      .hold .status-dot { background: #b88b32; box-shadow: 0 0 0 3px #b88b3214; }
      .status-menu {
        position: absolute;
        top: calc(100% + 8px);
        right: 0;
        z-index: 100;
        width: min(300px, calc(100vw - 48px));
        padding: 18px;
        background: #fffefb;
        border: 1px solid #dce4d6;
        border-radius: 6px;
        box-shadow: 0 12px 32px #253d331a;
        color: #253d33;
      }
      .status-menu p { margin: 0; font-size: 13px; line-height: 1.6; }
      .status-menu button { border-color: #dce4d6; border-radius: 6px; font-size: 13px; }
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
    private element: ElementRef<HTMLElement>,
    private confirmation: ConfirmationService,
    public songs: SongService,
    public realtime: RealtimeSyncService,
  ) {}
  @HostListener('document:click', ['$event'])
  outside(event: MouseEvent): void {
    if (!this.element.nativeElement.contains(event.target as Node)) this.closeMenu();
  }
  @HostListener('keydown.escape')
  escape(): void {
    this.closeMenu();
    this.element.nativeElement.querySelector('summary')?.focus();
  }
  private closeMenu(): void {
    this.element.nativeElement.querySelector('details')?.removeAttribute('open');
  }
  async reset(): Promise<void> {
    if (!this.realtime.canSend) return;
    this.closeMenu();
    this.element.nativeElement.querySelector('summary')?.focus();
    const accepted = await this.confirmation.ask({
      title: 'Reset pastor invitation?',
      message: 'The invitation will return to Waiting on all screens. Any preparation, call or technical hold will be cleared.',
      action: 'Reset invitation',
    });
    if (accepted && this.realtime.canSend) this.songs.resetInvitation();
  }
}
