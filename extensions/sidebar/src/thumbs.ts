// Preview thumbnails (design/spec/03): 480 px wide JPEGs in IndexedDB, on this machine only, keyed by the
// page's stable id. Taken only at save time from a keyboard command or the page menu.

const DB = "strata-thumbs";
const STORE = "t";

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => {
      d.close();
      resolve(req ? req.result : undefined);
    };
    t.onerror = () => {
      d.close();
      reject(t.error);
    };
  });
}

export const getThumb = (sid: string) => tx<Blob>("readonly", (s) => s.get(sid) as IDBRequest<Blob>);
export const putThumb = (sid: string, blob: Blob) => tx("readwrite", (s) => void s.put(blob, sid));
export const thumbKeys = async () => ((await tx<IDBValidKey[]>("readonly", (s) => s.getAllKeys())) ?? []).map(String);
export async function delThumbs(sids: string[]): Promise<void> {
  if (!sids.length) return;
  await tx("readwrite", (s) => {
    for (const sid of sids) s.delete(sid);
  });
}

/** Shrink a captured screenshot to 480 px wide JPEG (works in the service worker). */
export async function shrink(dataUrl: string, width = 480): Promise<Blob> {
  const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const w = Math.min(width, bmp.width);
  const hgt = Math.round((bmp.height * w) / bmp.width);
  const c = new OffscreenCanvas(w, hgt);
  c.getContext("2d")!.drawImage(bmp, 0, 0, w, hgt);
  bmp.close();
  return c.convertToBlob({ type: "image/jpeg", quality: 0.8 });
}
