import { useSyncExternalStore } from "react";

/** The language the app speaks. People's own recipes keep the language they were written in. */
export type Lang = "sv" | "en";

const KEY = "dinner:language";
const isLang = (value: unknown): value is Lang => value === "sv" || value === "en";

/** What someone chose on this device, or null if they never did. */
export function chosenLang(): Lang | null {
  try {
    const kept = localStorage.getItem(KEY);
    return isLang(kept) ? kept : null;
  } catch {
    return null; // Storage is off.
  }
}

/** The first of the browser's languages that the app speaks. English for everyone else. */
export function preferredLang(languages: readonly string[] = navigator.languages ?? [navigator.language]): Lang {
  for (const tag of languages) {
    const base = tag.toLowerCase().split("-")[0];
    if (isLang(base)) return base;
  }
  return "en";
}

let current: Lang = chosenLang() ?? preferredLang();
const listeners = new Set<() => void>();

function show(lang: Lang): void {
  document.documentElement.lang = lang;
  if (lang === current) return;
  current = lang;
  for (const listener of listeners) listener();
}

export const currentLang = () => current;

/** Changes the language at once. Nothing is loaded again, so what someone was typing stays. */
export function chooseLang(lang: Lang): void {
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    // Storage is off: it lasts until the page is closed.
  }
  show(lang);
}

/** Before the first paint, so the wrong language is never seen. */
export function startLang(): void {
  show(current);
  // Chosen in another tab.
  window.addEventListener("storage", (event) => {
    if (event.key === KEY || event.key === null) show(chosenLang() ?? preferredLang());
  });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useLang = () => useSyncExternalStore(subscribe, currentLang);
