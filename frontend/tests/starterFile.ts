import { readFileSync } from "node:fs";
import type { StarterFile } from "../src/starters";

export const STARTERS = JSON.parse(readFileSync(new URL("../src/starters/recipes.json", import.meta.url), "utf8")) as StarterFile[];
