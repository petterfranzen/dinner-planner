import { expect, test } from "@playwright/test";
import { categorize, parseIngredientLine } from "../../backend/src/services/ingredientParser";
import type { Recipe, RecipeWithIngredients, ShoppingListItem } from "../src/types";
import { guessAisle, toRows } from "../src/lib/aisles";
import { formatAmount, isMarked, lineOf, parseLine, readLines, sameFood } from "../src/lib/ingredients";
import { keepUnits, splitLeftovers, stepsOf } from "../src/lib/text";
import { FORMAT, readRecipeFile } from "../src/lib/recipeFile";
import { findRecipes } from "../src/lib/search";
import { findTimes, inWords, roughMinutes } from "../src/lib/timers";
import { STARTERS } from "./starterFile";

test("a food made of others is in its own aisle, in recipes, on saved lists and written by hand", () => {
  const foods = { cheddarkorv: "Meat & Fish", "korv med cheddar": "Meat & Fish", falukorv: "Meat & Fish", korvbröd: "Bakery", ricottaravioli: "Pantry", "fryst mozzarella": "Frozen", "frysta ärtor": "Frozen", mozzarella: "Dairy" };
  for (const [name, aisle] of Object.entries(foods)) {
    expect(categorize(name), name).toBe(aisle);
    expect(guessAisle(name), name).toBe(aisle);
    // Whatever was stored when the recipe was saved.
    for (const category of ["Dairy", "Meat & Fish", "Other"]) expect(toRows([{ name, category, quantity: 1, unit: null } satisfies ShoppingListItem])[0].aisle, name).toBe(aisle);
  }
});

test("roots, herbs, stock and such have the right aisle, also in recipes saved without one", () => {
  const foods = { lasagneplattor: "Pantry", "lasagne sheets": "Pantry", gochujang: "Pantry", ale: "Pantry", öl: "Pantry", folköl: "Pantry", cauliflower: "Produce", palsternackor: "Produce", palsternacka: "Produce", parsnips: "Produce", rödbetor: "Produce", jordärtskockor: "Produce", "färsk salvia": "Produce", "fresh sage": "Produce", högrev: "Meat & Fish", "ground turmeric": "Pantry", gurkmeja: "Pantry", sausages: "Meat & Fish", "torkad salvia": "Pantry", "torkad basilika": "Pantry", "dried basil": "Pantry", svampbuljong: "Pantry", "chicken stock": "Pantry", "prawn crackers": "Pantry", disksvamp: "Other", champinjoner: "Produce", kantareller: "Produce", hamburgerbröd: "Bakery" };
  for (const [name, aisle] of Object.entries(foods)) {
    expect(categorize(name), name).toBe(aisle);
    expect(guessAisle(name), name).toBe(aisle);
    expect(toRows([{ name, category: "Other", quantity: 1, unit: null }])[0].aisle, name).toBe(aisle);
  }
});

test("lasagne sheets and beer are in the pantry, but not what is cooked with them", () => {
  const foods = {
    "ost till lasagne": "Dairy", "riven ost till lasagne": "Dairy", "färs till lasagne": "Meat & Fish", lasagnefärs: "Meat & Fish", "mince for lasagne": "Meat & Fish", "cheese for the lasagne": "Dairy",
    "beer can chicken": "Meat & Fish", "kyckling i öl": "Meat & Fish", "chicken in beer": "Meat & Fish", "ale-battered cod": "Meat & Fish", "beer-battered cod": "Meat & Fish", "kyckling med gochujang": "Meat & Fish", "gochujang chicken": "Meat & Fish",
    "färska lasagneplattor": "Pantry", "lasagneplattor, färska": "Pantry", lasagne: "Pantry", "dried lasagna noodles": "Pantry", "gochujang paste": "Pantry", "mörkt öl": "Pantry", "öl till grytan": "Pantry", "öl (ljust)": "Pantry", "brown ale": "Pantry", "beer for the batter": "Pantry", "ale or stout": "Pantry", "ginger beer": "Pantry",
    mjölk: "Dairy", vitlök: "Produce", ölkorv: "Meat & Fish",
  };
  for (const [name, aisle] of Object.entries(foods)) {
    for (const sorted of [categorize(name), guessAisle(name)]) expect(sorted, name).toBe(aisle);
    expect(toRows([{ name, category: aisle, quantity: 1, unit: null }])[0].aisle, name).toBe(aisle);
  }
});

test("ham, flour and burger things are where the server puts them", () => {
  const foods = { ham: "Meat & Fish", parmaham: "Meat & Fish", serranoham: "Meat & Fish", hamburgare: "Meat & Fish", hamburgerost: "Dairy", hamburgerbröd: "Bakery", grahamsmjöl: "Bakery", vetemjöl: "Bakery", champagne: "Other", mjölk: "Dairy" };
  for (const [name, aisle] of Object.entries(foods)) for (const sorted of [categorize(name), guessAisle(name)]) expect(sorted, name).toBe(aisle);
});

test("a word that is only part of another food doesn't decide its aisle", () => {
  const foods = {
    "mjölig potatis": "Produce", "mjöliga potatisar": "Produce", "fast eller mjölig potatis": "Produce",
    "mjölad fisk": "Meat & Fish", "mjölade kycklingfiléer": "Meat & Fish", "floured fish": "Meat & Fish",
    mjöl: "Bakery", vetemjöl: "Bakery", potatismjöl: "Bakery", "potato flour": "Bakery", majsmjöl: "Bakery", mjölmix: "Bakery", "plain flour": "Bakery", cornflour: "Bakery",
    cauliflower: "Produce", graham: "Other", fullkornsgraham: "Other", grahamsbröd: "Bakery", champinjoner: "Produce", "iberico ham": "Meat & Fish",
  };
  for (const [name, aisle] of Object.entries(foods)) for (const sorted of [categorize(name), guessAisle(name)]) expect(sorted, name).toBe(aisle);
  expect(guessAisle("floury potatoes")).not.toBe("Bakery");
  // A list made before the server learned it gets it right too.
  expect(toRows([{ name: "potatismjöl", category: "Produce", quantity: 2, unit: "msk" } as ShoppingListItem])[0].aisle).toBe("Bakery");
});

test("what is fresh stays with the fresh things", () => {
  for (const [name, aisle] of Object.entries({ "färsk eller torkad basilika": "Produce", basilika: "Produce", svamp: "Produce", prawns: "Meat & Fish", kyckling: "Meat & Fish" }))
    for (const sorted of [categorize(name), guessAisle(name)]) expect(sorted, name).toBe(aisle);
});

test("only what must be frozen is in the freezer", () => {
  const foods = { "frysta hallon": "Frozen", "hallon, färska eller frysta": "Produce", "färsk eller fryst lax": "Meat & Fish", "ej fryst lax": "Meat & Fish", "fresh or frozen blueberries": "Produce", nötfärs: "Meat & Fish", "färsk pasta": "Pantry", "Färska räkor": "Meat & Fish", "färska eller frysta räkor": "Meat & Fish", "Färsk/fryst spenat": "Produce", "frozen or fresh spinach": "Produce" };
  for (const [name, aisle] of Object.entries(foods)) {
    expect(categorize(name), name).toBe(aisle);
    expect(guessAisle(name), name).toBe(aisle);
    if (/fr[yo]/.test(name)) expect(toRows([{ name, category: "Frozen", quantity: 1, unit: null }])[0].aisle, name).toBe(aisle);
  }
});

test("an ingredient line is read as the server reads it", () => {
  const lines = ["2 dl mjölk", "1 1/2 tsp salt", "1½ msk olja", "2-3 morötter", "2,5 dl vetemjöl", "3 klyftor vitlök", "salt", "1 burk krossade tomater", "400 g laxfilé, i bitar", "½ knippe dill", "1⅜ tsk salt", "⅞ dl grädde"];
  const starters = STARTERS.flatMap((s) => [...s.sv.ingredients, ...s.en.ingredients]).filter((line) => !/kruka|påse|\btins?\b/.test(line)); // only the browser knows these packages
  for (const line of [...lines, ...starters]) {
    const { quantity, unit, name } = parseIngredientLine(line);
    expect(parseLine(line), line).toMatchObject({ quantity, unit, name });
  }
});

test("a number stays with its unit, and nothing else changes", () => {
  expect(keepUnits("Koka 1½ dl ris i 18 minuter på 200 °C, 2 till 3 timmar")).toBe("Koka 1½\u00a0dl ris i 18\u00a0minuter på 200\u00a0°C, 2 till 3\u00a0timmar");
  for (const same of ["4 små lökar", "2 lökar", "3 minimajs", "2 hela ägg", "Steg 2 och 3"]) expect(keepUnits(same)).toBe(same);
  expect(findTimes(keepUnits("i 18 minuter"))).toEqual(findTimes("i 18 minuter"));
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

/** What a shown amount says, back in the unit it was given in. */
function readBack(shown: string, unit: string | null): number {
  const [amount, shownUnit = ""] = shown.split("\u00a0");
  const value = parseLine(`${amount} x`).quantity ?? NaN;
  const to: Record<string, number> = { "g>kg": 1000, "ml>l": 1000, "kg>g": 0.001, "l>ml": 0.001 };
  return value * (to[`${unit}>${shownUnit}`] ?? 1);
}

test("the amount shown is the nearest one, whatever the servings", () => {
  const quantities = [0.05, 0.1, 0.125, 0.15, 0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1, 1.1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 7, 8, 12, 15, 45, 75, 100, 125, 150, 400, 600, 850, 1000, 1250];
  const units = ["g", "kg", "ml", "cl", "l", "dl", "msk", "tsk", "krm", "st", "klyfta", "burk", "cup", "tbsp", "tsp", "oz", "lb", null];
  const wrong: string[] = [];
  let compared = 0;
  for (const unit of units)
    for (const quantity of quantities)
      for (let from = 1; from <= 12; from++)
        for (let to = 1; to <= 12; to++) {
          const real = (quantity * to) / from;
          const shown = formatAmount(real, unit);
          const weighed = ["g", "kg", "ml", "cl", "l"].includes(unit ?? "");
          // What is weighed or read off a jug: within 5 %. Spoons and pieces: within 5 % too, or as near as eighths come.
          const read = weighed || ["dl", "oz", "lb"].includes(unit ?? "");
          const allowed = Math.max(real * 0.05, read ? 0.005 : 0.0625);
          const off = shown === "a little" ? real : Math.abs(readBack(shown, unit) - real);
          compared++;
          if (!(off <= allowed + 1e-9)) wrong.push(`${real} ${unit} is shown as ${shown}`);
        }
  expect(wrong.slice(0, 20)).toEqual([]);
  expect(compared).toBeGreaterThan(80_000);
});

test("small and in-between amounts keep their size", () => {
  const cases: [number, string | null, string][] = [
    [0.1, "tsk", "⅛ tsk"], [0.03, "tsk", "a little"], [0.9, "dl", "0.9 dl"], [1.1, "dl", "1.1 dl"], [0.875, "dl", "⅞ dl"], [1.125, "tsk", "1⅛ tsk"], [0.95, "tsk", "1 tsk"], [2.1, "dl", "2 dl"], [1.9, "dl", "1.9 dl"], [1.9, "msk", "1⅞ msk"],
    [1.1, "lb", "1.1 lb"], [1.1, "klyfta", "1⅛ klyftor"], [999, "g", "1 kg"], [999.6, "ml", "1 l"], [994, "g", "995 g"], [2.95, null, "3"], [0.25, "l", "0.25 l"], [0.15, "kg", "0.15 kg"], [0.05, "l", "0.05 l"],
    [0.033, "l", "33 ml"], [1250, "g", "1.25 kg"], [0.25, "g", "0.25 g"], [333.3, "g", "335 g"],
  ];
  for (const [quantity, unit, shown] of cases) expect(formatAmount(quantity, unit).replace("\u00a0", " "), `${quantity} ${unit}`).toBe(shown);
});

test("a recipe's own units stay units", () => {
  const stored = [
    { quantity: 1, unit: "stor burk", name: "tomater" },
    { quantity: null, unit: "nypa", name: "salt" },
    { quantity: 1 / 3, unit: "dl", name: "mjölk" },
    { quantity: 2, unit: null, name: "stora lökar" },
  ];
  const read = (lines: string[]) => readLines(lines, stored.map((i) => ({ ...i, raw_text: "" }))).map(({ quantity, unit, name }) => ({ quantity, unit, name }));
  expect(read(stored.map(lineOf))).toEqual(stored);
  expect(read(["2 stor burk tomater", "nypa flingsalt", "4 dl mjölk", "3 stora lökar"])).toEqual([
    { quantity: 2, unit: "stor burk", name: "tomater" },
    { quantity: null, unit: "nypa", name: "flingsalt" },
    { quantity: 4, unit: "dl", name: "mjölk" },
    { quantity: 3, unit: null, name: "stora lökar" },
  ]);
});

test("a line nobody changed keeps the words it was written in", () => {
  const stored = [
    { raw_text: "1/3 dl mjölk", quantity: 1 / 3, unit: "dl", name: "mjölk" },
    { raw_text: "ca 998 g potatis", quantity: 998, unit: "g", name: "potatis" },
    { raw_text: "2 msk smör", quantity: 2, unit: "msk", name: "smör" },
    { raw_text: "2 matskedar smör", quantity: 2, unit: "msk", name: "smör" },
  ];
  const texts = (lines: string[]) => readLines(lines, stored).map((i) => i.rawText);
  expect(texts(stored.map(lineOf))).toEqual(stored.map((i) => i.raw_text));
  expect(texts(["900 g potatis", "0.333 dl mjölk", "2 msk smör"])).toEqual(["900 g potatis", "1/3 dl mjölk", "2 msk smör"]);
  // One from before the server's limit of 500 would be refused, though nobody touched it.
  const long = { raw_text: `2 dl ris ${"x".repeat(492)}`, quantity: 2, unit: "dl", name: "ris" };
  expect(readLines(["2 dl ris"], [long])).toEqual([{ rawText: "2 dl ris", quantity: 2, unit: "dl", name: "ris" }]);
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
  const seconds = (text: string) => findTimes(text).map((t) => t.seconds);
  for (const text of ["1 h 30 min", "1 tim 30 min", "1 hour 30 minutes", "1h30min", "1 timme och 30 minuter", "1 hour and 30 minutes", "1 tim. 30 min.", "1,5 timmar", "1½ timme", "1 1/2 hours", "1–1½ h", "1\u00a0h 30\u00a0min", "1h30", "1 h 20–30 min", "1 h 20 till 30 minuter"])
    expect(seconds(`Baka ${text} i ugnen`), text).toEqual([5400]);
  expect(seconds("Koka i 2 min 30 sek, vila 1/2 timme.")).toEqual([150, 1800]);
  expect(seconds("Baka 1 h 30–40 min.")).toEqual([6000]);
  for (const text of ["Baka 1 h 30.", "Baka 1 h 30", "Baka 1 h 30, vänd sedan."]) expect(seconds(text), text).toEqual([5400]);
  expect(seconds("Baka 1 h 30 g smör")).toEqual([3600]);
  // Two times, not one; and what only looks like a time.
  expect(seconds("Stek 5 minuter, sedan 1 h. Efter 30 min är det klart.")).toEqual([300, 3600, 1800]);
  expect(seconds("Tillsätt 2 hg smör, 1 hackad lök, 3 timjankvistar och 5 mintblad")).toEqual([]);
  // A long run of digits is no time, and doesn't stop the page.
  expect(seconds("Koka 123456 minuter")).toEqual([]);
  for (const long of ["1", "1 ", "1 h ", "1/2 ", "1,", "1-", "1h", " "]) {
    const start = performance.now();
    findTimes(long.repeat(50_000 / long.length));
    expect(performance.now() - start, `many "${long}"`).toBeLessThan(1000);
  }
  const [time] = findTimes("Baka 1 h 30 min.");
  expect("Baka 1 h 30 min.".slice(time.start, time.end)).toBe("1 h 30 min");
  expect([45, 150, 1080, 3600, 4500, 5400].map(inWords)).toEqual(["45\u00a0sec", "2\u00a0min 30\u00a0sec", "18\u00a0min", "1\u00a0h", "1\u00a0h 15\u00a0min", "1\u00a0h 30\u00a0min"]);
  expect(roughMinutes("Baka 1 h 30 min.")).toBe(95);
  expect(roughMinutes("Rör om.")).toBeNull();
  expect(splitLeftovers("Koka.\nKommentarer (3)\nGott!")).toEqual({ method: "Koka.", leftOut: "Kommentarer (3)\nGott!" });
});

test("a recipe file may say which part of a photo to show, and a crop that can't be right is left out", async () => {
  const read = async (crop?: unknown) => {
    const recipe = { title: "Exempelsoppa", ingredients: ["2 morötter"], instructions: ["Koka."], photo: { type: "image/png", data: "iVBORw0KGgo=", crop } };
    return (await readRecipeFile(new Blob([JSON.stringify({ format: FORMAT, version: 1, recipes: [recipe] })])))[0];
  };
  const crop = { x: 0.5, y: 0.45, radius: 0.4 };
  const [cropped, without] = [await read(crop), await read()];
  expect(cropped.crop).toEqual(crop);
  expect(without.crop).toBeNull();
  // The same recipe either way, so a file with better crops makes no copies.
  expect(cropped.key).toBe(without.key);
  for (const wrong of [{ ...crop, x: 1.2 }, { ...crop, y: -0.1 }, { ...crop, radius: 0 }, { ...crop, radius: 0.6 }, { ...crop, x: "0.5" }, { x: 0.5 }, "middle", null]) {
    const recipe = await read(wrong);
    expect(recipe.crop, JSON.stringify(wrong)).toBeNull();
    expect(recipe.photo).not.toBeNull();
  }
});

test("the same food is known in both languages, and what may differ is kept apart", () => {
  for (const [a, b] of [["mjölk", "milk"], ["lök", "yellow onion"], ["vitlöksklyftor", "garlic cloves"], ["morötter", "carrots"], ["laxfilé", "salmon fillets"]]) {
    expect(sameFood(a, b), `${a} / ${b}`).toBe(true);
    expect(isMarked(a, b), `${a} at home, ${b} listed`).toBe(true);
  }
  for (const [a, b] of [["paprika", "bell pepper"], ["paprika", "paprika powder"], ["peppar", "pepper"], ["grädde", "cream"], ["mjölk", "coconut milk"], ["nötfärs", "beef"]]) expect(isMarked(a, b), `${a} / ${b}`).toBe(false);
  for (const [a, b] of [["milk", "mjölk"], ["salmon", "laxfilé"], ["onion", "gul lök"]]) expect(sameFood(a, b), `${a} / ${b}`).toBe(true);
  const item = (name: string, quantity: number, unit: string | null) => ({ name, quantity, unit, category: "Other" }) satisfies ShoppingListItem;
  expect(toRows([item("mjölk", 2, "dl"), item("milk", 3, "dl")]).length).toBe(1);
  expect(toRows([item("paprika", 2, null), item("bell pepper", 1, null)]).length).toBe(2);
});

test("starters are sorted into the same aisles in both languages", () => {
  for (const { id, sv, en } of STARTERS)
    sv.ingredients.forEach((line, i) => {
      const [a, b] = [line, en.ingredients[i]].map((text) => guessAisle(parseLine(text).name));
      expect(b, `${id}: ${line} / ${en.ingredients[i]}`).toBe(a);
    });
});

test("search takes the way people write: filler words, no accents, a slip of the finger", () => {
  const dishes: [string, string[]][] = [
    ["Spaghetti carbonara", ["spaghetti", "bacon", "ägg"]],
    ["Köttfärssås", ["nötfärs", "gul lök", "krossade tomater"]],
    ["Citronkyckling i ugn", ["kycklinglårfilé", "citron"]],
    ["Curry", ["chickpeas", "coconut milk", "olivolja"]],
    ["Pannkakor med sylt", ["mjölk", "ägg", "lingonsylt"]],
    ["Ale pie", ["öl", "beef"]],
    ["Mjölkgröt", ["risgryn"]],
  ];
  const recipes = dishes.map(([title], i) => ({ id: i + 1, title, servings: 4 }) as Recipe);
  const details = Object.fromEntries(dishes.map(([title, names], i) => [i + 1, { id: i + 1, title, servings: 4, ingredients: names.map((name) => ({ name })) } as RecipeWithIngredients]));
  const found = (query: string) => findRecipes(query, recipes, details).map(({ recipe }) => recipe.title);
  const wanted: Record<string, string[]> = {
    "något med kyckling": ["Citronkyckling i ugn"], "something with chicken": ["Citronkyckling i ugn"], kyckling: ["Citronkyckling i ugn"], chicken: ["Citronkyckling i ugn"],
    kottfarssas: ["Köttfärssås"], carbonra: ["Spaghetti carbonara"], carbonnara: ["Spaghetti carbonara"], crabonara: ["Spaghetti carbonara"], kykcling: ["Citronkyckling i ugn"],
    "ugn kyckling": ["Citronkyckling i ugn"], "pannkakor med sylt": ["Pannkakor med sylt"], lok: ["Köttfärssås"], öl: ["Ale pie"], chickpeas: ["Curry"],
    xyzzy: [], med: ["Pannkakor med sylt"],
  };
  for (const [query, titles] of Object.entries(wanted)) expect(found(query), query).toEqual(titles);
  expect(found("ägg, bacon")).toEqual(["Spaghetti carbonara", "Pannkakor med sylt"]);
});
