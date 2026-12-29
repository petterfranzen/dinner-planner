import { describe, it, expect } from "@jest/globals";
import {
  parseIngredientLine,
  normalizeIngredientName,
  categorize,
} from "../src/services/ingredientParser.js";

describe("parseIngredientLine - quantity, unit and name", () => {
  it("parses a no-space metric line", () => {
    expect(parseIngredientLine("100g plain flour")).toMatchObject({
      quantity: 100,
      unit: "g",
      name: "plain flour",
    });
  });

  it("parses a spaced metric line", () => {
    expect(parseIngredientLine("2 dl vetemjöl")).toMatchObject({
      quantity: 2,
      unit: "dl",
      name: "vetemjöl",
    });
  });

  it("parses simple and mixed fractions", () => {
    expect(parseIngredientLine("1/2 tsp salt")).toMatchObject({ quantity: 0.5, unit: "tsp" });
    expect(parseIngredientLine("1 1/2 cups flour")).toMatchObject({ quantity: 1.5, unit: "cup" });
  });

  it("parses unicode fractions, alone and mixed", () => {
    expect(parseIngredientLine("½ onion")).toMatchObject({ quantity: 0.5, unit: null, name: "onion" });
    expect(parseIngredientLine("1½ dl milk")).toMatchObject({ quantity: 1.5, unit: "dl" });
  });

  it("collapses a quantity range to its first number", () => {
    expect(parseIngredientLine("2-3 eggs")).toMatchObject({ quantity: 2, name: "eggs" });
    expect(parseIngredientLine("2 to 3 eggs")).toMatchObject({ quantity: 2, name: "eggs" });
  });

  it("leaves a line with no quantity unparsed but keeps the raw text", () => {
    const parsed = parseIngredientLine("salt and pepper to taste");
    expect(parsed.quantity).toBeNull();
    expect(parsed.unit).toBeNull();
    expect(parsed.rawText).toBe("salt and pepper to taste");
  });

  it("canonicalizes unit aliases to one spelling", () => {
    expect(parseIngredientLine("100 grams sugar").unit).toBe("g");
    expect(parseIngredientLine("2 kilograms potatoes").unit).toBe("kg");
    expect(parseIngredientLine("3 matskedar oil").unit).toBe("msk");
    expect(parseIngredientLine("2 tablespoons oil").unit).toBe("tbsp");
  });

  it("does not treat a non-unit word as a unit", () => {
    expect(parseIngredientLine("1 large egg")).toMatchObject({ quantity: 1, unit: null });
  });
});

describe("normalizeIngredientName", () => {
  it("lowercases, trims and drops parentheticals", () => {
    expect(normalizeIngredientName("  Onion (chopped) ")).toBe("onion");
  });

  it("merges common plurals to a singular", () => {
    expect(normalizeIngredientName("onions")).toBe("onion");
    expect(normalizeIngredientName("tomatoes")).toBe("tomato");
    expect(normalizeIngredientName("boxes")).toBe("box");
    expect(normalizeIngredientName("berries")).toBe("berry");
  });

  it("leaves singular words that end in s alone", () => {
    expect(normalizeIngredientName("asparagus")).toBe("asparagus");
    expect(normalizeIngredientName("hummus")).toBe("hummus");
    expect(normalizeIngredientName("couscous")).toBe("couscous");
  });
});

describe("categorize", () => {
  it("assigns known keywords to categories", () => {
    expect(categorize("onion")).toBe("Produce");
    expect(categorize("whole milk")).toBe("Dairy");
    expect(categorize("plain flour")).toBe("Bakery");
    expect(categorize("chicken breast")).toBe("Meat & Fish");
  });

  it("puts common dinner staples in a useful aisle", () => {
    expect(categorize("spaghetti")).toBe("Pantry");
    expect(categorize("tagliatelle")).toBe("Pantry");
    expect(categorize("passata")).toBe("Pantry");
    expect(categorize("white wine")).toBe("Pantry");
    expect(categorize("parmesan")).toBe("Dairy");
    expect(categorize("mozzarella")).toBe("Dairy");
    // Shelf-stable, so not beside the fresh bread.
    expect(categorize("tortillas")).toBe("Pantry");
    expect(categorize("tortillabröd")).toBe("Pantry");
    expect(categorize("makaroner")).toBe("Pantry");
    for (const name of ["lasagneplattor", "lasagne sheets", "gochujang", "ale", "brown ale", "öl", "mörkt öl", "folköl"]) expect(categorize(name)).toBe("Pantry");
    for (const name of ["färs till lasagne", "kyckling i öl", "beer can chicken"]) expect(categorize(name)).toBe("Meat & Fish");
    expect(categorize("riven ost till lasagne")).toBe("Dairy");
    for (const name of ["kale", "mjöl", "vitlök", "lök"]) expect(categorize(name)).not.toBe("Pantry");
  });

  test("goes by what the food is, not by what is in it", () => {
    expect(categorize("cheddarkorv")).toBe("Meat & Fish");
    expect(categorize("korv med cheddar")).toBe("Meat & Fish");
    expect(categorize("korvbröd")).toBe("Bakery");
    expect(categorize("spenat- och ricottaravioli")).toBe("Pantry");
    expect(categorize("ricottaravioli")).toBe("Pantry");
    expect(categorize("fryst mozzarella")).toBe("Frozen");
    expect(categorize("frysta ärtor")).toBe("Frozen");
    expect(categorize("frysta räkor eller kräftstjärtar")).toBe("Frozen");
    for (const name of ["färsk eller fryst lax", "ej fryst lax", "ofryst lax", "fresh or frozen salmon", "salmon, never frozen"]) expect(categorize(name)).toBe("Meat & Fish");
    for (const name of ["hallon, färska eller frysta", "blåbär (frysta el. färska)", "fresh/frozen blueberries"]) expect(categorize(name)).toBe("Produce");
    for (const name of ["Färska räkor", "färska eller frysta räkor", "färsk torsk"]) expect(categorize(name)).toBe("Meat & Fish");
    for (const name of ["Färsk/fryst spenat", "frozen or fresh spinach"]) expect(categorize(name)).toBe("Produce");
    expect(categorize("frystorkad lök")).toBe("Pantry");
    expect(categorize("ricotta")).toBe("Dairy");
  });

  test("knows roots, sage, chuck and turmeric", () => {
    for (const name of ["cauliflower", "palsternackor", "parsnip", "rödbetor", "jordärtskockor", "färsk salvia", "fresh sage"]) expect(categorize(name)).toBe("Produce");
    expect(categorize("högrev")).toBe("Meat & Fish");
    expect(categorize("ground turmeric")).toBe("Pantry");
    expect(categorize("gurkmeja")).toBe("Pantry");
    expect(categorize("sausages")).toBe("Meat & Fish");
  });

  test("knows dried herbs, stock and things only named after a food", () => {
    for (const name of ["torkad basilika", "dried sage", "svampbuljong", "chicken stock", "prawn crackers"]) expect(categorize(name)).toBe("Pantry");
    expect(categorize("färsk eller torkad basilika")).toBe("Produce");
    expect(categorize("disksvamp")).toBe("Other");
  });

  test("champinjoner are not ham", () => {
    for (const name of ["champinjoner", "champinjoner i skivor", "kantareller"]) expect(categorize(name)).toBe("Produce");
    for (const name of ["ham", "smoked ham, sliced", "hamburgare", "parmaham", "serranoham"]) expect(categorize(name)).toBe("Meat & Fish");
    for (const name of ["hamburgerbröd", "grahamsmjöl"]) expect(categorize(name)).toBe("Bakery");
  });

  it("falls back to Other", () => {
    expect(categorize("unobtainium")).toBe("Other");
  });
});
