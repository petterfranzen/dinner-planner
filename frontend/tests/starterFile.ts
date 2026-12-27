import { readFileSync } from "node:fs";
import type { Starter } from "../src/starters";

export const STARTERS = JSON.parse(readFileSync(new URL("../src/starters/recipes.json", import.meta.url), "utf8")) as Starter[];
