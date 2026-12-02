import {
  Component,
  Input,
  OnInit,
  OnDestroy,
  computed,
  effect,
  untracked,
  ViewChild,
  ElementRef,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { CatalogueService } from './catalogue.service';
import {
  SongOverride,
  CatalogueSong,
  parseLyrics,
  CORE_BOOKS,
} from './catalogue-model';
import { Song } from '../services/message.service';
import { MUSICAL_KEYS } from '../services/song.service';
import { ConfirmationService } from '../shared/confirmation/confirmation.service';
import { LeaderProfileComponent } from './leader-profile.component';

export interface SongSelection {
  song: Song;
  key: string;
  leaderId: string;
}
export type BrowserMode = 'live' | 'setlist' | 'browse' | 'manage' | 'project';
@Component({
  selector: 'app-song-browser',
  standalone: true,
  imports: [CommonModule, FormsModule, LeaderProfileComponent],
  templateUrl: './song-browser.component.html',
  styleUrl: './song-browser.component.css',
})
export class SongBrowserComponent implements OnInit, OnDestroy {
  @Input() mode: BrowserMode = 'manage';
  private data = inject<{ mode: BrowserMode; submit?: (selection: SongSelection) => Promise<void> }>(DIALOG_DATA, { optional: true });
  readonly dialog = inject<DialogRef<SongSelection>>(DialogRef, {
    optional: true,
  });
  readonly catalogue = inject(CatalogueService);
  private readonly confirmation = inject(ConfirmationService);
  private original = { title: '', lyrics: '', notes: '' };
  readonly keys = MUSICAL_KEYS;
  readonly query = signal('');
  readonly searchMode = signal<'phrase' | 'words'>('phrase');
  readonly page = signal(1);
  readonly pageSize = 40;
  private readonly searchQuery = signal('');
  private searchTimer?: ReturnType<typeof setTimeout>;
  readonly searching = computed(() => this.query() !== this.searchQuery());
  readonly matches = computed(() =>
    this.catalogue
      .searchIndex()
      .search(this.searchQuery(), this.catalogue.enabledBooks(), this.searchMode()),
  );
  readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.matches().length / this.pageSize)),
  );
  readonly currentPage = computed(() =>
    Math.min(this.page(), this.totalPages()),
  );
  readonly results = computed(() => {
    const index = this.catalogue.searchIndex();
    return this.matches()
      .slice(
        (this.currentPage() - 1) * this.pageSize,
        this.currentPage() * this.pageSize,
      )
      .map((hit) => ({
        song: hit.song,
        excerpt: hit.lyricsMatch
          ? index.excerpt(hit.song.songId, this.searchQuery())
          : [],
      }));
  });
  trackResult(_index: number, result: { song: CatalogueSong }) {
    return result.song.songId;
  }
  ngOnDestroy() {
    clearTimeout(this.searchTimer);
    cancelAnimationFrame(this.focusFrame);
  }
  @ViewChild('detailsPanel') detailsPanel?: ElementRef<HTMLElement>;
  private focusFrame = 0;
  detail: CatalogueSong | null = null;
  pickingKey = false;
  chosenKey = '';
  title = '';
  lyrics = '';
  notes = '';
  busy = false;
  error = '';
  notice = '';
  constructor() {
    effect(() => {
      const leader = this.catalogue.selectedLeader();
      if (this.detail)
        this.chosenKey = untracked(() => this.catalogue.preferredKey(
          this.detail!.songId,
          leader,
        ));
    });
  }
  ngOnInit() {
    this.mode = this.data?.mode ?? this.mode;
    this.catalogue.start();
  }
  book(id: number) {
    return (
      this.catalogue.books().find((b) => b.bookId === id)?.title || `Book ${id}`
    );
  }
  core(id: number) {
    return CORE_BOOKS.includes(id);
  }
  toggle(id: number, event: Event) {
    this.catalogue.toggleBook(id, (event.target as HTMLInputElement).checked);
    this.page.set(1);
  }
  setQuery(value: string) {
    this.query.set(value);
    clearTimeout(this.searchTimer);
    const apply = () => {
      this.searchQuery.set(value);
      this.page.set(1);
    };
    if (!value.trim()) apply();
    else this.searchTimer = setTimeout(apply, 120);
  }
  preview(song: CatalogueSong) {
    this.detail = song;
    this.pickingKey = (this.mode === 'live' || this.mode === 'setlist') && !this.catalogue.preferredKey(song.songId);
    this.title = song.title;
    this.lyrics = song.lyrics;
    this.notes = this.catalogue.overrides()[song.songId]?.notes || '';
    this.chosenKey = this.catalogue.preferredKey(song.songId);
    this.original = {
      title: this.title,
      lyrics: this.lyrics,
      notes: this.notes,
    };
    this.error = '';
    this.notice = '';
    this.focusDetails();
  }
  backToResults() {
    this.detail = null;
    this.pickingKey = false;
    this.error = '';
  }
  private focusDetails() {
    cancelAnimationFrame(this.focusFrame);
    this.focusFrame = requestAnimationFrame(() => {
      const panel = this.detailsPanel?.nativeElement;
      panel?.focus({ preventScroll: true });
      panel?.scrollIntoView({ block: 'nearest' });
    });
  }
  blocks() {
    return parseLyrics(this.detail?.lyrics || '');
  }
  async select(song: CatalogueSong) {
    if (this.mode === 'project') {
      await this.choose(song, '');
      return;
    }
    if (this.mode === 'manage' || this.mode === 'browse') {
      this.preview(song);
      return;
    }
    if (!this.catalogue.activeLeader()) {
      this.preview(song);
      this.pickingKey = true;
      this.error = 'Choose who is leading, then select a starting key.';
      return;
    }
    const key = this.catalogue.preferredKey(song.songId);
    if (key) {
      await this.choose(song, key);
      return;
    }
    this.preview(song);
    this.pickingKey = true;
    this.chosenKey = '';
  }
  async choose(song: CatalogueSong, key: string) {
    if (this.busy) return;
    const leaderId = this.catalogue.selectedLeader();
    const previousDisableClose = this.dialog?.disableClose;
    if (this.dialog) this.dialog.disableClose = true;
    this.busy = true;
    this.error = '';
    try {
      if (this.mode === 'project' && !parseLyrics(song.lyrics).some(block => block.text.trim()))
        throw new Error('This song has no lyrics to project. Choose another song or add its lyrics first.');
      if (this.mode !== 'project' && (!leaderId || !this.keys.includes(key as any)))
        throw new Error('Choose a leader and key first.');
      if (leaderId !== this.catalogue.selectedLeader())
        throw new Error(
          'The selected leader changed. Please select the song again.',
        );
      const blocks = parseLyrics(song.lyrics);
      const selected: SongSelection = {
        key,
        leaderId,
        song: {
          id: song.songId,
          catalogueId: song.songId,
          bookId: song.book,
          songNo: song.songNo,
          bookTitle: this.book(song.book),
          lyrics: song.lyrics,
          title: song.title,
          keys: key ? [key] : [],
          tempo: 0,
          notes: this.catalogue.overrides()[song.songId]?.notes || '',
          structure: blocks.map((b) => b.label),
          steps: blocks.map((b) => ({
            id: `songlib_${song.songId}_${b.id}`,
            label: b.label,
            instruction: '',
            keyAction: 'keep',
          })),
          kind: 'song',
        },
      };
      // Keep the selection visible until the caller confirms it was accepted.
      await this.data?.submit?.(selected);
      this.dialog?.close(selected);
    } catch (e) {
      this.error =
        e instanceof Error ? e.message : 'Could not select this song.';
    } finally {
      this.busy = false;
      if (this.dialog) this.dialog.disableClose = previousDisableClose;
    }
  }
  async saveKey() {
    if (!this.detail) return;
    await this.perform(
      () => this.catalogue.setPreferredKey(this.detail!.songId, this.chosenKey),
      'Preferred starting key saved. Live performances are unchanged.',
    );
  }
  async saveContent() {
    if (!this.detail) return;
    const id = this.detail.songId;
    const patch: Partial<SongOverride> = {};
    for (const field of ['title', 'lyrics', 'notes'] as const)
      if (this[field] !== this.original[field]) patch[field] = this[field];
    const saved = await this.perform(
      () => this.catalogue.saveOverride(id, patch),
      'Local details saved. Prepared setlists are unchanged.',
    );
    if (saved) {
      const song = this.catalogue.songs().find((s) => s.songId === id);
      if (song) {
        this.preview(song);
        this.notice = 'Local details saved. Prepared setlists are unchanged.';
      }
    }
  }
  async restore() {
    if (!this.detail) return;
    const id = this.detail.songId;
    if (
      !(await this.confirmation.ask({
        title: 'Use SongLib text?',
        message:
          'Replace your local title and lyrics for this song with the current SongLib text? Your performance notes and saved keys will stay.',
        action: 'Use SongLib text',
      }))
    )
      return;
    const saved = await this.perform(
      () => this.catalogue.useSource(id),
      'Following SongLib title and lyrics again.',
    );
    if (saved) {
      const song = this.catalogue.songs().find((s) => s.songId === id);
      if (song) {
        this.preview(song);
        this.notice = 'Following SongLib title and lyrics again.';
      }
    }
  }
  private async perform(action: () => Promise<void>, message: string) {
    this.busy = true;
    this.error = '';
    try {
      await action();
      this.notice = message;
      return true;
    } catch (e) {
      this.error = e instanceof Error ? e.message : 'Save failed.';
      return false;
    } finally {
      this.busy = false;
    }
  }
}
