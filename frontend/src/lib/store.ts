import { useCallback, useSyncExternalStore } from "react";
import { safely } from "./storage";

/**
 * Small things kept in this browser: what is ticked, drafts and copies for when
 * the connection drops. Everything is filed under the signed-in user, so two
 * people on one computer never see each other's, and signing out clears it.
 */
const PREFIX = "dinner:";
let scope = "home";
/** Shut from the moment the page changes hands until someone has it again: nothing late is filed under the wrong name. */
let shut = false;
const listeners = new Set<() => void>();
const cache = new Map<string, unknown>();

const full = (key: string) => `${PREFIX}${scope}:${key}`;

export function setScope(next: string): void {
  shut = false;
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
  if (shut) return;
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

/** The names of everything kept for this person that begins like this. */
export function keysLike(start: string): string[] {
  try {
    const found = Object.keys(localStorage).filter((id) => id.startsWith(full(start)));
    return found.map((id) => id.slice(full("").length));
  } catch {
    return []; // Storage is off.
  }
}

export function shutStore(): void {
  shut = true;
}

/** Forgets everything kept for the current user, and keeps nothing more for them. */
export function clearScope(): void {
  shut = true;
  const mine = `${PREFIX}${scope}:`;
  safely(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith(mine)) localStorage.removeItem(key);
  }, undefined);
  cache.clear();
  listeners.forEach((listener) => listener());
}

/** What the person made here themselves. Everything else is a copy of what the server has, or marks on such a copy. */
const OWN = /^(?:draft:|timers|welcomed)/;

/** After moving to another household: the copies here are of the one before. */
export function forgetCopies(): void {
  const mine = `${PREFIX}${scope}:`;
  safely(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith(mine) && !OWN.test(key.slice(mine.length))) localStorage.removeItem(key);
  }, undefined);
  for (const id of [...cache.keys()]) if (!OWN.test(id.slice(mine.length))) cache.delete(id);
  listeners.forEach((listener) => listener());
}

window.addEventListener("storage", (event) => {
  // No key: everything was removed at once.
  if (event.key === null) cache.clear();
  else if (event.key.startsWith(PREFIX)) cache.delete(event.key);
  else return;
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
