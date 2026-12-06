// Store editable layers locally. DOM images and canvases cannot be cloned by IndexedDB.
window.EditDrafts = (() => {
  let connection;
  function open() {
    return (connection ??= new Promise((resolve, reject) => {
      const r = indexedDB.open("tela-video-drafts", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("works");
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    }));
  }
  async function save(key, value) {
    const marks = new Map();
    for (const [i, m] of value.marks) {
      const assets = new Map();
      for (const [id, img] of m.state.assets) {
        if (id === m.base) continue;
        assets.set(
          id,
          img instanceof HTMLCanvasElement ? img.toDataURL() : img.src,
        );
      }
      marks.set(i, { ...m, state: { ...m.state, assets } });
    }
    const snapshot = structuredClone({ ...value, marks });
    const db = await open();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("works", "readwrite");
      tx.objectStore("works").put(snapshot, key);
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
  }
  async function read(key, version) {
    const db = await open();
    const value = await new Promise((resolve, reject) => {
      const r = db.transaction("works").objectStore("works").get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    if (value?.version !== version) return null;
    for (const m of value.marks.values()) {
      for (const [id, url] of m.state.assets) {
        const img = new Image();
        img.src = url;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        canvas.getContext("2d").drawImage(img, 0, 0);
        m.state.assets.set(id, canvas);
      }
    }
    return value;
  }
  return { save, read };
})();
