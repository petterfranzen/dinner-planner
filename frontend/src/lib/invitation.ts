import { useSyncExternalStore } from "react";

/**
 * The invitation in a link, /join#<token>. After the # it is never sent to a
 * server or written in a log. It leaves the address at once, and waits in this
 * tab while the person signs in, which leaves the app and comes back to "/".
 */
const KEY = "dinner:invitation";
const listeners = new Set<() => void>();
let token: string | null = null;
try {
  token = sessionStorage.getItem(KEY);
} catch {
  // Storage is off: it lives until the page is left.
}

function keep(next: string | null): void {
  token = next;
  try {
    if (next) sessionStorage.setItem(KEY, next);
    else sessionStorage.removeItem(KEY);
  } catch {
    // See above.
  }
  listeners.forEach((listener) => listener());
}

function take(): void {
  if (location.pathname !== "/join" || location.hash.length < 2) return;
  const found = location.hash.slice(1);
  history.replaceState(history.state, "", "/join");
  keep(found);
}
take();
// Another link opened in a tab that is already on this page.
window.addEventListener("hashchange", take);

export const waitingInvitation = () => token;
export const dropInvitation = () => keep(null);
export const linkFor = (invitation: string) => `${location.origin}/join#${invitation}`;

export const useInvitation = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => token,
  );
