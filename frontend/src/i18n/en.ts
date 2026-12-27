/**
 * Every text the app writes, in English. `sv.ts` has the same in Swedish, and
 * the type check fails if one of them lacks a text the other has. A text with
 * something in it is a function, so each language can put it where it belongs.
 */
const people = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const en = {
  language: { label: "Language" },
  account: {
    settings: "Settings",
    together: (names: string) => `You plan together with ${names}.`,
    alone: "Your recipes, weeks and pantry belong to your account alone.",
    householdFailed: "Your household can’t be shown right now.",
    noSignIn: "No sign-in here: everyone who can reach this page shares the same recipes and week.",
    appearance: "Appearance",
    themes: { auto: "Like the device", light: "Light", dark: "Dark" },
    privacy: "How your data is handled",
    signOut: "Sign out",
    signOutFailed: "Sign out failed, please try again.",
    unsaved: "Your unsaved recipe is thrown away",
    delete: "Delete my account",
    deleteSure: "Delete your account?",
    deleteShared: (names: string) =>
      `You leave the household. The recipes, weeks and pantry you share stay with ${names}. If you had something of your own before you joined, it is removed. This cannot be undone.`,
    deleteAlone: "This removes your recipes, meal plans and pantry marks, and cannot be undone.",
    deleteAll: "Delete everything",
    deleteFailed: "Could not delete the account. Please try again.",
    keep: "Keep it",
  },
  count: {
    ingredients: (n: number) => people(n, "ingredient", "ingredients"),
    servings: (n: number) => people(n, "serving", "servings"),
    recipes: (n: number) => people(n, "recipe", "recipes"),
  },
};

export type Texts = typeof en;
