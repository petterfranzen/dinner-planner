import { forOwner } from "../lib/session";
import type { MealPlanEntry, MealType, Recipe, RecipeWithIngredients, ShoppingListItem, Photo } from "../types";

let onUnauthorized: () => void = () => {};

/** Called when a request finds the session gone, so the app can show sign-in. */
export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler;
}

/** An answer that says no. The message is the server's own when it gave one. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function request<T>(path: string, init?: RequestInit): Promise<T> {
  return forOwner(() => send<T>(path, init)).catch((error: unknown) => {
    // Only now is it known that the answer is about the session this page has.
    if (error instanceof ApiError && error.status === 401) onUnauthorized();
    throw error;
  });
}

async function send<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      // ignore - non-JSON error body
    }
    throw new ApiError(message, res.status);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export interface AuthUser {
  id: number;
  provider: string;
  displayName: string;
}

export interface AuthProvider {
  id: string;
  name: string;
}

/** A recipe read from pasted text, to check in the form before it is saved. */
export interface RecipeDraft {
  title: string;
  /** null when the text doesn't say. */
  servings: number | null;
  instructions: string;
  ingredients: { quantity: number | null; unit: string | null; name: string }[];
  shortenedIngredients: number;
  /** Lines among the ingredients that weren't taken for one. */
  leftOut: string[];
}

export const api = {
  listRecipes: () => request<Recipe[]>("/recipes"),
  getRecipe: (id: number) => request<RecipeWithIngredients>(`/recipes/${id}`),
  createRecipe: (payload: {
    title: string;
    servings: number;
    instructions: string;
    ingredients: { rawText?: string; quantity: number | null; unit: string | null; name: string }[];
  }) => request<RecipeWithIngredients>("/recipes", { method: "POST", body: JSON.stringify(payload) }),
  updateRecipe: (
    id: number,
    payload: {
      title: string;
      servings: number;
      instructions: string;
      ingredients: { quantity: number | null; unit: string | null; name: string }[];
    },
  ) => request<RecipeWithIngredients>(`/recipes/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
  importRecipe: (url: string) =>
    request<RecipeWithIngredients & { shortenedIngredients: number }>("/recipes/import", { method: "POST", body: JSON.stringify({ url }) }),
  /** Reads a copied recipe into a draft for the form; saves nothing. */
  draftRecipe: (text: string) =>
    request<RecipeDraft>("/recipes/draft", { method: "POST", body: JSON.stringify({ text }) }),
  /** Sends a photo for a recipe, already scaled down (see lib/photo.ts). */
  setPhoto: (id: number, photo: Blob) =>
    request<Photo>(`/recipes/${id}/photo`, { method: "PUT", body: photo, headers: { "Content-Type": photo.type } }),
  removePhoto: (id: number) => request<void>(`/recipes/${id}/photo`, { method: "DELETE" }),
  deleteRecipe: (id: number) => request<void>(`/recipes/${id}`, { method: "DELETE" }),

  getMealPlan: (week: string) =>
    request<{ weekStartDate: string; entries: MealPlanEntry[] }>(`/meal-plan?week=${week}`),
  setMealPlanSlot: (
    week: string,
    day: number,
    mealType: MealType,
    body: { recipeId: number | null; servingsOverride: number | null; note: string | null },
  ) =>
    request<MealPlanEntry>(`/meal-plan/${week}/${day}/${mealType}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  /** Two dinners trade places; an empty day is null. */
  moveDinner: (week: string, fromDay: number, toDay: number) =>
    request<{ from: MealPlanEntry | null; to: MealPlanEntry | null }>("/meal-plan/move", {
      method: "POST",
      body: JSON.stringify({ week, fromDay, fromMealType: "dinner", toDay, toMealType: "dinner" }),
    }),
  clearMealPlanSlot: (week: string, day: number, mealType: MealType) =>
    request<void>(`/meal-plan/${week}/${day}/${mealType}`, { method: "DELETE" }),

  getShoppingList: (week: string) =>
    request<{ weekStartDate: string; items: ShoppingListItem[] }>(`/shopping-list?week=${week}`),

  getPantry: () =>
    request<{ names: string[] }>("/shopping-list/pantry"),
  setPantry: (name: string) =>
    request<{ have: boolean }>("/shopping-list/pantry", {
      method: "PUT",
      body: JSON.stringify({ name }),
    }),
  clearPantry: () =>
    request<{}>("/shopping-list/pantry", { method: "DELETE" }),
  exportUrl: (week: string, format: "txt" | "csv") => `/api/shopping-list/export?week=${week}&format=${format}`,

  /** The offered sign-in providers; empty means the app runs without a login. */
  providers: () => request<{ providers: AuthProvider[] }>("/auth/providers").then((body) => body.providers),
  /** The signed-in user, or null. Being signed out is an answer, not an error. */
  me: () =>
    forOwner(async (): Promise<AuthUser | null> => {
      const res = await fetch("/api/auth/me");
      if (res.status === 401) return null;
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      return res.json() as Promise<AuthUser>;
    }),
  logout: () => request<{ ok: boolean }>("/auth/logout", { method: "POST" }),
  /** Deletes the signed-in account and every row it owns. */
  deleteAccount: () => request<{ ok: boolean }>("/auth/account", { method: "DELETE" }),
};
