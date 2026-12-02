import { Injectable, inject } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';

import type {
  SongSelection,
  BrowserMode,
} from './song-browser.component';

@Injectable({ providedIn: 'root' })
export class SongPickerService {
  private dialog = inject(Dialog);

  async open(
    mode: BrowserMode,
    submit?: (selection: SongSelection) => Promise<void>,
  ): Promise<SongSelection | undefined> {
    const { SongBrowserComponent } =
      await import('./song-browser.component');

    return firstValueFrom(
      this.dialog.open<SongSelection>(SongBrowserComponent, {
        data: { mode, submit },
        panelClass: 'song-picker-panel',
        width: '1120px',
        maxWidth: '96vw',
        autoFocus: 'input[type=search]',
        restoreFocus: true,
        ariaLabel: 'Find a song',
      }).closed,
    );
  }
}
