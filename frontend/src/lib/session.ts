/**
 * Whose page this is. The session cookie is shared by every tab, so another tab
 * can sign out, or in as someone else, without this one noticing. Who is signed
 * in is therefore written down where all tabs see it, and no request is sent,
 * and no answer used, once that is somebody else.
 */
import type { AuthProvider, AuthUser } from "../api/client";

const LAST_USER = "dinner:last-user";
export type Who = { providers: AuthProvider[]; user: AuthUser | null };

export const scopeOf = (user: AuthUser | null) => (user ? `u${user.id}` : "home");

/** Who used this browser last, so that the shopping list opens in a store without a connection. */
export function remembered(): Who | null {
  try {
    return JSON.parse(localStorage.getItem(LAST_USER) ?? "null") as Who | null;
  } catch {
    return null;
  }
}

/** The scope this page works for; null while nobody is signed in, or it isn't known yet. */
let mine: string | null = null;
/** Goes up whenever the page changes hands. What was asked for before that is not for whoever has it now. */
let turn = 0;
let onSwitched: () => void = () => {};

/** Called when another tab signed out, or in as someone else. */
export function setSwitchedHandler(handler: () => void): void {
  onSwitched = handler;
}

const owner = () => {
  const who = remembered();
  return who && scopeOf(who.user);
};

export function begin(who: Who): void {
  try {
    localStorage.setItem(LAST_USER, JSON.stringify(who));
  } catch {
    // Storage is full or off, see below.
  }
  // Without storage there is nothing to compare with, and nothing kept that could be mixed up.
  mine = owner() === scopeOf(who.user) ? scopeOf(who.user) : null;
}

export function end(): void {
  mine = null;
  turn++;
  try {
    localStorage.removeItem(LAST_USER);
  } catch {
    // Nothing was kept.
  }
}

function checkOwner(): void {
  if (mine === null || owner() === mine) return;
  mine = null;
  turn++;
  onSwitched();
}

window.addEventListener("storage", (event) => {
  if (event.key !== LAST_USER && event.key !== null) return;
  if (mine !== null) checkOwner();
  // Waiting at the sign-in page while someone signs in next door.
  else if (event.newValue) {
    turn++;
    onSwitched();
  }
});

/** Changes whenever the page changes hands. */
export const currentTurn = () => turn;

/** The same person, but another household: answers still on their way are about the one before. */
export function changeHousehold(): void {
  turn++;
}

const never = <T,>() => new Promise<T>(() => {});

/** Runs a request for whoever has the page now. If it changes hands before the answer, the answer never comes. */
export async function forOwner<T>(ask: () => Promise<T>): Promise<T> {
  const asked = turn;
  const over = () => {
    checkOwner();
    return asked !== turn;
  };
  if (over()) return never<T>();
  try {
    const answer = await ask();
    return over() ? never<T>() : answer;
  } catch (error) {
    if (over()) return never<T>();
    throw error;
  }
}
