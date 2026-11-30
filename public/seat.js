import { newIdentity } from './secure.js';

async function store(mode,operation) {
  const db = await new Promise((resolve,reject) => {
    const open = indexedDB.open('tsukimachi-device',1);
    open.onupgradeneeded = () => open.result.createObjectStore('seats');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  try {
    return await new Promise((resolve,reject) => {
      const tx = db.transaction('seats',mode);
      const req = operation(tx.objectStore('seats'));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}
export async function createSeat() {
  const id = crypto.randomUUID(), identity = await newIdentity();
  await store('readwrite',s => s.put(identity,id));
  return {id,identity};
}
export const readSeat = id => store('readonly',s => s.get(id));
export const forgetSeat = id => store('readwrite',s => s.delete(id));
