import { useEffect, useState } from "react";

/**
 * Prototype storage for the person's own photos: scaled down and re-encoded
 * here, which also drops the location and camera data, and kept only in this
 * browser. docs/redesign.md says what the server needs before it can keep them.
 */
const LONGEST_SIDE = 900;
const listeners = new Set<() => void>();

function table(mode: IDBTransactionMode): Promise<IDBObjectStore> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("dinner-photos", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("photos");
    open.onsuccess = () => resolve(open.result.transaction("photos", mode).objectStore("photos"));
    open.onerror = () => reject(open.error);
  });
}

const done = <T,>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export async function savePhoto(key: string, file: Blob): Promise<void> {
  const image = await createImageBitmap(file);
  const side = Math.min(image.width, image.height);
  const size = Math.min(LONGEST_SIDE, side);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  canvas.getContext("2d")!.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
  const store = await table("readwrite");
  await done(store.put(canvas.toDataURL("image/jpeg", 0.8), key));
  listeners.forEach((listener) => listener());
}

export async function removePhoto(key: string): Promise<void> {
  await done((await table("readwrite")).delete(key));
  listeners.forEach((listener) => listener());
}

export async function clearPhotos(): Promise<void> {
  await done((await table("readwrite")).clear());
}

export function usePhoto(key: string | null): string | null {
  const [photo, setPhoto] = useState<string | null>(null);
  useEffect(() => {
    if (key === null) return setPhoto(null);
    let current = true;
    const load = () =>
      table("readonly")
        .then((store) => done(store.get(key)))
        .then((found) => current && setPhoto((found as string | undefined) ?? null))
        .catch(() => {});
    load();
    listeners.add(load);
    return () => {
      current = false;
      listeners.delete(load);
    };
  }, [key]);
  return photo;
}
