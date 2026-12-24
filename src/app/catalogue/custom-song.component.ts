import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { CatalogueService } from './catalogue.service';
import { CatalogueSong, CUSTOM_BOOK } from './catalogue-model';

export interface NewSongDraft {
  title?: string;
  lyrics?: string;
  project?: boolean;
}
export interface SavedSong {
  song: CatalogueSong;
  project: boolean;
  created: boolean;
}

@Component({
  standalone: true,
  imports: [FormsModule],
  templateUrl: './custom-song.component.html',
  styleUrl: './custom-song.component.css',
})
export class CustomSongComponent {
  readonly catalogue = inject(CatalogueService);
  readonly dialog = inject<DialogRef<SavedSong>>(DialogRef);
  readonly draft = inject<NewSongDraft>(DIALOG_DATA);
  readonly book = CUSTOM_BOOK.title;
  title = this.draft.title || '';
  lyrics = this.draft.lyrics || '';
  saving = false;
  error = '';

  constructor() {
    this.catalogue.start();
  }

  async save(project = false) {
    if (this.saving) return;
    this.saving = true;
    this.dialog.disableClose = true;
    this.error = '';
    try {
      const result = await this.catalogue.addCustomSong(this.title, this.lyrics);
      this.dialog.close({ ...result, project });
    } catch (e) {
      this.error = e instanceof Error ? e.message : 'Could not save. Try again.';
      this.dialog.disableClose = false;
      this.saving = false;
    }
  }
}
