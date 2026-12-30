export interface Ingredient {
  id: number;
  recipe_id: number;
  position: number;
  raw_text: string;
  quantity: number | null;
  unit: string | null;
  name: string;
  category: string;
}

export interface Recipe {
  id: number;
  title: string;
  servings: number;
  // These two are absent in the list response, to keep it small (see the
  // backend's recipe list query); present on a single recipe.
  instructions?: string;
  source_url?: string | null;
  source_site: string | null;
  created_at: string;
  ingredient_count?: number;
  /** Which recipe in a file it was saved from. */
  import_key?: string | null;
  /** A photograph of the dish. null = none yet; absent = the server can't keep photos. */
  photo?: Photo | null;
}

/** A circle in a photo: its centre as a part of the width and height, its radius as a part of the shorter side (0.5 is the largest). */
export interface Crop {
  x: number;
  y: number;
  radius: number;
}

export interface Photo {
  small: string;
  large: string;
  /** The painted, square version that is shown round. null = it couldn't be made; absent = it is being made. */
  dish?: string | null;
  /** Whether someone said which part of the photo the painted one shows. Absent = the server doesn't paint. */
  cropped?: boolean;
  /** Of the large one. */
  width: number;
  height: number;
  /** Where it came from, when it wasn't the person's own. */
  credit: { site: string; url: string } | null;
}

export interface RecipeWithIngredients extends Recipe {
  instructions: string;
  ingredients: Ingredient[];
  /** Changes with the content; sent back with a change, so that nobody's is overwritten unseen. */
  version?: string;
}

export const MEAL_TYPES = ["breakfast", "lunch", "dinner"] as const;
export type MealType = (typeof MEAL_TYPES)[number];

export const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export interface MealPlanEntry {
  id: number;
  week_start_date: string;
  day_of_week: number;
  meal_type: MealType;
  recipe_id: number | null;
  recipe_title: string | null;
  recipe_servings: number | null;
  servings_override: number | null;
  note: string | null;
  version?: string;
}

export interface Member {
  name: string;
  /** Where they sign in: google or github. */
  provider: string;
  joinedAt: string;
  you: boolean;
}

export interface Household {
  /** The one who has been in it longest first. */
  members: Member[];
  invites: { id: number; createdBy: string; createdAt: string; expiresAt: string }[];
  canLeave: boolean;
}

export interface Invitation {
  invitedBy: { name: string; provider: string };
  members: string[];
  recipeCount: number;
  expiresAt: string;
  alreadyMember: boolean;
}

/** An amount something had when it was ticked. */
interface Bought {
  quantity: number | null;
  unit: string | null;
}

/** What was ticked and for which dishes, to show it also when nothing planned needs it any more. */
export interface About {
  name: string;
  dishes: { id: number; title: string }[];
}

/** What is ticked and written on one week's list, for the whole household. */
export interface ShoppingState {
  /** Whose list it is; null when there is no login. */
  household: number | null;
  weekStartDate: string;
  ticks: string[];
  bought?: Record<string, Bought[]>;
  about?: Record<string, About>;
  items: { id: string; text: string; ticked: boolean }[];
}

/** One tap on the list. `at` is when, in milliseconds. */
export type ShoppingOp =
  | { type: "tick"; key: string; ticked: boolean; bought?: Bought[]; about?: About; at: number }
  | { type: "item"; id: string; text: string; ticked: boolean; at: number }
  | { type: "removeItem"; id: string; at: number };

export interface ShoppingListItem {
  name: string;
  quantity: number | null;
  unit: string | null;
  category: string;
}
