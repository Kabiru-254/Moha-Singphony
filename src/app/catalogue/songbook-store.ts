import type { StoredBook } from './songbook-library';

// Downloaded songbooks live on this device only, one record per book. They have
// their own database so the room catalogue cache is never affected.
const STORE = 'books';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('This browser cannot store songbooks. Private browsing may be on.'));
    if (typeof indexedDB === 'undefined') { fail(); return; }
    let request: IDBOpenDBRequest;
    try { request = indexedDB.open('musify-songbooks', 1); } catch { fail(); return; }
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = fail;
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(new Error(
        tx.error?.name === 'QuotaExceededError'
          ? 'This device is out of storage. Remove a songbook and try again.'
          : 'Could not save on this device. Try again.',
      ));
    });
  } finally { db.close(); }
}

export const readStoredBooks = (): Promise<StoredBook[]> =>
  run('readonly', store => store.getAll() as IDBRequest<StoredBook[]>);
export const saveStoredBook = (book: StoredBook): Promise<IDBValidKey> =>
  run('readwrite', store => store.put(book, book.info.key));
export const deleteStoredBook = (key: string): Promise<undefined> =>
  run('readwrite', store => store.delete(key));
