import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api/client";
import { changeHousehold } from "../lib/session";
import { forgetCopies } from "../lib/store";
import { useReturn } from "../lib/useReturn";
import { sendLast, somethingWaits } from "./ticks";
import type { Household } from "../types";

const PROVIDERS: Record<string, string> = { google: "Google", github: "GitHub" };
/** Anyone can call themselves anything there, so the name of the service is always said too. */
export const providerName = (id: string) => PROVIDERS[id] ?? id;

/** "Alex", "Alex and Kim", "Alex, Kim and Mika". */
export const listNames = (names: string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

export const othersIn = (household: Household) => household.members.filter((m) => !m.you).map((m) => m.name);

/** null = not known (yet), or there is no login and so nobody to share with. */
export function useHousehold(on: boolean) {
  const [household, setHousehold] = useState<Household | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    if (!on) return;
    api.household().then(
      (found) => {
        setHousehold(found);
        setFailed(false);
      },
      (error) => setFailed(!(error instanceof ApiError && error.status === 404)),
    );
  }, [on]);
  useEffect(load, [load]);
  useReturn(load);
  return { household, failed, load };
}

/** The recipes, weeks and list kept here are those of the household the person was in. `lost` says it when some taps never got to its list. */
function moved<T>(answer: T): T & { lost: string } {
  const lost = somethingWaits() ? " Changes that were waiting for the old shopping list were not saved." : "";
  changeHousehold();
  forgetCopies();
  return { ...answer, lost };
}

// What was ticked on the way here belongs to the list of the household one is still in.
export const join = (token: string, bringRecipes: boolean) => sendLast().then(() => api.join(token, bringRecipes)).then(moved);
export const leave = (leaveBehind: boolean) => sendLast().then(() => api.leave(leaveBehind)).then(moved);

/** How many recipes there is no room for, when that is why the answer was no. */
export const doesNotFit = (error: unknown): number =>
  error instanceof ApiError && typeof error.body.doesNotFit === "number" ? error.body.doesNotFit : 0;
