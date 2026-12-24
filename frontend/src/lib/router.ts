import { useSyncExternalStore } from "react";

/** A few paths do not need a routing library. nginx serves index.html for all of them. */
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());
window.addEventListener("popstate", tell);

export function go(path: string, replace = false): void {
  if (path === location.pathname + location.search) return;
  history[replace ? "replaceState" : "pushState"]({ inApp: true }, "", path);
  window.scrollTo(0, 0);
  tell();
}

/** Back to where the person came from, or to `fallback` when they opened this page directly. */
export function back(fallback: string): void {
  if (history.state?.inApp) history.back();
  else go(fallback, true);
}

export const usePath = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => location.pathname,
  );
