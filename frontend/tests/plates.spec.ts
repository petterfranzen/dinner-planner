import { expect, test } from "@playwright/test";
import { readServing } from "../src/plate/read";
import { looseFrom, plateFor } from "../src/plate/render";

test("a dish always gets the same plate, and names can't break out of the drawing", () => {
  const dish = { title: "Soppa", foods: ["morot", "potatis"] };
  const once = plateFor(dish);
  for (let i = 0; i < 401; i++) plateFor({ title: `Dish ${i}`, foods: [] }); // more than are kept
  expect(plateFor(dish)).toEqual(once);
  const hostile = plateFor({ title: "<script>alert(1)</script>", foods: ['"><img src=x onerror=alert(1)>'] });
  expect(decodeURIComponent(hostile.src)).not.toMatch(/<script|onerror/);
});

test("a dish nothing is known about gets its initial", () => {
  expect(plateFor({ title: "Överraskning", foods: ["något"] }).initial).toBe("Ö");
});

test("raw ingredients are found in Swedish and English names", () => {
  expect(looseFrom(["gul lök", "chopped tomatoes", "salt"])).toEqual(["onion", "tomato"]);
});

test("a tartare is no pie, and cottage pie has mash on top", () => {
  for (const title of ["Steak tartare", "Laxtartar", "Starter salad"]) expect(readServing(title, ["beef", "egg yolk"]).base, title).not.toBe("pie");
  for (const title of ["Citrontarte", "Lemon tart", "Tomato tarts", "Västerbottenpaj", "Apple pie"]) expect(readServing(title, ["citron", "tomat"]).base, title).toBe("pie");
  for (const title of ["Cottage pie", "Shepherd's pie", "Shepherd’s pie"]) expect(readServing(title, ["beef mince", "potatoes", "peas"]), title).toMatchObject({ vessel: "dish", base: "mash", food: ["pea"] });
});

test("without its main thing a dish gets its initial, not a nearly empty plate", () => {
  const missing: [string, string[]][] = [
    ["Steak tartare", ["beef", "egg yolk"]],
    ["Kåldolmar", ["vitkål", "ris", "lingon"]],
    ["Blodpudding med lingon", ["blodpudding", "bacon", "lingon"]],
    ["Omelett med skinka", ["ägg", "skinka", "ost"]],
    ["Mac and cheese", ["macaroni", "cheddar"]],
    ["Hot dogs", ["sausages", "buns"]],
    ["Toad in the hole", ["sausages", "flour"]],
    ["Red currant jam", ["red currants", "sugar"]],
    ["Hallonsylt", ["hallon", "blåbär"]],
    ["Schnitzel", ["kalvschnitzel", "ärtor"]],
  ];
  for (const [title, foods] of missing) expect(plateFor({ title, foods }).initial, title).toBe(title[0]);
  const drawn: [string, string[], string][] = [
    ["Stekt strömming med mos", ["strömming", "potatis"], "whitefish"],
    ["Wallenbergare", ["kalvfärs", "ärtor", "potatismos"], "meatball"],
    ["Falafel", ["kikärtor", "persilja"], "meatball"],
    ["Pad thai", ["rice noodles", "prawns", "lime"], "shrimp"],
    ["Pannkakor med sylt", ["mjölk", "sylt"], "berry"],
    ["Korv med mos", ["falukorv", "potatis"], "sausage"],
  ];
  for (const [title, foods, main] of drawn) {
    expect(plateFor({ title, foods }).initial, title).toBe(null);
    expect(readServing(title, foods).food, title).toContain(main);
  }
  expect(readServing("Pad thai", ["rice noodles"]).base).toBe("pasta");
});
