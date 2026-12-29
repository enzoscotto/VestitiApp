// Photos of the garments, kept only on this phone (IndexedDB). localStorage would be too small.
let db;
const open = () => db ||= new Promise((resolve, reject) => {
  const r = indexedDB.open('vestiti-prova', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('foto');
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => { db = null; reject(r.error); };
});
async function run(mode, work) {
  const store = (await open()).transaction('foto', mode).objectStore('foto');
  return new Promise((resolve, reject) => {
    const r = work(store);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(new Error('Memoria del telefono non disponibile'));
  });
}
export const putPhoto = (id, blob) => run('readwrite', s => s.put(blob, id));
export const getPhoto = id => run('readonly', s => s.get(id));
export const deletePhoto = id => run('readwrite', s => s.delete(id));
export const clearPhotos = () => run('readwrite', s => s.clear());
