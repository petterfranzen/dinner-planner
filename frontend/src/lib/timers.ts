/** Times found in a recipe step, in Swedish or English. */
export interface FoundTime {
  /** Where it stands in the text. */
  start: number;
  end: number;
  seconds: number;
}

const NUMBER = "(?:\\d+\\s+[1-3]\\/[2348]\\b|\\b[1-3]\\/[2348]\\b|(?:\\d+\\s?)?[½¼¾⅓⅔]|\\d+(?:[.,]\\d+)?)";
const SECONDS = "sekunder|sekund|sek|seconds?|secs?";
const MINUTES = "minuters?|minut|minutes?|mins?";
const HOURS = "timmars?|timme|tim|hours?|hrs?|h";
const END = "(?![a-zåäö])";
const AND = "\\.?\\s*(?:(?:och|and|&)\\s*)?";

/** "1 h 30 min" and "2 min 30 sek" are one time each, "20–25 minuter" is the longer one. */
const TIME = new RegExp(
  `(${NUMBER})\\s*(?:(${HOURS})${AND}(${NUMBER})\\s*(?:${MINUTES})${END}|(${MINUTES})${AND}(${NUMBER})\\s*(?:${SECONDS})${END}|(?:(?:-|–|till|to)\\s*(${NUMBER})\\s*)?(${SECONDS}|${MINUTES}|${HOURS})${END})`,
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
  return [...text.matchAll(TIME)].map((match) => {
    const [all, first, , minutes, , seconds, last, unit] = match;
    const each = !unit ? 0 : /^s/i.test(unit) ? 1 : /^m/i.test(unit) ? 60 : 3600;
    const total = minutes ? valueOf(first) * 3600 + valueOf(minutes) * 60 : seconds ? valueOf(first) * 60 + valueOf(seconds) : valueOf(last ?? first) * each;
    return { start: match.index, end: match.index + all.length, seconds: Math.round(total) };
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
  if (seconds < 60) return `${seconds}\u00a0sec`;
  if (seconds < 600 && seconds % 60) return `${Math.floor(seconds / 60)}\u00a0min ${seconds % 60}\u00a0sec`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}\u00a0min`;
  return `${Math.floor(minutes / 60)}\u00a0h${minutes % 60 ? ` ${minutes % 60}\u00a0min` : ""}`;
}
