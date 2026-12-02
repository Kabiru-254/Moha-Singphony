// Read-through browser cache; Firebase remains authoritative. No queued/offline writes.
export async function catalogueCache(key: string, value?: unknown): Promise<any> {
  if (typeof indexedDB === 'undefined') return null;
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try { request = indexedDB.open('musify-catalogue-cache', 1); } catch { resolve(null); return; }
    request.onupgradeneeded = () => request.result.createObjectStore('catalogues');
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
    request.onsuccess = () => {
      const db = request.result;
      let tx: IDBTransaction;
      try { tx = db.transaction('catalogues', value === undefined ? 'readonly' : 'readwrite'); }
      catch { db.close(); resolve(null); return; }
      const store = tx.objectStore('catalogues');
      let operation: IDBRequest;
      try { operation = value === undefined ? store.get(key) : store.put(value, key); }
      catch { db.close(); resolve(null); return; }
      let result: unknown = null;
      operation.onsuccess = () => { result = operation.result; };
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onerror = tx.onabort = () => { db.close(); resolve(null); };
    };
  });
}
