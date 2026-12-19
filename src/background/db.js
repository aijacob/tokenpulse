// TokenPulse keeps everything in IndexedDB on the extension's own origin.
//
// Why not chrome.storage? Content scripts running inside web pages can read chrome.storage.local.
// IndexedDB on chrome-extension://<id> is reachable only from TokenPulse's own pages and its
// service worker, so a compromised or hostile page has no path to your history.
//
// Writes are serialised through one queue, so two events never read-modify-write the same key
// at the same time.

const DB_NAME = 'tokenpulse';
const STORE = 'kv';
const SEEN = 'seen'; // one row per counted message: keyed hash, token count, time
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      if (!db.objectStoreNames.contains(SEEN)) db.createObjectStore(SEEN).createIndex('t', 't');
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbp = null; };
      resolve(db);
    };
    req.onerror = () => { dbp = null; reject(req.error); };
  });
  return dbp;
}

function tx(mode, fn, storeName = STORE) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    const store = t.objectStore(storeName);
    let result;
    Promise.resolve(fn(store)).then((r) => { result = r; }, reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const req = (r) => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

export function get(key, fallback = null) {
  return tx('readonly', (s) => req(s.get(key))).then((v) => (v === undefined ? fallback : v));
}

export function getMany(keys) {
  return tx('readonly', (s) => Promise.all(keys.map((k) => req(s.get(k))))).then((vals) =>
    Object.fromEntries(keys.map((k, i) => [k, vals[i] ?? null])));
}

export function keys() {
  return tx('readonly', (s) => req(s.getAllKeys()));
}

let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

export function set(obj) {
  return serial(() => tx('readwrite', (s) => {
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined || v === null) s.delete(k);
      else s.put(v, k);
    }
  }));
}

// Read, change and write one key with nothing else writing in between.
export function update(key, fn, fallback = null) {
  return serial(async () => {
    const cur = await tx('readonly', (s) => req(s.get(key)));
    const next = await fn(cur === undefined ? fallback : cur);
    await tx('readwrite', (s) => { if (next == null) s.delete(key); else s.put(next, key); });
    return next;
  });
}

export function remove(list) {
  return serial(() => tx('readwrite', (s) => { for (const k of list) s.delete(k); }));
}

export function clearAll(keep = []) {
  return serial(async () => {
    const all = await tx('readonly', (s) => req(s.getAllKeys()));
    await tx('readwrite', (s) => { for (const k of all) if (!keep.includes(k)) s.delete(k); });
  });
}

// ---------- counted messages ----------

export function seenGet(key) {
  return tx('readonly', (s) => req(s.get(key)), SEEN).then((v) => v ?? null);
}

export function seenPut(key, value) {
  return tx('readwrite', (s) => { s.put(value, key); }, SEEN);
}

export function seenPrune(before) {
  return tx('readwrite', (s) => new Promise((resolve) => {
    const cur = s.index('t').openCursor(IDBKeyRange.upperBound(before));
    cur.onsuccess = () => {
      const c = cur.result;
      if (!c) return resolve();
      c.delete();
      c.continue();
    };
    cur.onerror = () => resolve();
  }), SEEN);
}

export function seenClear() {
  return tx('readwrite', (s) => { s.clear(); }, SEEN);
}
