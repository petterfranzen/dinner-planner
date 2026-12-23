import { useCallback, useSyncExternalStore } from "react";

/**
 * Small things kept in this browser: what is ticked, drafts and copies for when
 * the connection drops. Everything is filed under the signed-in user, so two
 * people on one computer never see each other's, and signing out clears it.
 */
const PREFIX = "dinner:";
let scope = "home";
const listeners = new Set<() => void>();
const cache = new Map<string, unknown>();

const full = (key: string) => `${PREFIX}${scope}:${key}`;

export function setScope(next: string): void {
  if (scope === next) return;
  scope = next;
  cache.clear();
  listeners.forEach((listener) => listener());
}

export function read<T>(key: string, fallback: T): T {
  const id = full(key);
  if (!cache.has(id)) {
    let value: unknown;
    try {
      const raw = localStorage.getItem(id);
      value = raw === null ? undefined : JSON.parse(raw);
    } catch {
      value = undefined;
    }
    cache.set(id, value);
  }
  return (cache.get(id) as T | undefined) ?? fallback;
}

export function write<T>(key: string, value: T | null): void {
  const id = full(key);
  cache.set(id, value ?? undefined);
  try {
    if (value === null) localStorage.removeItem(id);
    else localStorage.setItem(id, JSON.stringify(value));
  } catch {
    // Storage is full or off: the value still lives until the page is closed.
  }
  listeners.forEach((listener) => listener());
}

/** Forgets everything kept for the current user. */
export function clearScope(): void {
  const mine = `${PREFIX}${scope}:`;
  for (const key of Object.keys(localStorage)) if (key.startsWith(mine)) localStorage.removeItem(key);
  cache.clear();
  listeners.forEach((listener) => listener());
}

window.addEventListener("storage", (event) => {
  if (!event.key?.startsWith(PREFIX)) return;
  cache.delete(event.key);
  listeners.forEach((listener) => listener());
});

export function useStored<T>(key: string, fallback: T): [T, (value: T | null) => void] {
  const value = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => read(key, fallback),
  );
  return [value, useCallback((next: T | null) => write(key, next), [key])];
}
