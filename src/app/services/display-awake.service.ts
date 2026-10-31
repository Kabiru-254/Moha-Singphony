import { Injectable, signal } from '@angular/core';
interface ScreenLock {
  released: boolean;
  release(): Promise<void>;
  addEventListener(type: string, listener: () => void): void;
}
@Injectable({ providedIn: 'root' })
export class DisplayAwakeService {
  readonly status = signal('Keep screen awake');
  readonly standby = signal(false);
  private lock?: ScreenLock;
  private wanted = false;
  private requesting = false;
  constructor() {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.wanted)
        void this.enable();
    });
  }
  async enable(): Promise<void> {
    this.wanted = true;
    if (this.requesting || (this.lock && !this.lock.released)) return;
    const nav = navigator as Navigator & {
      wakeLock?: { request(type: 'screen'): Promise<ScreenLock> };
    };
    if (!nav.wakeLock) {
      this.status.set('Set device sleep to Never');
      return;
    }
    this.requesting = true;
    try {
      this.lock = await nav.wakeLock.request('screen');
      this.status.set('Screen kept awake');
      this.lock.addEventListener('release', () =>
        this.status.set('Wake lock released — tap to retry'),
      );
    } catch {
      this.status.set('Keep awake unavailable — tap to retry');
    } finally {
      this.requesting = false;
    }
  }
  async enterStandby(): Promise<void> {
    await this.enable();
    this.standby.set(true);
  }
}
