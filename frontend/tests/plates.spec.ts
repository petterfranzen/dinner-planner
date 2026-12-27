import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { readServing } from "../src/plate/read";
import { LOOSE_NAMES, looseFrom, loosePicture, plateFor } from "../src/plate/render";
import { parseLine } from "../src/lib/ingredients";
import { STARTERS } from "./starterFile";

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
  expect(looseFrom(["gul lök", "chopped tomatoes", "salt"])).toEqual(["onion", "tomato", "tomatowedge"]);
});

test("part of a word doesn't draw another ingredient", () => {
  const cases: [string[], string[]][] = [
    [["citrongräs", "2 stjälkar citrongräs", "lemongrass", "lemon grass", "citronpeppar"], []],
    [["citron", "citronsaft", "lemon juice"], ["lemonhalf", "lemon"]],
    [["purjolök", "purjo", "leeks"], ["leek"]],
    [["gräslök"], []],
    [["gul lök", "schalottenlök"], ["onion"]],
    [["paprikakrydda", "paprikapulver", "rökt paprika", "rökt paprikapulver", "smoked paprika"], []],
    [["paprika", "röd paprika", "red pepper"], ["pepperstrip"]],
  ];
  for (const [names, drawn] of cases) for (const name of names) expect(looseFrom([name]), name).toEqual(drawn);
});

test("an egg is drawn for ägg, and only for eggs", () => {
  for (const name of ["ägg", "Ägg", "3 ägg", "kokta ägg", "äggula", "eggs"]) expect(looseFrom([name]), name).toEqual(["egg"]);
  for (const name of ["äggnudlar", "egg noodles"]) expect(looseFrom([name]), name).toEqual(["noodles"]);
  for (const name of ["skägg", "eggplant"]) expect(looseFrom([name]), name).not.toContain("egg");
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
    ["Korv med mos", ["falukorv", "potatis"], "falukorv"],
    ["Korvstroganoff med ris", ["falukorv", "gul lök", "ris"], "falukorv"],
    ["Sausage stroganoff with rice", ["cooked smoked sausage", "rice"], "falukorv"],
    ["Prinskorv med mos", ["prinskorv", "potatismos"], "sausage"],
    ["Sausage and mash", ["pork sausages", "potatoes"], "sausage"],
  ];
  for (const [title, foods, main] of drawn) {
    expect(plateFor({ title, foods }).initial, title).toBe(null);
    expect(readServing(title, foods).food, title).toContain(main);
  }
  // One kind of sausage on the plate, and no pork chop for a pork sausage.
  expect(readServing("Korv med mos", ["falukorv", "potatis"]).food).not.toContain("sausage");
  expect(readServing("Sausage and mash", ["pork sausages", "potatoes"]).food).not.toContain("pork");
  expect(readServing("Pad thai", ["rice noodles"]).base).toBe("pasta");
});

test("a flavouring named after a food there is no drawing of isn't what the dish is", () => {
  const dishes: [string, string[], string[], string][] = [
    ["Svamprisotto", ["risottoris", "champinjoner"], ["kalvfond", "vilt- eller kalvfond", "ankfett", "hummerfond", "2 msk koncentrerad kalvfond"], "mushroom"],
    ["Mushroom risotto", ["risotto rice", "mushrooms"], ["veal stock", "veal or chicken stock", "veal demi-glace", "lobster stock", "ham hock stock"], "mushroom"],
    ["Potatisgratäng", ["potatis", "grädde"], ["kalvfond", "fond (kalv)", "kalvbuljongtärning", "buljongtärning kalv"], "potato"],
    ["Roast potatoes", ["potatoes"], ["duck fat", "goose fat", "duck fat or butter"], "potato"],
    ["Ugnsrostade grönsaker", ["morot", "broccoli"], ["kalvfond", "hamburgerdressing"], "carrot"],
    ["Roasted vegetables", ["carrots", "broccoli"], ["veal stock", "celery ribs", "burger sauce"], "carrot"],
    ["Friterad ost med hjortron", ["ost"], ["hjortron"], "cheese"],
  ];
  for (const [title, foods, flavours, main] of dishes) {
    for (const flavour of flavours) {
      const serving = readServing(title, [...foods, flavour]);
      expect(serving.missing, `${title}, ${flavour}`).toBe(false);
      expect(serving, `${title}, ${flavour}`).toEqual(readServing(title, foods));
      expect(serving.food).toContain(main);
    }
  }
  const mains = ["kalv", "kalvytterfilé", "kalvschnitzel", "hjortstek", "älgfärs", "ankbröst", "rökt skinka", "hummer", "hamburgare", "veal", "duck breasts", "duck legs in duck fat", "venison", "lobster tails", "smoked ham", "short ribs", "burgers", "tuna"];
  for (const main of mains) {
    expect(readServing("Middag", ["potatis", main]).missing, main).toBe(true);
    expect(readServing(`${main} med potatis`, ["potatis", "kalvfond"]).missing, main).toBe(true);
  }
});

test("the app has no lookbehind, which Safari before 16.4 can't read", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((name) => /\.(?:tsx?|js|css)$/.test(name));
  expect(files.length).toBeGreaterThan(20);
  expect(files.filter((name) => /\(\?<[!=]/.test(readFileSync(`src/${name}`, "utf8")))).toEqual([]);
});

test("each food is drawn as itself, and not as its nearest neighbour", () => {
  const right: [string, string[], string[], string[]][] = [
    // title, ingredients, what is there, what isn't
    ["Fläskkotlett med potatis", ["fläskkotletter", "potatis"], ["chop", "potato"], ["bacon", "pork"]],
    ["Roast pork loin", ["pork loin", "carrots"], ["pork", "carrot"], ["bacon"]],
    ["Stekt fläsk med löksås", ["rökt fläsk", "potatis"], ["bacon"], ["pork"]],
    ["Rostad blomkål", ["blomkål", "kikärtor"], ["cauliflower", "chickpea"], ["broccoli", "pea"]],
    ["Tofu med ris", ["tofu", "ris"], ["tofu"], ["halloumi", "paneer"]],
    ["Palak paneer", ["paneer", "ris"], ["paneer"], ["halloumi", "tofu"]],
    ["Halloumi med tomat", ["halloumiost", "tomater"], ["halloumi", "tomato"], ["cheese"]],
    ["Gnocchi med svamp", ["gnocchi", "champinjoner"], ["gnocchi", "mushroom"], ["potato"]],
    ["Färsbiffar", ["nötfärs", "ärtor"], ["meatball", "pea"], ["mince", "beef"]],
    ["Köttfärs med ris", ["köttfärs", "ris"], ["mince"], ["beef", "stewbeef"]],
    ["Steak with chips", ["sirloin steak", "chips"], ["beef"], ["mince", "stewbeef"]],
    ["Kebabtallrik", ["kebabkött", "rödlök"], ["kebab"], ["beef", "mince"]],
    ["Beef stew", ["beef", "beef stock", "carrots"], ["stewbeef", "carrot"], ["beef"]],
    ["Linsgryta", ["röda linser", "beef stock"], ["lentil"], ["beef", "stewbeef"]],
    ["Paprikasallad", ["röd paprika", "paprikapulver"], ["pepper"], []],
    ["Rostad sötpotatis", ["sötpotatis", "fetaost"], ["pumpkin"], ["potato", "carrot"]],
  ];
  for (const [title, foods, there, not] of right) {
    const { food } = readServing(title, foods);
    expect(food, title).toEqual(expect.arrayContaining(there));
    for (const wrong of not) expect(food, title).not.toContain(wrong);
    expect(plateFor({ title, foods }).initial, title).toBe(null);
  }
});

test("ramen has its noodles, and a cottage pie its vegetables", () => {
  expect(readServing("Chicken ramen", ["chicken", "ramen noodles", "egg"])).toMatchObject({ noodles: true });
  expect(readServing("Nudelsoppa", ["äggnudlar", "ägg"])).toMatchObject({ noodles: true });
  expect(readServing("Tomatsoppa", ["tomater"])).toMatchObject({ noodles: false });
  expect(readServing("Cottage pie", ["beef mince", "potatoes", "broccoli", "green beans"]).food).toEqual(expect.arrayContaining(["broccoli", "bean"]));
});

test("a main thing there is no drawing of gives the initial, also when it is only among the ingredients", () => {
  const missing: [string, string[]][] = [
    ["Schnitzel med potatis", ["kalvschnitzel", "potatis"]],
    ["Tonfisksallad", ["tonfisk", "ägg", "gurka"]],
    ["Fredagsmys", ["bläckfisk", "ärtor"]],
    ["Moules frites", ["mussels", "chips"]],
    ["Burgare", ["nötfärs", "bröd"]],
    ["Söndagsmiddag", ["anka", "potatis"]],
    ["Älgstek", ["älgkött", "potatis"]],
    ["Stekt älg", ["älgstek", "potatis"]],
    ["Husets special", ["ris", "potatis"]],
  ];
  for (const [title, foods] of missing) expect(plateFor({ title, foods }).initial, title).toBe(title[0]);
});

test("the starter recipes get a plate that fits, or an initial", () => {
  const serving = (id: string, language: "sv" | "en" = "sv") => {
    const text = STARTERS.find((s) => s.id === id)![language];
    return readServing(text.title, text.ingredients.map((line) => parseLine(line).name));
  };
  // Sausages in batter, and not pancakes with berries.
  for (const language of ["sv", "en"] as const) expect(serving("toad-in-the-hole", language).missing).toBe(true);
  // Called pies, but covered with mash.
  for (const id of ["cottage-pie", "fish-pie"]) for (const language of ["sv", "en"] as const) expect(serving(id, language), id).toMatchObject({ base: "mash", vessel: "dish" });
  expect(serving("shakshuka")).toMatchObject({ base: "liquid", vessel: "pan", food: expect.arrayContaining(["egg"]) });
  expect(STARTERS.filter((s) => serving(s.id).missing).map((s) => s.id)).toEqual(["toad-in-the-hole"]);
});

test("every loose ingredient fits inside its own picture, outline and all", async ({ page }) => {
  const pictures = LOOSE_NAMES.flatMap((name) => [true, false].map((dark) => [`${name} ${dark ? "dark" : "light"}`, loosePicture(name, dark)]));
  await page.goto("about:blank");
  const cut = await page.evaluate(async (all) => {
    const out: string[] = [];
    for (const [name, src] of all) {
      const img = new Image();
      img.src = src;
      await img.decode();
      const size = 220;
      const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0, size, size);
      const { data } = ctx.getImageData(0, 0, size, size);
      const inked = (x: number, y: number) => data[(y * size + x) * 4 + 3] > 20;
      if (Array.from({ length: size }, (_, i) => i).some((i) => inked(i, 0) || inked(i, size - 1) || inked(0, i) || inked(size - 1, i))) out.push(name);
    }
    return out;
  }, pictures);
  expect(cut).toEqual([]);
});
