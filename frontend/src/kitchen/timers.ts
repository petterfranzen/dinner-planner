import { useEffect, useState } from "react";
import { read, useStored, write } from "../lib/store";

export interface Timer {
  /** Recipe, step and place in the text, so that one time can't be started twice. */
  id: string;
  recipe: number;
  title: string;
  servings: number;
  step: number;
  endsAt: number;
  rang: boolean;
}

/** Timers belong to the kitchen, not to the page they were started on: leaving it, or the phone reloading it, stops no pot from boiling. */
const KEY = "timers";
const NONE: Timer[] = [];
/** One that ran out this long ago was for a dinner that has been eaten. */
const FORGOTTEN = 3 * 60 * 60 * 1000;

/** Timers this page started, and those it has dealt with: another tab open on the same kitchen must not keep this one silent. */
const mine = new Set<string>();
const heard = new Set<string>();
const nameOf = (t: Pick<Timer, "id" | "endsAt">) => `${t.id}@${t.endsAt}`;

const change = (to: (all: Timer[]) => Timer[]) => write(KEY, to(read(KEY, NONE)));

// A browser only allows sound from a page after a tap, so it is made ready in one.
let audio: AudioContext | null = null;
function ready(): void {
  audio ??= new AudioContext();
  if (audio.state === "suspended") void audio.resume();
}

export function startTimer(timer: Omit<Timer, "rang">): void {
  ready();
  mine.add(nameOf(timer));
  change((all) => [...all.filter((t) => t.id !== timer.id), { ...timer, rang: false }]);
}

export function stopTimer(id: string): void {
  change((all) => all.filter((t) => t.id !== id));
  if (read(KEY, NONE).length > 0) return;
  void audio?.close();
  audio = null;
}

/** The timers, and the time now for as long as one is running. */
export function useTimers(): { timers: Timer[]; now: number } {
  const [timers] = useStored(KEY, NONE);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (timers.length === 0) return;
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(tick);
  }, [timers]);
  return { timers, now };
}

/** Rings when a time is up, whatever page is open. Used in one place. */
export function useRinging(timers: Timer[], now: number): void {
  const any = timers.length > 0;
  useEffect(() => {
    if (!any) return;
    // After a reload the first tap anywhere brings the sound back.
    document.addEventListener("pointerdown", ready);
    return () => document.removeEventListener("pointerdown", ready);
  }, [any]);

  useEffect(() => {
    if (timers.some((t) => t.endsAt < now - FORGOTTEN)) return change((all) => all.filter((t) => t.endsAt >= now - FORGOTTEN));
    const due = timers.filter((t) => t.endsAt <= now && !heard.has(nameOf(t)));
    if (due.length === 0) return;
    due.forEach((t) => heard.add(nameOf(t)));
    change((all) => all.map((t) => (t.endsAt <= now ? { ...t, rang: true } : t)));
    if (!due.some((t) => !t.rang || mine.has(nameOf(t)))) return;
    navigator.vibrate?.([300, 150, 300, 150, 300]);
    if (audio) ring(audio);
  }, [timers, now]);
}

function ring(sound: AudioContext): void {
  for (let i = 0; i < 6; i++) {
    const tone = sound.createOscillator();
    const volume = sound.createGain();
    const at = sound.currentTime + i * 0.45;
    tone.frequency.value = i % 2 ? 660 : 880;
    volume.gain.setValueAtTime(0.25, at);
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.4);
    tone.connect(volume).connect(sound.destination);
    tone.start(at);
    tone.stop(at + 0.4);
  }
}
