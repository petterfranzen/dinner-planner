import { api } from "./api/client";
import type { Recipe } from "./types";

/**
 * Three starter recipes for a first visit, written for this app (not copied
 * from anywhere). The app recognises them by their exact titles, so it can
 * remove them again with one tap. A renamed one counts as the user's own.
 */
const EXAMPLE_PREFIX = "Example: ";

interface ExampleIngredient {
  name: string;
  rawText: string;
  quantity: number | null;
  unit: string | null;
}

interface ExampleRecipe {
  title: string;
  servings: number;
  instructions: string;
  ingredients: ExampleIngredient[];
}

export const EXAMPLE_RECIPES: ExampleRecipe[] = [
  {
    title: `${EXAMPLE_PREFIX}Tomato pasta`,
    servings: 4,
    instructions:
      "Boil the spaghetti in salted water until tender.\nMeanwhile warm the oil in a pan, add the garlic and cook for a minute.\nTip in the tomatoes and oregano, season, and simmer for 10 minutes.\nDrain the pasta, toss it through the sauce, and serve.",
    ingredients: [
      { name: "spaghetti", rawText: "400 g spaghetti", quantity: 400, unit: "g" },
      { name: "olive oil", rawText: "2 tbsp olive oil", quantity: 2, unit: "tbsp" },
      { name: "garlic", rawText: "2 cloves garlic", quantity: 2, unit: "cloves" },
      { name: "chopped tomatoes", rawText: "2 tins chopped tomatoes", quantity: 2, unit: "tins" },
      { name: "dried oregano", rawText: "1 tsp dried oregano", quantity: 1, unit: "tsp" },
      { name: "salt", rawText: "salt", quantity: null, unit: null },
    ],
  },
  {
    title: `${EXAMPLE_PREFIX}Sheet-pan salmon`,
    servings: 2,
    instructions:
      "Heat the oven to 200 C.\nCut the potatoes into wedges, toss with half the oil and roast for 25 minutes.\nAdd the salmon and green beans to the tray, drizzle the rest of the oil, and roast for a further 12 minutes.\nSqueeze over the lemon and serve.",
    ingredients: [
      { name: "salmon fillet", rawText: "2 salmon fillets", quantity: 2, unit: null },
      { name: "potato", rawText: "600 g potatoes", quantity: 600, unit: "g" },
      { name: "green beans", rawText: "200 g green beans", quantity: 200, unit: "g" },
      { name: "olive oil", rawText: "2 tbsp olive oil", quantity: 2, unit: "tbsp" },
      { name: "lemon", rawText: "1 lemon", quantity: 1, unit: null },
    ],
  },
  {
    title: `${EXAMPLE_PREFIX}Black bean tacos`,
    servings: 4,
    instructions:
      "Chop the onion and soften it in a little oil.\nAdd the cumin and beans, season, and warm through.\nWarm the tortillas, then fill them with the beans, grated cheese and a squeeze of lime.",
    ingredients: [
      { name: "tortilla", rawText: "8 tortillas", quantity: 8, unit: null },
      { name: "black beans", rawText: "2 tins black beans", quantity: 2, unit: "tins" },
      { name: "red onion", rawText: "1 red onion", quantity: 1, unit: null },
      { name: "ground cumin", rawText: "1 tsp ground cumin", quantity: 1, unit: "tsp" },
      { name: "cheddar", rawText: "100 g cheddar", quantity: 100, unit: "g" },
      { name: "lime", rawText: "1 lime", quantity: 1, unit: null },
    ],
  },
];

/** Creates the three starter recipes, one request each. */
export async function loadExampleRecipes(): Promise<void> {
  for (const recipe of EXAMPLE_RECIPES) {
    await api.createRecipe(recipe);
  }
}

const EXAMPLE_TITLES = new Set(EXAMPLE_RECIPES.map((recipe) => recipe.title));

/** The signed-in user's starter recipes, if any are still there. */
export function exampleRecipes(recipes: Recipe[]): Recipe[] {
  return recipes.filter((recipe) => EXAMPLE_TITLES.has(recipe.title));
}

/** Deletes every starter recipe the user still has. */
export async function removeExampleRecipes(recipes: Recipe[]): Promise<void> {
  for (const recipe of exampleRecipes(recipes)) {
    await api.deleteRecipe(recipe.id);
  }
}
