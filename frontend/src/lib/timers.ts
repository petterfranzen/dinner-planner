import { texts } from "../i18n";

/** Times found in a recipe step, in Swedish or English. */
export interface FoundTime {
  /** Where it stands in the text. */
  start: number;
  end: number;
  seconds: number;
}

// Few digits, so that a long run of them takes no time; findTimes drops a match that starts inside one.
const NUMBER = "(?:\\d{1,4}\\s+[1-3]\\/[2348]\\b|\\b[1-3]\\/[2348]\\b|(?:\\d{1,4}\\s?)?[½¼¾⅓⅔]|\\d{1,4}(?:[.,]\\d{1,4})?)";
const SECONDS = "sekunder|sekund|sek|seconds?|secs?";
const MINUTES = "minuters?|minut|minutes?|mins?";
const HOURS = "timmars?|timme|tim|hours?|hrs?|h";
const END = "(?![a-zåäö])";
const AND = "\\.?\\s*(?:(?:och|and|&)\\s*)?";
/** The start of "20–25": the longer time counts. */
const RANGE = `(?:${NUMBER}\\s*(?:-|–|till|to)\\s*)?`;

/** "1 h 30 min", "1 h 30–40 min", "1h30" and "2 min 30 sek" are one time each. */
const TIME = new RegExp(
  [
    `(?<h>${NUMBER})\\s*(?:${HOURS})${AND}${RANGE}(?<hm>${NUMBER})\\s*(?:${MINUTES})${END}`,
    `(?<m>${NUMBER})\\s*(?:${MINUTES})${AND}${RANGE}(?<ms>${NUMBER})\\s*(?:${SECONDS})${END}`,
    // Minutes without a word: written together, or last in the sentence. Not "1 h 30 g smör".
    `(?<c>\\d{1,2})\\s?h(?<cm>[0-5]\\d(?!\\d)${END}|\\s[0-5]\\d(?=[.,;:)!]\\s|[.)!]?\\s*$))`,
    `${RANGE}(?<n>${NUMBER})\\s*(?<unit>${SECONDS}|${MINUTES}|${HOURS})${END}`,
  ].join("|"),
  "gi",
);

const PART: Record<string, number> = { "½": 1 / 2, "¼": 1 / 4, "¾": 3 / 4, "⅓": 1 / 3, "⅔": 2 / 3 };
/** "1,5", "1/2", "1 1/2", "1½". */
function valueOf(number: string): number {
  const part = number.match(/([1-3])\/([2348])$|[½¼¾⅓⅔]$/);
  if (!part) return Number(number.replace(",", "."));
  return Number(number.slice(0, part.index)) + (part[1] ? Number(part[1]) / Number(part[2]) : PART[part[0]]);
}

export function findTimes(text: string): FoundTime[] {
  return [...text.matchAll(TIME)]
    .filter((match) => !/\d/.test(text.charAt(match.index - 1)))
    .map((match) => {
      const { h, hm, m, ms, c, cm, n, unit } = match.groups!;
      const each = !unit ? 0 : /^s/i.test(unit) ? 1 : /^m/i.test(unit) ? 60 : 3600;
      const total = h ? valueOf(h) * 3600 + valueOf(hm) * 60 : m ? valueOf(m) * 60 + valueOf(ms) : c ? Number(c) * 3600 + Number(cm) * 60 : valueOf(n) * each;
      return { start: match.index, end: match.index + match[0].length, seconds: Math.round(total) };
    });
}

/** About how long a recipe takes: the times it mentions, plus a little for the rest. Null when it mentions none. */
export function roughMinutes(steps: string): number | null {
  const seconds = findTimes(steps).reduce((sum, time) => sum + time.seconds, 0);
  if (seconds < 180) return null;
  return Math.ceil((seconds / 60 + 5) / 5) * 5;
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const two = (n: number) => String(n).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

export function inWords(seconds: number): string {
  const { second, minute, hour } = texts().timers;
  if (seconds < 60) return `${seconds}\u00a0${second}`;
  if (seconds < 600 && seconds % 60) return `${Math.floor(seconds / 60)}\u00a0${minute} ${seconds % 60}\u00a0${second}`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}\u00a0${minute}`;
  return `${Math.floor(minutes / 60)}\u00a0${hour}${minutes % 60 ? ` ${minutes % 60}\u00a0${minute}` : ""}`;
}
