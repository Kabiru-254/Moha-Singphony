import { format, validCode, Managed, Device } from './spark-rooms';
import { DatePipe, KeyValuePipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RoomAccessService } from './room-access.service';
import { RealtimeSyncService } from '../services/realtime-sync.service';

@Component({
  selector: 'app-room-access',
  standalone: true,
  imports: [FormsModule, DatePipe, KeyValuePipe],
  templateUrl: './room-access.component.html',
  styleUrl: './room-access.component.css',
})
export class RoomAccessComponent {
  readonly a = inject(RoomAccessService);
  readonly live = inject(RealtimeSyncService);
  readonly catalogue = this.a.catalogue;
  room = new URLSearchParams(location.search).get('room') || '';
  pin = '';
  format = format;
  pairInput = '';
  pairPanel = false;
  deleting?: Device;
  sharedCode = '';
  sharedRoom = '';
  profile = '';
  name = '';
  target = '';
  qr = '';
  invite = '';
  copied = false;
  menu = false;
  action = 'create';
  editing = false;
  savingLeader = false;
  readonly labels: Record<string, string> = {
    create: 'Create room',
    adopt: 'Register existing room',
    rotate: 'Change access code',
    reset: 'Reset all access',
    block: 'Suspend room',
    transfer: 'Transfer ownership',
    pause: 'Pause room',
    resume: 'Resume room',
  };
  get validRoom() {
    return /^[A-Za-z0-9_-]{1,80}$/.test(this.room.trim());
  }
  get validPin() {
    return validCode(this.pin);
  }
  get home() {
    return /^\/(role-selection)?\/?$/.test(location.pathname);
  }
  async enter() {
    if (this.validRoom && this.validPin) {
      const pin = this.pin;
      this.pin = '';
      await this.a.join(this.room.trim(), pin);
    }
  }
  choose(action: string, room = '') {
    this.editing = true;
    this.action = action;
    this.room = room;
    this.pin = this.target = '';
    this.a.error.set('');
    this.a.notice.set('');
    this.invite = this.qr = '';
    setTimeout(() => document.getElementById('manage-form')?.scrollIntoView({block:'center'}));
  }
  save() {
    if (!this.validRoom || this.a.working()) return;
    void this.a.run(async () => {
      const action = this.action,
        room = this.room.trim();
      await this.a.manage(action, room, this.target.trim());
      this.editing = false;
      this.action = 'create';
      this.room = this.target = '';
      if (['create', 'adopt', 'rotate', 'reset'].includes(action)) {
        const item = this.a.rooms().find((r) => r.room === room);
        if (item && !item.paused) void this.share(item);
      }
    });
  }
  linkFor(item: Managed) {
    return this.a.link(item.room) + '#invite=' + item.code;
  }
  async share(item: Managed) {
    const link = this.linkFor(item);
    this.sharedRoom = item.room;
    this.sharedCode = format(item.code);
    this.invite = link;
    this.copied = false;
    this.qr = '';
    try {
      const qr = (await import('qrcode')).default;
      const image = await qr.toDataURL(link, {
        width: 224,
        margin: 3,
        color: { dark: '#183d32' },
      });
      if (this.invite === link) this.qr = image;
    } catch {
      /* The link remains available even without QR generation. */
    }
  }
  async copy(input: HTMLInputElement) {
    try {
      await navigator.clipboard.writeText(this.invite);
      this.copied = true;
    } catch {
      input.classList.remove('copy-source');
      input.focus();
      input.select();
    }
  }
  async lead() {
    if (this.savingLeader || this.a.working() || !this.a.controlReady() ||
        !this.catalogue.leadersReady() || !this.live.canSend) return;
    this.savingLeader = true;
    try {
    let profile = this.profile;
    if (this.name.trim()) {
      try {
        await this.catalogue.createLeader(this.name);
        profile = this.catalogue.selectedLeader();
      } catch (e) {
        this.a.error.set(
          e instanceof Error ? e.message : 'Could not add leader.',
        );
        return;
      }
    }
    if (profile) await this.a.command('lead', '', profile);
    } finally {
      this.savingLeader = false;
    }
  }
  closePair() {
    this.pairPanel = false;
    this.pairInput = '';
    this.a.matching.set(null);
    this.a.error.set('');
    this.a.notice.set('');
  }
  async approve() {
    await this.a.acceptPair();
    if (!this.a.matching()) {
      this.pairPanel = false;
      this.pairInput = '';
    }
  }
  via(device: Device) {
    if (device.via === 'code') return 'Room code or invitation';
    return (
      'Paired by ' +
      (this.a.devices().find((d) => d.uid === device.via)?.label ||
        'a former device')
    );
  }
  retry() {
    location.reload();
  }
}
