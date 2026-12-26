import { Injectable, computed, inject, signal } from '@angular/core';
import { CatalogueService } from './catalogue.service';
import {
  LibraryBook,
  libraryBookId,
  readLibraryBook,
  readLibraryIndex,
} from './songbook-library';
import { deleteStoredBook, saveStoredBook } from './songbook-store';

export interface LibraryRow {
  info: LibraryBook;
  state: 'available' | 'downloaded' | 'update';
}

@Injectable({ providedIn: 'root' })
export class SongbookLibraryService {
  private readonly catalogue = inject(CatalogueService);
  private readonly index = signal<LibraryBook[]>([]);
  readonly listState = signal<'idle' | 'loading' | 'ready' | 'offline'>('idle');
  readonly busyKeys = signal<ReadonlySet<string>>(new Set());
  readonly errors = signal<Record<string, string>>({});

  // Downloaded books stay listed when offline, or if they leave the library.
  readonly rows = computed<LibraryRow[]>(() => {
    const stored = new Map(this.catalogue.library().map(b => [b.info.key, b.info]));
    const listed = this.index();
    const known = new Set(listed.map(b => b.key));
    return [
      ...listed.map((info): LibraryRow => {
        const have = stored.get(info.key);
        return { info, state: !have ? 'available' : have.rev === info.rev ? 'downloaded' : 'update' };
      }),
      ...[...stored.values()].filter(b => !known.has(b.key))
        .map((info): LibraryRow => ({ info, state: 'downloaded' })),
    ];
  });

  async loadList(): Promise<void> {
    if (this.listState() === 'loading' || this.listState() === 'ready') return;
    this.listState.set('loading');
    try {
      this.index.set(readLibraryIndex(await this.fetchJson('songbooks/index.json', 'no-cache')));
      this.listState.set('ready');
    } catch {
      this.listState.set('offline');
    }
  }

  download(info: LibraryBook): Promise<void> {
    return this.perform(info.key, async () => {
      // The revision in the address stops an old cached copy being used.
      const raw = await this.fetchJson(`songbooks/${info.key}.json?v=${info.rev}`, 'default');
      const book = { info, songs: readLibraryBook(raw, info) };
      await saveStoredBook(book);
      this.catalogue.addLibraryBook(book);
      // Ask the browser not to clear downloaded books when storage runs low.
      void navigator.storage?.persist?.().catch(() => false);
    });
  }

  remove(info: LibraryBook): Promise<void> {
    return this.perform(info.key, async () => {
      await deleteStoredBook(info.key);
      this.catalogue.removeLibraryBook(info.key, libraryBookId(info.slot));
    });
  }

  private async perform(key: string, action: () => Promise<void>): Promise<void> {
    if (this.busyKeys().has(key)) return;
    this.busyKeys.update(keys => new Set([...keys, key]));
    this.errors.update(({ [key]: _, ...rest }) => rest);
    try {
      await this.catalogue.loadLibrary();
      await action();
    } catch (error) {
      this.errors.update(all => ({
        ...all, [key]: error instanceof Error ? error.message : 'Something went wrong. Try again.',
      }));
    } finally {
      this.busyKeys.update(keys => new Set([...keys].filter(k => k !== key)));
    }
  }

  private async fetchJson(path: string, cache: RequestCache): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(new URL(path, document.baseURI), { cache, signal: AbortSignal.timeout(60_000) });
    } catch {
      throw new Error('Could not download. Check your connection and try again.');
    }
    // Hosting answers a missing file with the app page, so check the type too.
    if (!response.ok || !response.headers.get('content-type')?.includes('json'))
      throw new Error('This songbook is not on the server yet.');
    try { return await response.json(); }
    catch { throw new Error('The download was cut short. Try again.'); }
  }
}
