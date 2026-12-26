import type {SlideEntry} from './powerpoint';
// An expendable cache beside the original. Older libraries work unchanged.
export interface DeckCache { version: number; prepared?: File; entries: SlideEntry[] }
export const CACHE_VERSION = 1;
export interface SavedDeck {
  id: string;
  name: string;
  opened: number;
  last: number; // zero-based private selection
  count: number;
  cover: string;
  bytes: number;
}

// Only the operator's browser holds these files. Separate databases also keep
// older, unscoped installations from exposing presentations in another room.
export class PowerPointLibrary {
  private connection?: Promise<IDBDatabase>;
  constructor(private readonly room: string) {}

  private open() {
    return this.connection ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (!this.room) throw Error('Missing room');
      const request = indexedDB.open('musify-decks-v2:' + this.room, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('index', {keyPath: 'id'});
        request.result.createObjectStore('files');
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => this.close();
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
    });
  }

  private async run<T>(stores: string[], mode: IDBTransactionMode,
                       operation: (tx: IDBTransaction) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      tx.onabort = () => reject(tx.error);
      try {
        const result = operation(tx);
        tx.oncomplete = () => resolve(result.result);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  }

  async list() {
    const rows = await this.run<SavedDeck[]>(['index'], 'readonly', tx => tx.objectStore('index').getAll());
    return rows.sort((a, b) => b.opened - a.opened);
  }

  file(id: string) {
    return this.run<File | undefined>(['files'], 'readonly', tx => tx.objectStore('files').get(id));
  }

  async cache(id: string) {
    const data = await this.run<DeckCache | undefined>(['files'], 'readonly',
      tx => tx.objectStore('files').get('cache:' + id));
    return data?.version === CACHE_VERSION ? data : undefined;
  }

  storeCache(id: string, data: DeckCache) {
    return this.run(['files'], 'readwrite', tx => {
      const files = tx.objectStore('files');
      const check = files.getKey(id);
      check.onsuccess = () => {
        if (check.result) files.put(data, 'cache:' + id);
      };
      return check;
    });
  }

  save(row: SavedDeck, file: File, replace?: string) {
    return this.run(['index', 'files'], 'readwrite', tx => {
      if (replace && replace !== row.id) {
        tx.objectStore('index').delete(replace);
        tx.objectStore('files').delete(replace);
        tx.objectStore('files').delete('cache:' + replace);
      }
      tx.objectStore('files').put(file, row.id);
      return tx.objectStore('index').put(row);
    });
  }

  update(id: string, changes: Partial<Pick<SavedDeck, 'last'|'opened'|'name'>>) {
    return this.run(['index'], 'readwrite', tx => {
      const index = tx.objectStore('index');
      const request = index.get(id);
      request.onsuccess = () => {
        if (request.result) index.put({...request.result, ...changes});
      };
      return request;
    });
  }

  remove(id: string) {
    return this.run(['index','files'], 'readwrite', tx => {
      tx.objectStore('files').delete(id);
      tx.objectStore('files').delete('cache:' + id);
      return tx.objectStore('index').delete(id);
    });
  }

  async identify(file: File) {
    const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  }

  close() {
    void this.connection?.then(db => db.close(), () => {});
    this.connection = undefined;
  }
}
