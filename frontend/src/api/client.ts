import { currentLang, texts } from "../i18n";
import { forOwner } from "../lib/session";
import type { Household, Invitation, MealPlanEntry, MealType, Recipe, RecipeWithIngredients, ShoppingListItem, ShoppingOp, ShoppingState, Crop, Photo } from "../types";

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
    /** The rest of the answer, such as how things are now when someone else was first. */
    readonly body: Record<string, unknown> = {},
    /** Seconds until it is worth asking again, when that was too much at once. */
    readonly retryAfter: number | null = null,
  ) {
    super(message);
  }
}

/** Someone else changed it first. */
export const isConflict = (error: unknown): error is ApiError => error instanceof ApiError && error.status === 409;

/** The recipe it is about has been deleted. */
export const isGone = (error: unknown): error is ApiError => error instanceof ApiError && error.body.gone === true;

/** In a shop a request can hang for minutes. The next one, with better reception, shouldn't wait for it. */
const SHOP_WAIT = 15_000;
/** Deleting a recipe waits for this answer, but not for long. */
const PLANNED_WAIT = 4000;

function request<T>(path: string, init?: RequestInit): Promise<T> {
  return forOwner(() => send<T>(path, init)).catch((error: unknown) => {
    // Only now is it known that the answer is about the session this page has.
    if (error instanceof ApiError && error.status === 401) onUnauthorized();
    throw error;
  });
}

async function send<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    // The server writes its messages in the language of the one who asks.
    headers: { "Content-Type": "application/json", "Accept-Language": currentLang(), ...init?.headers },
  });
  if (!res.ok) {
    let message = res.status === 413 ? texts().common.tooLarge : texts().common.requestFailed(res.status);
    let body: Record<string, unknown> = {};
    try {
      body = (await res.json()) ?? {};
      if (typeof body.error === "string") message = body.error;
    } catch {
      // ignore - non-JSON error body
    }
    throw new ApiError(message, res.status, body, Number(res.headers.get("Retry-After")) || null);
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

/** A recipe read from pasted text or a link, to check in the form before it is saved. */
export interface RecipeDraft {
  title: string;
  /** null when the text doesn't say. */
  servings: number | null;
  instructions: string;
  ingredients: { quantity: number | null; unit: string | null; name: string }[];
  shortenedIngredients: number;
  /** Lines among the ingredients that weren't taken for one. */
  leftOut: string[];
  /** The page it was read from, for a link. */
  source?: { url: string | null; site: string | null };
  /** The page's own picture of the dish, a WebP file as base64. */
  photo?: string | null;
}

/**
 * What was on the screen when a change was made. The server answers 409 when it
 * is something else by now. null = a free day; left out = nothing to compare with.
 */
export type Version = string | null | undefined;
const seenAs = (version: Version) => (version ? `?version=${encodeURIComponent(version)}` : "");

export const api = {
  listRecipes: () => request<Recipe[]>("/recipes"),
  getRecipe: (id: number) => request<RecipeWithIngredients>(`/recipes/${id}`),
  createRecipe: (payload: {
    title: string;
    servings: number;
    instructions: string;
    ingredients: { rawText?: string; quantity: number | null; unit: string | null; name: string }[];
    sourceUrl?: string;
    /** Says which recipe in a file this is. If the household has it already, the answer is that one, and nothing is added. */
    importKey?: string;
  }) => request<RecipeWithIngredients>("/recipes", { method: "POST", body: JSON.stringify(payload) }),
  updateRecipe: (
    id: number,
    payload: {
      title: string;
      servings: number;
      instructions: string;
      ingredients: { quantity: number | null; unit: string | null; name: string }[];
      version?: Version;
    },
  ) => request<RecipeWithIngredients>(`/recipes/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
  /** Reads a link or a copied recipe into a draft for the form; saves nothing. */
  draftRecipe: (from: { url: string } | { text: string }) => request<RecipeDraft>("/recipes/draft", { method: "POST", body: JSON.stringify(from) }),
  /** Sends a photo for a recipe, already scaled down (see lib/photo.ts). */
  setPhoto: (id: number, photo: Blob, crop: Crop | null = null, credit: Photo["credit"] = null) => {
    const about = new URLSearchParams({ ...(crop && { x: `${crop.x}`, y: `${crop.y}`, radius: `${crop.radius}` }), ...credit }).toString();
    return request<Photo>(`/recipes/${id}/photo${about && `?${about}`}`, { method: "PUT", body: photo, headers: { "Content-Type": photo.type } });
  },
  /** Says which part of the photo the painted one shows. */
  setCrop: (id: number, crop: Crop) => request<Photo>(`/recipes/${id}/photo/crop`, { method: "PUT", body: JSON.stringify(crop) }),
  deleteRecipe: (id: number, version?: Version) => request<void>(`/recipes/${id}${seenAs(version)}`, { method: "DELETE" }),

  getMealPlan: (week: string) =>
    request<{ weekStartDate: string; entries: MealPlanEntry[] }>(`/meal-plan?week=${week}`),
  /** The meals from a day on that a recipe is planned for. */
  plannedFor: (recipeId: number, from: string) =>
    request<{ meals: { date: string; mealType: MealType }[] }>(`/meal-plan/planned/${recipeId}?from=${from}`, { signal: AbortSignal.timeout(PLANNED_WAIT) }),
  setMealPlanSlot: (
    week: string,
    day: number,
    mealType: MealType,
    body: { recipeId: number | null; servingsOverride: number | null; note: string | null; version?: Version },
  ) =>
    request<MealPlanEntry>(`/meal-plan/${week}/${day}/${mealType}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  /** Two dinners trade places, unless one is no longer what was seen; an empty day is null. */
  moveDinner: (week: string, from: { day: number; seen: Version }, to: { day: number; seen: Version }) =>
    request<{ from: MealPlanEntry | null; to: MealPlanEntry | null }>("/meal-plan/move", {
      method: "POST",
      body: JSON.stringify({ week, fromDay: from.day, fromMealType: "dinner", fromVersion: from.seen, toDay: to.day, toMealType: "dinner", toVersion: to.seen }),
    }),
  clearMealPlanSlot: (week: string, day: number, mealType: MealType, version?: Version) =>
    request<void>(`/meal-plan/${week}/${day}/${mealType}${seenAs(version)}`, { method: "DELETE" }),

  getShoppingList: (week: string) =>
    request<{ weekStartDate: string; items: ShoppingListItem[] }>(`/shopping-list?week=${week}`),

  getShoppingState: (week: string) => request<ShoppingState>(`/shopping-list/state?week=${week}`, { signal: AbortSignal.timeout(SHOP_WAIT) }),
  sendShopping: (week: string, household: number | null, ops: ShoppingOp[]) =>
    request<ShoppingState>(`/shopping-list/state?week=${week}`, { method: "POST", body: JSON.stringify({ household, ops }), signal: AbortSignal.timeout(SHOP_WAIT) }),

  getPantry: () =>
    request<{ names: string[] }>("/shopping-list/pantry"),
  /** Says what it should be, so that two people marking the same thing agree. */
  setPantry: (name: string, have: boolean) =>
    request<{ have: boolean }>("/shopping-list/pantry", {
      method: "PUT",
      body: JSON.stringify({ name, have }),
    }),
  clearPantry: () =>
    request<{}>("/shopping-list/pantry", { method: "DELETE" }),
  exportUrl: (week: string, format: "txt" | "csv") => `/api/shopping-list/export?week=${week}&format=${format}&lang=${currentLang()}`,

  /** 404 when the app runs without a login: there is nobody to share with. */
  household: () => request<Household>("/household"),
  /** The token is only told now; the server keeps a hash of it. */
  invite: () => request<{ id: number; token: string; expiresAt: string }>("/household/invites", { method: "POST" }),
  takeBack: (id: number) => request<void>(`/household/invites/${id}`, { method: "DELETE" }),
  /** Who an invitation is from. Changes nothing. */
  lookUp: (token: string) => request<Invitation>("/household/invites/lookup", { method: "POST", body: JSON.stringify({ token }) }),
  join: (token: string, bringRecipes: boolean) =>
    request<{ household: Household; recipesCopied: number }>("/household/join", { method: "POST", body: JSON.stringify({ token, bringRecipes }) }),
  /** `leaveBehind`: go even if some of the shared recipes don't fit in the person's own household. */
  leave: (leaveBehind: boolean) =>
    request<{ household: Household; recipesCopied: number; recipesLeftBehind: number }>("/household/leave", { method: "POST", body: JSON.stringify({ leaveBehind }) }),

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
