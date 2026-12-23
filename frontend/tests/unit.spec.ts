import { expect, test } from "@playwright/test";
import { parseIngredientLine } from "../../backend/src/services/ingredientParser";
import { toRows } from "../src/lib/aisles";
import { formatAmount, isMarked, parseLine, sameFood } from "../src/lib/ingredients";
import { splitLeftovers, stepsOf } from "../src/lib/text";
import { findTimes, roughMinutes } from "../src/lib/timers";
import { plateFor } from "../src/plate/render";
import { STARTERS } from "../src/starters";

test("an ingredient line is read as the server reads it", () => {
  const lines = ["2 dl mjölk", "1 1/2 tsp salt", "1½ msk olja", "2-3 morötter", "2,5 dl vetemjöl", "3 klyftor vitlök", "salt", "1 burk krossade tomater", "400 g laxfilé, i bitar", "½ knippe dill"];
  const starters = STARTERS.flatMap((s) => s.ingredients).filter((line) => !/kruka|påse/.test(line)); // only the browser knows these packages
  for (const line of [...lines, ...starters]) {
    const { quantity, unit, name } = parseIngredientLine(line);
    expect(parseLine(line), line).toMatchObject({ quantity, unit, name });
  }
});

test("amounts read as a cook writes them", () => {
  expect([formatAmount(1.5, "dl"), formatAmount(1200, "g"), formatAmount(1 / 3, null), formatAmount(2, "klyfta"), formatAmount(1, "klyfta"), formatAmount(null, null)]).toEqual([
    "1½\u00a0dl",
    "1.2\u00a0kg",
    "⅓",
    "2\u00a0klyftor",
    "1\u00a0klyfta",
    "",
  ]);
});

test("what is at home covers the same food and no other", () => {
  expect(isMarked("lök", "gul lök")).toBe(true);
  expect(isMarked("ris", "riskakor")).toBe(false);
  expect(sameFood("lax", "laxfilé")).toBe(true);
});

test("the list adds up a food and leaves out water", () => {
  const item = (name: string, quantity: number, unit: string) => ({ name, quantity, unit, category: "Other" });
  const rows = toRows([item("Vatten", 1, "l"), item("grädde", 2, "dl"), item("Grädde", 1, "msk")]);
  expect(rows.map((r) => r.amount.replace(/\u00a0/g, " "))).toEqual(["2 dl + 1 msk"]);
});

test("steps and times are found in Swedish and English", () => {
  expect(stepsOf("1. Koka.\n\n2) Servera.")).toEqual(["Koka.", "Servera."]);
  expect(findTimes("Baka 20-25 minuter, vila i 1 timme.").map((t) => t.seconds)).toEqual([1500, 3600]);
  expect(findTimes("Simmer for 10 minutes").map((t) => t.seconds)).toEqual([600]);
  expect(roughMinutes("Rör om.")).toBeNull();
  expect(splitLeftovers("Koka.\nKommentarer (3)\nGott!")).toEqual({ method: "Koka.", leftOut: "Kommentarer (3)\nGott!" });
});

test("a dish always gets the same plate, and names can't break out of the drawing", () => {
  const dish = { title: "Soppa", foods: ["morot", "potatis"] };
  expect(plateFor(dish)).toEqual(plateFor({ ...dish }));
  const hostile = plateFor({ title: "<script>alert(1)</script>", foods: ["\"><img src=x onerror=alert(1)>"] });
  expect(decodeURIComponent(hostile.src)).not.toMatch(/<script|onerror/);
});
