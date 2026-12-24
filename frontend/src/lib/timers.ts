/** Times found in a recipe step, in Swedish or English. */
export interface FoundTime {
  /** Where it stands in the text. */
  start: number;
  end: number;
  seconds: number;
}

const TIME =
  /(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|till|to)\s*(\d+(?:[.,]\d+)?))?\s*(sekunder|sekund|sek|seconds?|secs?|minuter|minuters|minut|minutes?|mins?|timmar|timme|hours?|hrs?)(?![a-zåäö])/gi;

export function findTimes(text: string): FoundTime[] {
  return [...text.matchAll(TIME)].map((match) => {
    const amount = Number((match[2] ?? match[1]).replace(",", "."));
    const unit = match[3].toLowerCase();
    const each = /^s/.test(unit) ? 1 : /^m/.test(unit) ? 60 : 3600;
    return { start: match.index, end: match.index + match[0].length, seconds: Math.round(amount * each) };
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

export const inWords = (seconds: number) =>
  seconds < 60 ? `${seconds}\u00a0sec` : seconds < 3600 ? `${Math.round(seconds / 60)}\u00a0min` : `${Math.round((seconds / 3600) * 10) / 10}\u00a0h`;
