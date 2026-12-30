// Data of the app on this phone: everything in memory, saved in IndexedDB.
const STORES = ['items', 'photos', 'meta'];
let db;
export const state = { items: [], meta: {} };
const wait = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(new Error('Memoria del telefono non disponibile')); });
const store = (name, mode = 'readonly') => db.transaction(name, mode).objectStore(name);

export async function load() {
  const open = indexedDB.open('vestiti-db', 1);
  open.onupgradeneeded = () => STORES.forEach(s => open.result.createObjectStore(s, { keyPath: 'id' }));
  db = await wait(open);
  state.items = (await wait(store('items').getAll())).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  state.meta = Object.fromEntries((await wait(store('meta').getAll())).map(m => [m.id, m.value]));
}
export const item = id => state.items.find(i => i.id === id);

const listeners = [];
/** Called after every change made by the user, to send it to GitHub. */
export const onChange = f => listeners.push(f);

export async function saveItem(it, { quiet = false } = {}) {
  it.updatedAt = new Date().toISOString();
  if (!item(it.id)) state.items.unshift(it);
  await wait(store('items', 'readwrite').put(it));
  if (!quiet) listeners.forEach(f => f());
}
export async function removeItem(it) {
  state.items = state.items.filter(x => x !== it);
  await wait(store('items', 'readwrite').delete(it.id));
  for (const id of photoIds(it)) for (const k of [id, id + '-mini']) await wait(store('photos', 'readwrite').delete(k));
  listeners.forEach(f => f());
}
export async function replaceItems(items) {
  await wait(store('items', 'readwrite').clear());
  for (const it of items) await wait(store('items', 'readwrite').put(it));
  state.items = items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export async function setMeta(id, value) {
  state.meta[id] = value;
  await wait(store('meta', 'readwrite').put({ id, value }));
}

/** Photos taken by the user (sent to GitHub) and drawings made by the PC (received from GitHub). */
export const photoIds = it => [...it.photos.map(p => p.id), ...(it.drawing ? [it.drawing.photo] : [])];
export const getPhoto = async id => (await wait(store('photos').get(id))) ?? null;
/** sent: already on GitHub, or not to be sent. */
export const putPhoto = (id, blob, sent = false) => wait(store('photos', 'readwrite').put({ id, blob, sent }));
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
