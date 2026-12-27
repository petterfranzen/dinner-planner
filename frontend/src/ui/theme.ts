import { safely } from "../lib/storage";

export type Theme = "auto" | "light" | "dark";
const KEY = "dinner:theme";

export function currentTheme(): Theme {
  const kept = safely(() => localStorage.getItem(KEY), null);
  return kept === "light" || kept === "dark" ? kept : "auto";
}

export function applyTheme(theme: Theme): void {
  safely(() => {
    if (theme === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  }, undefined);
  const dark = theme === "dark" || (theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

export function startTheme(): void {
  applyTheme(currentTheme());
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyTheme(currentTheme()));
}
