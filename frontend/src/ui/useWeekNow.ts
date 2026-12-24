import { useState, useSyncExternalStore } from "react";
import { currentWeekStart, mondayOf } from "../dateUtils";

const EVENTS = ["visibilitychange", "focus", "pageshow"];
function subscribe(look: () => void) {
  EVENTS.forEach((name) => window.addEventListener(name, look, true));
  // For a tablet that is never put away.
  const tick = setInterval(look, 60_000);
  return () => {
    EVENTS.forEach((name) => window.removeEventListener(name, look, true));
    clearInterval(tick);
  };
}
const today = () => new Date().toDateString();

/** The Monday of the week we are in. A phone keeps a page for days, so it is looked up again when the date has changed. */
export function useThisWeek(): string {
  return mondayOf(new Date(useSyncExternalStore(subscribe, today)));
}

/** The week on show. Someone who was looking at this week still is when a new one begins. */
export function useWeekOnShow(first: () => string = currentWeekStart) {
  const thisWeek = useThisWeek();
  const [week, setWeek] = useState(first);
  const [was, setWas] = useState(thisWeek);
  if (was !== thisWeek) {
    setWas(thisWeek);
    if (week === was) setWeek(thisWeek);
  }
  return { thisWeek, week, setWeek };
}
