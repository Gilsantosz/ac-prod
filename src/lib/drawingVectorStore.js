// Device cache of drawings already vectorized. Stored PCP images are immutable per storage
// path, so a vector stays valid; entries are only read after the RLS-scoped image query
// returned that path in the current workspace. Cleared on sign-out. Best effort: any
// failure (private mode, quota, no IndexedDB) just falls back to downloading.
const DB = 'leoflow-drawings', STORE = 'vectors', VERSION = 1, LIMIT = 800;
let opening = null;

function open() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  opening ||= new Promise(resolve => {
    try {
      const request = indexedDB.open(DB, VERSION);
      request.onupgradeneeded = () => { const store = request.result.createObjectStore(STORE, { keyPath: 'key' }); store.createIndex('used', 'used'); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  return opening;
}

function run(mode, action) {
  return open().then(db => db && new Promise(resolve => {
    try {
      const tx = db.transaction(STORE, mode), store = tx.objectStore(STORE);
      let result = null;
      action(store, value => { result = value; });
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () => resolve(null);
    } catch { resolve(null); }
  })).catch(() => null);
}

export function readDrawingVector(key) {
  return run('readonly', (store, done) => { const request = store.get(key); request.onsuccess = () => done(request.result?.value ?? null); });
}

export function saveDrawingVector(key, value) {
  return run('readwrite', store => {
    store.put({ key, value, used: Date.now() });
    // Keep the newest entries only.
    const count = store.count();
    count.onsuccess = () => {
      let extra = count.result - LIMIT;
      if (extra <= 0) return;
      store.index('used').openCursor().onsuccess = event => { const cursor = event.target.result; if (cursor && extra-- > 0) { cursor.delete(); cursor.continue(); } };
    };
  });
}

export function clearDrawingVectors() {
  return run('readwrite', store => store.clear());
}
