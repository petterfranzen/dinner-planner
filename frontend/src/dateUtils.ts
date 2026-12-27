import { currentLang } from "./i18n/lang";

/** Swedish months and weekdays start with a small letter; use `cap` where a text begins with one. */
const locale = () => (currentLang() === "sv" ? "sv-SE" : "en-GB");
/** Swedish shortens "dec." and "mån" with or without a dot. Here never with one. */
const format = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(locale(), { ...options, timeZone: "UTC" }).replace(/\.$/, "");

export function mondayOf(date: Date): string {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay();
  const diff = day === 0 ? 6 : day - 1;
  d.setUTCDate(d.getUTCDate() - diff);
  return d.toISOString().slice(0, 10);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}


export function currentWeekStart(): string {
  return mondayOf(new Date());
}

/** A compact range for the two ends of one week, e.g. "21 – 27 Dec". The year
 *  is left out and the month is shown once when both ends share it, so the
 *  label stays on one line on a phone. */
export function formatWeekRange(startIso: string, endIso: string): string {
  const parts = (iso: string) => ({ day: Number(iso.slice(8, 10)), month: format(iso, { month: "short" }) });
  const start = parts(startIso);
  const end = parts(endIso);
  return start.month === end.month
    ? `${start.day} – ${end.day} ${end.month}`
    : `${start.day} ${start.month} – ${end.day} ${end.month}`;
}

/** 0 = Monday. */
export function todayIndex(now = new Date()): number {
  return (now.getDay() + 6) % 7;
}


export const dayName = (iso: string) => format(iso, { weekday: "long" });
export const dayShort = (iso: string) => format(iso, { weekday: "short" });
export const dayNumber = (iso: string) => format(iso, { day: "numeric" });
export const dayAndMonth = (iso: string) => format(iso, { day: "numeric", month: "long" });
