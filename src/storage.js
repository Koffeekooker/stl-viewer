// =====================================================================
//  Names of everything this app keeps on the phone.
//
//  STL Viewer, Print Bridge and other apps live on the same address
//  (koffeekooker.github.io), so the browser gives them ONE common storage.
//  They only stay apart if every app uses its own names:
//    localStorage   <APP_ID>.settings, <APP_ID>.lang, …
//    IndexedDB      <APP_ID>            (recent files)
//    Cache storage  <APP_ID>-…          (sw.js)
//  Never write a storage name by hand, always use storeKey() / DB_NAME.
//
//  Up to v20 the Print Bridge used the names of the STL Viewer. It takes
//  over a copy once; the data of the STL Viewer is only read, never changed.
// =====================================================================
export const APP_ID = __PRINT__ ? 'printbridge' : 'stlviewer';
export const storeKey = name => `${APP_ID}.${name}`;
export const DB_NAME = APP_ID;

const OLD_ID = 'stlviewer';
const DONE = storeKey('separated');        // which parts were taken over

// Runs on import, i.e. before settings and language are read
if (__PRINT__) {
  try {
    for (const name of ['settings', 'lang']) {
      const old = localStorage.getItem(`${OLD_ID}.${name}`);
      if (old !== null && localStorage.getItem(storeKey(name)) === null) localStorage.setItem(storeKey(name), old);
    }
  } catch { /* storage unavailable */ }
}

/** Print Bridge, once: copy the recent files out of the STL Viewer's database.
 *  One transaction, so an interrupted copy leaves nothing half done. */
export async function takeOverRecent(db) {
  if (!__PRINT__) return;
  try {
    if (localStorage.getItem(DONE)) return;
    const files = await new Promise((resolve, reject) => {
      const req = indexedDB.open(OLD_ID);
      req.onupgradeneeded = () => req.transaction.abort();     // no STL Viewer here: do not create its database
      req.onerror = () => (req.error?.name === 'AbortError' ? resolve([]) : reject(req.error));
      req.onsuccess = () => {
        const old = req.result;
        const all = old.transaction('files').objectStore('files').getAll();
        all.onsuccess = () => { old.close(); resolve(all.result); };
        all.onerror = () => { old.close(); reject(all.error); };
      };
    });
    await new Promise((resolve, reject) => {
      const t = db.transaction('files', 'readwrite'), s = t.objectStore('files');
      const n = s.count();
      n.onsuccess = () => { if (!n.result) files.forEach(f => s.put(f)); };
      t.oncomplete = resolve;
      t.onerror = t.onabort = () => reject(t.error);
    });
    localStorage.setItem(DONE, '1');
  } catch (e) { console.warn('recent files not taken over', e); }
}
