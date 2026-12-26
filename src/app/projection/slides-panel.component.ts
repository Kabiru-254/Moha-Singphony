import {Component, ElementRef, ViewChild, OnDestroy, inject, NgZone, ChangeDetectorRef} from '@angular/core';
import {ProjectionControlService} from './projection-control.service';
import {findSlides, PowerPoint, type PagePicture, type SlideEntry} from './powerpoint';
import {PowerPointLibrary, CACHE_VERSION, type SavedDeck} from './powerpoint-library';
import {SlideThumbnailComponent} from './slide-thumbnail.component';

@Component({
  selector: 'app-slides-panel',
  standalone: true,
  imports: [SlideThumbnailComponent],
  templateUrl: './slides-panel.component.html',
  styleUrl: './slides-panel.component.css'
})
export class SlidesPanelComponent implements OnDestroy {
  readonly desk = inject(ProjectionControlService);
  private zone = inject(NgZone);
  indexing = false;
  loadingText = '';
  private cd = inject(ChangeDetectorRef);
  private library = new PowerPointLibrary(this.desk.realtime.room());
  @ViewChild('search') search?: ElementRef<HTMLInputElement>;
  @ViewChild('list') list?: ElementRef<HTMLDivElement>;
  @ViewChild('file') file?: ElementRef<HTMLInputElement>;
  saved: SavedDeck[] = [];
  active?: SavedDeck;
  editing?: SavedDeck;
  removing?: SavedDeck;
  replacing?: SavedDeck;
  libraryOpen = true;
  libraryQuery = '';
  libraryError = '';
  deck?: PowerPoint;
  matches: SlideEntry[] = [];
  selected = 0;
  picture?: PagePicture;
  query = '';
  searching = false;
  grid = false;
  error = '';
  loading = false;
  dragging = false;
  private generation = 0;
  private token?: string;
  private warm?: ReturnType<typeof setTimeout>;
  private live?: {deck: PowerPoint; index: number; token: string; next?: string; failed?: boolean};
  private privateSelection = false;
  private pendingEnter = false;

  constructor() { void this.refreshLibrary(); }
  get visibleDecks() {
    const term = this.libraryQuery.trim().toLowerCase();
    return this.saved.filter(row => row.name.toLowerCase().includes(term));
  }
  get following() {
    const owner = this.desk.view.live.desk;
    return !!this.token && this.desk.owns && owner?.token === this.token && !!owner.deck;
  }
  get upNext() {
    const state = this.live;
    const owner = this.desk.view.live.desk;
    if (!state || !this.desk.owns || owner?.token !== state.token || !owner.deck || this.hidden) return;
    return owner.deck.number === state.index + 1 ? state : undefined;
  }
  get hidden() { return !!this.desk.view.live.projectionHidden; }

  private async refreshLibrary() {
    try { this.saved = await this.library.list(); }
    catch { this.libraryError = 'Local storage unavailable. You can still open a PowerPoint.'; }
    this.cd.markForCheck();
  }
  async remove(row: SavedDeck) {
    try {
      await this.library.remove(row.id);
      if (this.active?.id === row.id) this.active = undefined;
      this.removing = undefined;
      await this.refreshLibrary();
    } catch { this.libraryError = 'Could not delete the saved copy.'; }
    this.cd.markForCheck();
  }
  async rename(row: SavedDeck, name: string) {
    name = name.trim();
    if (!name) return;
    try {
      await this.library.update(row.id, {name});
      if (this.active?.id === row.id) this.active.name = name;
      this.editing = undefined;
      await this.refreshLibrary();
    } catch { this.libraryError = 'Could not rename this presentation.'; }
    this.cd.markForCheck();
  }
  pick(row?: SavedDeck) {
    this.replacing = row;
    this.file?.nativeElement.click();
  }
  private remember(index: number) {
    if (!this.active) return;
    const changes = {last: index, opened: Date.now()};
    Object.assign(this.active, changes);
    const row = this.saved.find(item => item.id === this.active!.id);
    if (row) Object.assign(row, changes);
    void this.library.update(this.active.id, changes).catch(() => {
      this.libraryError = 'Could not save this slide position.';
      this.cd.markForCheck();
    });
  }

  async open(input?: File | SavedDeck, replace?: SavedDeck) {
    this.dragging = false;
    if (!input || this.loading) return;
    const job = ++this.generation;
    this.pendingEnter = false;
    this.loading = true;
    this.loadingText = 'Opening presentation…';
    this.error = this.libraryError = '';
    let candidate: PowerPoint | undefined;
    try {
      const file = input instanceof File ? input : await this.library.file(input.id);
      if (!file) throw Error('This file is no longer saved. Upload it again.');
      PowerPoint.validate(file);
      const id = input instanceof File ? await this.library.identify(file) : input.id;
      const prior = this.saved.find(row => row.id === id);
      if (replace && prior && replace.id !== id) throw Error('This file is already in your library.');
      const cached = prior ? await this.library.cache(id).catch(() => undefined) : undefined;
      this.loadingText = cached ? 'Opening saved presentation…' : 'Preparing slides…';
      this.cd.markForCheck();
      candidate = await this.zone.runOutsideAngular(() => PowerPoint.open(file, cached));
      const index = Math.min(candidate.entries.length - 1, (replace || prior)?.last ?? 0);
      this.loadingText = 'Rendering slide ' + (index + 1) + '…';
      this.cd.markForCheck();
      const ready = candidate;
      const first = await this.zone.runOutsideAngular(() => ready.picture(index));
      const row: SavedDeck = {
        id, name: replace?.name ?? prior?.name ?? candidate.name, last: index,
        count: candidate.entries.length, opened: Date.now(), bytes: file.size,
        cover: prior?.cover || await candidate.thumbnail(0).catch(() => '')
      };
      if (job !== this.generation) { candidate.destroy(); return; }
      let saved = true;
      try {
        if (!prior || replace) await this.library.save(row, file, replace?.id);
        else await this.library.update(id, {opened: row.opened});
        await this.refreshLibrary();
      } catch {
        saved = false;
        this.libraryError = 'Opened for this session only. Free up space in Presentations and upload again to save.';
      }
      if (job !== this.generation) { candidate.destroy(); return; }
      if (this.deck !== this.live?.deck) this.deck?.destroy();
      if (this.live && (!this.desk.owns || this.live.token !== this.desk.view.live.desk?.token)) {
        this.live.deck.destroy();
        this.live = undefined;
      }
      this.deck = candidate;
      this.active = saved ? row : undefined;
      this.token = undefined;
      this.picture = first;
      this.selected = index;
      this.privateSelection = false;
      this.libraryOpen = this.pendingEnter = false;
      this.removing = this.editing = undefined;
      this.libraryQuery = '';
      this.closeSearch(true);
      this.prefetch(candidate, index);
      this.reveal(index);
      this.indexing = !cached;
      if (!cached) this.zone.runOutsideAngular(() => {
        setTimeout(() => void this.finishIndex(ready, saved ? id : undefined), 40);
      });
    } catch (e) {
      candidate?.destroy();
      this.error = e instanceof Error && /^(Choose|This file)/.test(e.message)
        ? e.message : 'Could not open this presentation. Choose an unprotected .pptx file.';
    } finally { this.loading = false; this.cd.markForCheck(); }
  }
  private async finishIndex(deck: PowerPoint, id?: string) {
    let last = 0;
    const refresh = (done: boolean) => {
      if (this.deck !== deck || (!done && performance.now() - last < 150)) return;
      last = performance.now();
      this.zone.run(() => {
        this.indexing = !done;
        if (this.searching) this.matches = findSlides(deck.entries, this.query);
        this.cd.markForCheck();
      });
    };
    try {
      if (!await deck.indexText(() => refresh(false))) return;
      refresh(true);
      if (id) {
        const data = {version:CACHE_VERSION, entries:deck.entries, prepared:deck.prepared};
        await this.library.storeCache(id, data).catch(() => {
          // Space for the original has priority over a disposable speedup.
        });
      }
    } catch {
      refresh(true);
      if (deck === this.deck) this.zone.run(() => {
        this.libraryError = 'Some slide text could not be indexed. You can still use slide numbers.';
        this.cd.markForCheck();
      });
    } finally { deck.prepared = undefined; }
  }
  snippet(row:SlideEntry){
    if(!row.text)return row.title;
    const text=row.text.replace(/\s+/g,' ');
    const term=this.query.toLowerCase().replace(/["“”]/g,'').trim();
    const pos=text.toLowerCase().indexOf(term);
    return pos>40?'…'+text.slice(pos-34):text;
  }
  leaveTab() { this.pendingEnter = false; }
  filter(value: string) {
    this.pendingEnter = false;
    this.query = value;
    this.searching = !!value.trim();
    this.matches = findSlides(this.deck?.entries ?? [], value);
    if (this.list) this.list.nativeElement.scrollTop = 0;
  }
  closeSearch(reset = false) {
    this.pendingEnter = false;
    this.searching = false;
    if (reset) this.query = '';
    this.matches = this.deck?.entries ?? [];
    this.search?.nativeElement.blur();
  }
  escape() {
    if (!this.searching && this.privateSelection && this.upNext?.deck === this.deck && this.live) {
      this.token = this.live.token;
      this.privateSelection = false;
      void this.show(this.live.index, false);
    }
    this.closeSearch(true);
  }
  enter(inputEvent: Event) {
    const event = inputEvent as KeyboardEvent;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || event.isComposing || this.loading) return;
    if (this.searching) {
      if (this.matches.length) this.choose(this.matches[0].index);
      return;
    }
    if (!this.following && this.privateSelection && !this.picture && !this.error) {
      this.pendingEnter = true;
    } else if (!this.following) this.project();
  }
  choose(index: number) {
    if (this.loading) return;
    this.token = undefined;
    this.privateSelection = true;
    this.closeSearch();
    void this.show(index, false);
  }
  private reveal(index: number) {
    requestAnimationFrame(() => {
      const list = this.list?.nativeElement;
      const item = list?.querySelector<HTMLElement>('[data-page="' + index + '"]');
      if (!list || !item || this.searching) return;
      const top = item.offsetTop, bottom = top + item.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    });
  }
  toggleGrid() {
    this.grid = !this.grid;
    this.reveal(this.selected);
  }
  private prefetch(deck: PowerPoint, index: number) {
    clearTimeout(this.warm);
    this.warm = setTimeout(() => {
      if (deck !== this.deck) return;
      for (const pos of [index + 1, index - 1]) {
        if (deck.entries[pos]) void deck.picture(pos).catch(() => {});
      }
    }, 80);
  }
  private async show(index: number, send: boolean) {
    const deck = this.deck;
    if (!deck?.entries[index] || this.loading) return;
    const job = ++this.generation;
    this.selected = index;
    this.pendingEnter = false;
    this.error = '';
    this.picture = undefined;
    const token = this.token;
    try {
      const page = await deck.picture(index);
      if (job !== this.generation) return;
      this.picture = page;
      this.remember(index);
      if (send && this.following && token === this.token) this.publish(page, false);
      else if (this.pendingEnter && !this.searching && !this.libraryOpen) this.project();
      this.prefetch(deck, index);
      this.reveal(index);
    } catch {
      if (job === this.generation) {
        this.token = undefined;
        this.error = 'Slide could not be rendered. Choose another slide or retry.';
      }
    } finally { this.cd.markForCheck(); }
  }

  // The next picture belongs to the live slide, never to a search result.
  private publish(page: PagePicture, take: boolean) {
    const deck = this.deck;
    if (!deck) return;
    const sent = this.desk.projectDeck(page.slide, page.full, take);
    const owner = this.desk.view.live.desk;
    if (!this.desk.owns || !owner?.token || !owner.deck) return;
    if (!this.hidden && owner.deck.id !== page.slide.id) return;
    this.token = owner.token;
    this.privateSelection = false;
    if (this.live && this.live.deck !== deck) this.live.deck.destroy();
    const state: NonNullable<SlidesPanelComponent['live']> = {deck, index: page.slide.number - 1, token: owner.token};
    this.live = state;
    if (deck.entries[state.index + 1]) {
      void deck.picture(state.index + 1).then(next => {
        if (this.live === state) state.next = next.full;
      }, () => { state.failed = true; }).finally(() => this.cd.markForCheck());
    }
    void sent?.then(ok => {
      if (!ok && this.live === state && this.token === state.token) {
        this.token = undefined;
        this.cd.markForCheck();
      }
    });
  }
  project() {
    if (!this.picture || !this.desk.realtime.canSend || this.loading || this.libraryOpen) return;
    this.closeSearch();
    this.publish(this.picture, true);
  }
  move(step: number) {
    if (this.searching || this.libraryOpen) return;
    void this.show(this.selected + step, this.following);
  }
  key(e: KeyboardEvent) {
    if (!this.deck || this.loading || this.libraryOpen) return;
    if (e.key === '/' || /^[0-9]$/.test(e.key)) {
      const input = this.search?.nativeElement;
      input?.focus();
      if (e.key === '/') input?.select();
      else {
        this.filter(e.key);
        if (input) { input.value = e.key; input.setSelectionRange(1,1); }
      }
    } else if (e.key === 'Escape') this.escape();
    else if (e.key === 'Enter') return this.enter(e);
    else if (this.searching) return;
    else if (['ArrowRight','PageDown','ArrowDown',' '].includes(e.key)) this.move(1);
    else if (['ArrowLeft','PageUp','ArrowUp'].includes(e.key)) this.move(-1);
    else return;
    e.preventDefault();
  }
  ngOnDestroy() {
    this.generation++;
    clearTimeout(this.warm);
    if (this.live && this.live.deck !== this.deck) this.live.deck.destroy();
    this.deck?.destroy();
    this.library.close();
  }
}
