import { Injectable, inject } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';

import { CustomSongComponent, type NewSongDraft, type SavedSong } from './custom-song.component';
@Injectable({ providedIn: 'root' })
export class CustomSongDialog {
  private dialog = inject(Dialog);

  async addSong(draft: NewSongDraft = {}): Promise<SavedSong | undefined> {
    return firstValueFrom(this.dialog.open<SavedSong>(CustomSongComponent, {
      data: draft, width: '570px', maxWidth: '96vw', autoFocus: 'input[name=title]',
      restoreFocus: true, ariaLabel: 'Add song to Custom Additions',
    }).closed);
  }

}
