import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { ConfirmationService } from '../shared/confirmation/confirmation.service';
import { CatalogueService } from './catalogue.service';
import { normalizeSearch } from './song-search';
import { LibraryBook } from './songbook-library';
import { LibraryRow, SongbookLibraryService } from './songbook-library.service';

// Above this many songs, building the search list takes seconds on a phone.
const MANY_SONGS = 15_000;

@Component({
  selector: 'app-songbook-library',
  standalone: true,
  imports: [DecimalPipe],
  templateUrl: './songbook-library.component.html',
  styleUrl: './songbook-library.component.css',
})
export class SongbookLibraryComponent implements OnInit {
  readonly library = inject(SongbookLibraryService);
  private readonly catalogue = inject(CatalogueService);
  private readonly confirmation = inject(ConfirmationService);
  readonly filter = signal('');
  readonly downloadedSongs = computed(() =>
    this.catalogue.library().reduce((total, book) => total + book.songs.length, 0));
  readonly manySongs = computed(() => this.downloadedSongs() > MANY_SONGS);
  readonly groups = computed(() => {
    const terms = normalizeSearch(this.filter()).split(' ').filter(Boolean);
    const groups = new Map<string, LibraryRow[]>();
    for (const row of this.library.rows()) {
      const { title, subTitle, language, group } = row.info;
      const haystack = normalizeSearch([title, subTitle, language, group].join(' '));
      if (!terms.every(term => haystack.includes(term))) continue;
      groups.set(group, [...(groups.get(group) ?? []), row]);
    }
    return [...groups].map(([name, rows]) => ({ name, rows }));
  });

  ngOnInit() {
    void this.catalogue.loadLibrary();
    void this.library.loadList();
  }
  size(bytes: number) {
    return bytes >= 1e6 ? (bytes / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1000)) + ' KB';
  }
  async remove(info: LibraryBook) {
    const confirmed = await this.confirmation.ask({
      title: 'Remove ' + info.title + '?',
      message: 'This removes the book from this device only. Setlists, saved keys and local edits stay. You can download it again.',
      action: 'Remove book',
    });
    if (confirmed) await this.library.remove(info);
  }
}
