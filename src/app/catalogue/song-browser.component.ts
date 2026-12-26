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
import { CustomSongDialog } from './custom-song-dialog';
import { readKiroho } from './kiroho';
import { CatalogueService } from './catalogue.service';
import {
  SongOverride,
  CatalogueSong,
  parseLyrics,
  CORE_BOOKS,
  CUSTOM_BOOK,
} from './catalogue-model';
import { Song } from '../services/message.service';
import { checkLyrics, catalogueEntry, LyricCheck } from './lyric-check';
import { MUSICAL_KEYS } from '../services/song.service';
import { ConfirmationService } from '../shared/confirmation/confirmation.service';
import { LeaderProfileComponent } from './leader-profile.component';
import { SongbookLibraryComponent } from './songbook-library.component';

export interface SongSelection {
  song: Song;
  key: string;
  leaderId: string;
}
export type BrowserMode = 'live' | 'setlist' | 'browse' | 'manage' | 'project';
@Component({
  selector: 'app-song-browser',
  standalone: true,
  imports: [CommonModule, FormsModule, LeaderProfileComponent, SongbookLibraryComponent],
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
  readonly customBook = CUSTOM_BOOK;
  private readonly newSong = inject(CustomSongDialog);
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
        issue: this.lyricBadge(hit.song),
        excerpt: hit.lyricsMatch
          ? index.excerpt(hit.song.songId, this.searchQuery())
          : [],
      }));
  });
  trackResult(_index: number, result: { song: CatalogueSong }) {
    return result.song.songId;
  }
  ngOnDestroy() {
    this.destroyed = true;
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
      this.catalogue.availableBooks().find((b) => b.bookId === id)?.title || `Book ${id}`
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
  explicitPreview = false;
  previewInfo: LyricCheck | null = null;
  previewBlocks: ReturnType<typeof parseLyrics> = [];
  checking = false;
  checkProgress = 0;
  private destroyed = false;
  readonly report = signal<{
    songs: CatalogueSong[];
    issues: { song: CatalogueSong; check: LyricCheck }[];
    missing: number;
  } | null>(null);

  private lyricBadge(song: CatalogueSong) {
    if (!song.lyrics?.trim()) return 'No lyrics';
    if (song.lyrics.length > 50000) return 'Too long';
    const blocks = parseLyrics(song.lyrics);
    return !blocks.some(b => b.text.trim()) ? 'No lyric lines' :
      blocks.some(b => !b.text.trim()) ? 'Check lyrics' : '';
  }

  async checkCatalogue() {
    if (this.checking || !this.catalogue.ready()) return;
    this.error = '';
    if (this.detail) this.backToResults();
    this.report.set(null);
    this.checking = true;
    this.checkProgress = 0;
    const songs = this.catalogue.songs();
    const original = this.catalogue.source();
    const issues: { song: CatalogueSong; check: LyricCheck }[] = [];
    try {
      for (let i = 0; i < songs.length; i++) {
        if (this.destroyed) return;
        const song = songs[i];
        const check = checkLyrics(song, original[song.songId]);
        if (check.status !== 'ready') issues.push({ song, check });
        this.checkProgress = i + 1;
        // Yield between batches, even when checking books excluded by the search filters.
        if (this.checkProgress % 40 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
      this.report.set({ songs, issues, missing: issues.filter(r => r.check.status === 'missing').length });
    } finally { this.checking = false; }
  }

  preview(song: CatalogueSong, explicit = false) {
    this.explicitPreview = explicit || this.mode === 'project' || this.mode === 'browse';
    this.previewBlocks = parseLyrics(song.lyrics || '');
    this.previewInfo = checkLyrics(song, this.catalogue.source?.()[song.songId]);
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
      panel?.scrollIntoView({ block: 'start' });
    });
  }
  async addSong() {
    const query = this.query().trim();
    const saved = await this.newSong.addSong({
      title: query && !this.matches().length && !/^\d+$/.test(query) ? query.slice(0,180) : '',
      project: this.mode === 'project',
    });
    if (!saved) return;
    this.setQuery(saved.song.title);
    this.error = '';
    if (this.mode === 'manage' || this.mode === 'live' || this.mode === 'setlist') {
      this.preview(saved.song);
    }
    this.notice = (saved.created ? 'Saved to ' : 'Already in ') +
      CUSTOM_BOOK.title + ' · ' + saved.song.songNo;
    if (saved.project) await this.choose(saved.song, '');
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
      if (this.mode === 'project') {
        const check = checkLyrics(song, this.catalogue.source?.()[song.songId]);
        if (check.status === 'missing' || check.status === 'blocked')
          throw new Error(check.reason);
      }
      if (this.mode !== 'project' && (!leaderId || !this.keys.includes(key as any)))
        throw new Error('Choose a leader and key first.');
      if (leaderId !== this.catalogue.selectedLeader())
        throw new Error(
          'The selected leader changed. Please select the song again.',
        );
      const selected: SongSelection = {
        key, leaderId,
        song: catalogueEntry(song, this.book(song.book), key,
          this.catalogue.overrides()[song.songId]?.notes || ''),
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
  async chooseKiroho(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.busy || this.catalogue.loading()) return;
    this.busy = true;
    this.error = this.notice = '';
    try {
      const songs = await readKiroho(file);
      if (this.destroyed) return;
      const confirmed = await this.confirmation.ask({
        title: 'Import Nyimbo Cia Kiroho?',
        message: 'Import ' + songs.length + ' of 464 hymns into this room? Matching hymn numbers update the original text. Saved keys, local edits and omitted hymns stay unchanged.',
        action: 'Import hymns',
      });
      if (!confirmed || this.destroyed) return;
      await this.catalogue.importKiroho(songs);
      this.page.set(1);
    } catch (error) {
      this.error = error instanceof Error ? error.message : 'Could not import the book.';
    } finally { this.busy = false; }
  }
  async restore() {
    if (!this.detail) return;
    const id = this.detail.songId;
    if (
      !(await this.confirmation.ask({
        title: 'Use original text?',
        message:
          'Replace your local title and lyrics for this song with the imported text? Your performance notes and saved keys will stay.',
        action: 'Use original text',
      }))
    )
      return;
    const saved = await this.perform(
      () => this.catalogue.useSource(id),
      'Following the original title and lyrics again.',
    );
    if (saved) {
      const song = this.catalogue.songs().find((s) => s.songId === id);
      if (song) {
        this.preview(song);
        this.notice = 'Following the original title and lyrics again.';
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
