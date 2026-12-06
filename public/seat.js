import { newIdentity } from './secure.js';

let database, opening;
function openDatabase() {
  opening ??= new Promise((resolve,reject) => {
    const open = indexedDB.open('tsukimachi-device',1);
    open.onupgradeneeded = () => open.result.createObjectStore('seats');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = database = open.result;
      db.onclose = () => { if (database === db) database = null; };
      db.onversionchange = () => { db.close(); db.onclose(); };
      resolve(db);
    };
  }).finally(() => { opening = null; });
  return opening;
}
globalThis.addEventListener?.('pagehide', () => { database?.close(); database = null; });
async function store(mode,operation) {
  // Queue writes when the message arrives, before the tab can be discarded.
  const db = database || await openDatabase();
  return new Promise((resolve,reject) => {
    const tx = db.transaction('seats',mode);
    const req = operation(tx.objectStore('seats'));
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
    if (mode === 'readwrite') tx.commit?.();
  });
}
export async function createSeat() {
  const id = crypto.randomUUID(), identity = await newIdentity();
  await store('readwrite',s => s.put(identity,id));
  return {id,identity};
}
export const readSeat = id => store('readonly',s => s.get(id));
// The original string key remains the signing identity, including for seats from older versions.
export const rememberSession = saved => store('readwrite', s => s.put(saved, ['session', saved.seatId]));
export const savedSessions = () => store('readonly', s => s.getAll(IDBKeyRange.bound(['session'], ['session', []])));
const pendingKey = id => 'tsukimachi-pending-chat:' + id;
const muteKey = id => 'tsukimachi-muted:' + id;
export function readMutes(id) {
  try { return JSON.parse(localStorage.getItem(muteKey(id))); } catch { return null; }
}
export function writeMutes(id, playback, peers) {
  localStorage.setItem(muteKey(id), JSON.stringify({playback, peers:[...peers]}));
}
export async function readHistory(id) {
  try {
    const pending = localStorage.getItem(pendingKey(id));
    if (pending) return JSON.parse(pending);
  } catch {}
  return store('readonly', s => s.get(['history', id]));
}
export async function writeHistory(id, history) {
  // A reload can interrupt an IndexedDB transaction even after the line is on screen.
  // Keep this seat's latest snapshot until the durable write finishes.
  const key = pendingKey(id), snapshot = JSON.stringify(history);
  let pending = snapshot;
  try { localStorage.setItem(key, snapshot); }
  catch {
    // The old checkpoint may fit even when the new one exceeds the quota.
    try { pending = localStorage.getItem(key); } catch { pending = null; }
  }
  await store('readwrite', s => s.put(history, ['history', id]));
  try { if (pending !== null && localStorage.getItem(key) === pending) localStorage.removeItem(key); } catch {}
}
export function forgetSeat(id) {
  try { localStorage.removeItem(pendingKey(id)); localStorage.removeItem(muteKey(id)); } catch {}
  return store('readwrite', s => {
    s.delete(['session', id]);
    s.delete(['history', id]);
    return s.delete(id);
  });
}
