import { readFileSync } from "node:fs";
import type { Starter } from "../src/starters";

export const STARTERS = JSON.parse(readFileSync(new URL("../src/starters/recipes.json", import.meta.url), "utf8")) as Starter[];

/** Who took each one's photo. */
export const CREDITS = JSON.parse(readFileSync(new URL("../src/starters/photos.json", import.meta.url), "utf8")) as Record<string, { by: string; licence: string; page: string }>;
