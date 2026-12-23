import { describe, expect, it } from "@jest/globals";
import { parsePastedRecipe } from "../src/services/recipeText.js";

const brief = (text: string) => {
  const { ingredients, ...rest } = parsePastedRecipe(text);
  return { ...rest, ingredients: ingredients.map(({ quantity, unit, name }) => [quantity, unit, name]) };
};

// Invented recipes, laid out the way real pages look when all of them is copied.
const SWEDISH_PAGE = `Hoppa till innehåll
Erbjudanden
Recept
Logga in
 Start
 Recept
Linsgryta med spenat
Linsgryta med spenat
Betyg 4 av 5.1212 personer har röstat

 Under 45 min9 ingredienser Enkel
En värmande gryta som blir ännu godare dagen efter. Servera den med ris och en klick yoghurt.

Spara
Skriv ut

Ingredienser

6 portioner

Gryta
3 dl röda linser
1½ msk olja
2–3 klyftor vitlök
1 krm chiliflakes
salt
Topping
2 st tomater
150 g bladspenat
Lägg till i inköpslista
Läs mer om Matbutik-appen
Gör så här
 Skölj linserna.
 Fräs vitlöken i oljan. Tillsätt linser och 6 dl vatten och låt koka i 20 minuter.
00:20:00
Starta timer
 Vänd ner spenaten.
Tips
Går bra att frysa.
Kommentarer
(2)
Kim
Gott! Jag tog 2 dl grädde i.
Näringsvärde per portion
Energi 500 kCal
Testa liknande recept
Bönsoppa`;

const ENGLISH_PAGE = `Skip to main content
Recipes
Subscribe
Garden pea soup
A bright soup for the first warm days, ready in twenty minutes and good cold too.
Prep: 5 mins
Cook: 15 mins
Easy
Serves 4 - 6
Save recipe
Ingredients
Method
Ingredients
1 tbsp olive oil
500g frozen peas
1/2 lemon, juiced
Salt and black pepper
For the croutons
2 slices bread
Method
STEP 1
Warm the oil and add the peas with 1 litre of water.
STEP 2
Simmer for 10 mins, then blend with the lemon juice.
Goes well with
Cheese toast
Comments (14)
Loved it`;

describe("text copied from a page", () => {
  it("a whole Swedish page", () => {
    expect(brief(SWEDISH_PAGE)).toEqual({
      title: "Linsgryta med spenat",
      servings: 6,
      ingredients: [
        [3, "dl", "röda linser"],
        [1.5, "msk", "olja"],
        [2, "klyfta", "vitlök"],
        [1, "krm", "chiliflakes"],
        [null, null, "salt"],
        [2, "st", "tomater"],
        [150, "g", "bladspenat"],
      ],
      instructions:
        "Skölj linserna.\nFräs vitlöken i oljan. Tillsätt linser och 6 dl vatten och låt koka i 20 minuter.\nVänd ner spenaten.",
      shortenedIngredients: 0,
      leftOut: ["Gryta", "Topping"],
    });
  });

  it("a whole English page, whose tabs repeat the headings", () => {
    expect(brief(ENGLISH_PAGE)).toEqual({
      title: "Garden pea soup",
      servings: 4,
      ingredients: [
        [1, "tbsp", "olive oil"],
        [500, "g", "frozen peas"],
        [0.5, null, "lemon, juiced"],
        [null, null, "Salt and black pepper"],
        [2, "slice", "bread"],
      ],
      instructions:
        "Warm the oil and add the peas with 1 litre of water.\nSimmer for 10 mins, then blend with the lemon juice.",
      shortenedIngredients: 0,
      leftOut: ["For the croutons"],
    });
  });

  it("only the recipe, with bullets and numbers, as a phone selection gives", () => {
    const text = "Pannkakor\r\nIngredienser (4 port):\r\n• 3 dl mjöl\r\n• 6 dl mjölk\r\n▢ 3 ägg\r\nGÖR SÅ HÄR:\r\n1. Vispa.\r\n2. Stek.";
    expect(brief(text)).toMatchObject({
      title: "Pannkakor",
      servings: 4,
      ingredients: [[3, "dl", "mjöl"], [6, "dl", "mjölk"], [3, null, "ägg"]],
      instructions: "Vispa.\nStek.",
    });
  });

  it("a part without any headings", () => {
    const text = "Pancakes\n100 g flour\n2 eggs\n3 dl milk\n1. Whisk everything.\n2. Fry in butter.";
    expect(brief(text)).toMatchObject({
      title: "Pancakes",
      servings: null, // unknown, not guessed
      ingredients: [[100, "g", "flour"], [2, null, "eggs"], [3, "dl", "milk"]],
      instructions: "Whisk everything.\nFry in butter.",
    });
  });

  it("amounts on their own line or in their own column", () => {
    const text = "Bröd\nIngredienser\n2 dl\nvatten\nmjöl\t5 dl\n1 tsk\tsalt\nGör så här\nBaka.";
    expect(brief(text).ingredients).toEqual([[2, "dl", "vatten"], [5, "dl", "mjöl"], [1, "tsk", "salt"]]);
  });

  it("no title rather than a menu item, when a long page doesn't show which line it is", () => {
    const menu = Array.from({ length: 12 }, (_, i) => `Menu ${"abcdefghijkl"[i]}`).join("\n");
    expect(brief(`${menu}\nIngredients\n1 dl milk\nMethod\nStir.`).title).toBe("");
  });

  it.each([
    ["prose", "Vi åt en fantastisk middag i går kväll."],
    ["a heading with nothing under it", "Ingredienser\nGör så här\nBlanda."],
    ["nothing readable", "\u200b • \n - "],
  ])("refuses %s", (_name, text) => {
    expect(() => parsePastedRecipe(text)).toThrow(/Could not find a list of ingredients/);
  });

  it("says that a link alone is not enough", () => {
    expect(() => parsePastedRecipe(" https://example.com/recipe ")).toThrow(/only a link/);
  });

  it("stays within the size limits of a recipe", () => {
    const many = Array.from({ length: 150 }, (_, i) => `${i + 1} g spice ${"x".repeat(600)}`).join("\n");
    const draft = parsePastedRecipe(`${"T".repeat(400)}\nIngredients\n${many}\nMethod\n${"Stir well. ".repeat(5000)}`);
    expect(draft.ingredients).toHaveLength(100);
    expect(draft.shortenedIngredients).toBe(100);
    expect(draft.leftOut.length).toBeLessThanOrEqual(20);
    expect(draft.instructions.length).toBeLessThanOrEqual(20_000);
    expect(draft.title.length).toBeLessThanOrEqual(300);
  });
});

describe("a page's source or JSON-LD", () => {
  const json = JSON.stringify({ "@type": "Recipe", name: "Soppa", recipeYield: "2", recipeIngredient: ["1 l buljong"], recipeInstructions: "Koka." }, null, 2);
  const soup = { title: "Soppa", servings: 2, instructions: "Koka.", ingredients: [[1, "l", "buljong"]], leftOut: [] };

  it.each([
    ["the source", `<!doctype html><html><head><script type="application/ld+json">${json}</script></head></html>`],
    ["the script alone", `<script type="application/ld+json">${json}</script>`],
    ["the JSON alone", json],
    ["a list of nodes", `[{"@type":"WebSite"},${json}]`],
  ])("%s", (_name, text) => {
    expect(brief(text)).toMatchObject(soup);
  });

  it("JSON with a script tag in its text is read whole", () => {
    const text = JSON.stringify([{ "@type": "Recipe", name: "Soppa", recipeIngredient: ["1 l buljong"], recipeInstructions: "Koka </script> klart." }]);
    expect(brief(text).ingredients).toEqual([[1, "l", "buljong"]]);
  });

  it("asks for the text instead when the source has no recipe", () => {
    expect(() => parsePastedRecipe("<html><body><p>Ingredients</p></body></html>")).toThrow(/Copy the text you see/);
    expect(() => parsePastedRecipe('{"@type":"Recipe"')).toThrow(/Copy the text you see/);
  });
});

describe("hostile text takes time in proportion to its size", () => {
  const SIZE = 512 * 1024; // the largest request body
  const fill = (piece: string) => piece.repeat(Math.floor(SIZE / piece.length));
  it.each([
    ["one long word", fill("a")],
    ["one line of digits", `Ingredients\n${fill("1")}`],
    ["one line of spaces", `Ingredients\n1${fill(" ")}x`],
    ["tabs", fill("\t")],
    ["a line of tabs and digits", `Ingredients\n1 dl x${fill("\t1")}`],
    ["bullets", fill("• ")],
    ["dashes", fill("-")],
    ["headings", fill("Ingredients\n1\nMethod\n")],
    ["ingredient headings", fill("Ingredients\n")],
    ["amounts", `Ingredients\n${fill("1 dl\n")}`],
    ["ingredients", `Ingredients\n${fill("1 dl a\n")}`],
    ["no headings, amounts only", fill("1 dl a\n")],
    ["short lines", fill("a\n")],
    ["sentences", fill(`${"word ".repeat(15)}end.\n`)],
    ["brackets", `[${fill("[")}"@type"`],
    ["unfinished scripts", fill("<script ")],
  ])("%s", (_name, text) => {
    const started = process.cpuUsage();
    try {
      parsePastedRecipe(text);
    } catch (err) {
      expect(err).toMatchObject({ status: 422 });
    }
    const { user, system } = process.cpuUsage(started);
    expect((user + system) / 1000).toBeLessThan(3_000);
  }, 60_000);
});
