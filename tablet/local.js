/* Books kept on this tablet (home-screen copy only). Same calls as the stick's API in app.js. */
(function () {
  'use strict';
  let opening = null;
  const db = () => opening || (opening = new Promise((resolve, reject) => {
    const r = indexedDB.open('tvspritz', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('books', { keyPath: 'id' }); r.result.createObjectStore('meta', { keyPath: 'id' }); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => { opening = null; reject(r.error); };
  }));
  async function run(stores, how, work) {
    const t = (await db()).transaction(stores, how);
    return new Promise((resolve, reject) => {
      const req = work(t);
      t.oncomplete = () => resolve(req && req.result);
      t.onerror = t.onabort = () => reject(t.error && t.error.name === 'QuotaExceededError'
        ? new Error('This tablet is out of space.') : t.error || new Error('Could not save.'));
    });
  }
  const place = (id) => +localStorage.getItem('pos_' + id) || 0;

  window.LocalBooks = {
    list: async () => (await run(['meta'], 'readonly', (t) => t.objectStore('meta').getAll())).map((m) => ({ ...m, position: place(m.id) })),
    async get(id) {
      const b = await run(['books'], 'readonly', (t) => t.objectStore('books').get(id));
      if (!b) throw new Error('Book not found');
      return b;
    },
    async add(b, words) {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      const id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      const meta = { id, title: b.title, author: b.author, words, chapters: b.chapters.length, format: b.format, added: Date.now() };
      await run(['books', 'meta'], 'readwrite', (t) => {
        t.objectStore('books').put({ id, title: b.title, author: b.author, chapters: b.chapters });
        t.objectStore('meta').put(meta);
      });
      return meta;
    },
    async remove(id) {
      await run(['books', 'meta'], 'readwrite', (t) => { t.objectStore('books').delete(id); t.objectStore('meta').delete(id); });
      localStorage.removeItem('pos_' + id);
    },
    place,
    savePlace: (id, index) => localStorage.setItem('pos_' + id, index),
  };
})();
