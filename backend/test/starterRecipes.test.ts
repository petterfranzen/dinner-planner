import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The starter recipes new accounts begin with. The file ships as JSON next to
// the code, so read it from disk instead of importing it (JSON imports need
// assertions under ESM and would tie the test to the loader).

type Language = "sv" | "en";

interface Dish {
  title: string;
  ingredients: string[];
  steps: string[];
}

interface Recipe {
  id: string;
  minutes: number;
  servings: number;
  sv: Dish;
  en: Dish;
}

const path = fileURLToPath(new URL("../src/starter/recipes.json", import.meta.url));
const recipes = JSON.parse(readFileSync(path, "utf8")) as Recipe[];
const languages: Language[] = ["sv", "en"];

describe("starter recipes", () => {
  it("ships the full starter set", () => {
    expect(recipes.length).toBe(24);
  });

  it("gives every recipe a unique, url-safe id", () => {
    const ids = recipes.map((recipe) => recipe.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });

  it("describes a real dinner: positive servings and minutes", () => {
    for (const recipe of recipes) {
      expect(recipe.servings).toBeGreaterThan(0);
      expect(recipe.minutes).toBeGreaterThan(0);
    }
  });

  it("has both languages, each with a title, ingredients and steps", () => {
    for (const recipe of recipes) {
      for (const language of languages) {
        const dish = recipe[language];
        expect(dish.title.trim().length).toBeGreaterThan(0);
        expect(dish.ingredients.length).toBeGreaterThan(0);
        expect(dish.steps.length).toBeGreaterThan(0);
      }
    }
  });

  it("lists the same number of ingredients in Swedish and English", () => {
    for (const recipe of recipes) {
      expect(recipe.en.ingredients.length).toBe(recipe.sv.ingredients.length);
    }
  });

  it("gives each dish four to eight steps", () => {
    for (const recipe of recipes) {
      for (const language of languages) {
        const steps = recipe[language].steps.length;
        expect(steps).toBeGreaterThanOrEqual(4);
        expect(steps).toBeLessThanOrEqual(8);
      }
    }
  });

  it("keeps every ingredient line and step non-empty", () => {
    for (const recipe of recipes) {
      for (const language of languages) {
        const lines = [...recipe[language].ingredients, ...recipe[language].steps];
        for (const line of lines) {
          expect(line.trim().length).toBeGreaterThan(0);
        }
      }
    }
  });

  it("lists no plain water, which would land on the shopping list", () => {
    const water = /^[\d.,\s]*(?:(?:ml|cl|dl|l|msk|tsk|tbsp|tsp)\s+)?(?:(?:kallt|varmt|ljummet|kokande|cold|warm|lukewarm|boiling)\s+)?(?:vatten|water)\s*(?:,.*)?$/i;
    expect("5 dl vatten").toMatch(water);
    for (const recipe of recipes) {
      for (const language of languages) {
        expect(recipe[language].ingredients.filter((line) => water.test(line))).toEqual([]);
      }
    }
  });

  // English only: Swedish endings and compounds ("vetemjöl", "mjölet") would
  // need a list of exceptions. The order of the lines is the same in both.
  it("uses every listed ingredient in a step", () => {
    const measures = new Set(["tbsp", "tsp", "bunch", "tins"]);
    for (const recipe of recipes) {
      const steps = recipe.en.steps.join(" ").toLowerCase();
      const unused = recipe.en.ingredients.filter((line) => {
        const words = (line.toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter((word) => !measures.has(word));
        return !words.some((word) => steps.includes(word.slice(0, 4)));
      });
      expect({ id: recipe.id, unused }).toEqual({ id: recipe.id, unused: [] });
    }
  });
});
