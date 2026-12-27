import type { Texts } from "./en";

/** Every text the app writes, in Swedish. See `en.ts`. */
const antal = (n: number, ett: string, flera: string) => `${n} ${n === 1 ? ett : flera}`;

export const sv: Texts = {
  language: { label: "Språk" },
  account: {
    settings: "Inställningar",
    together: (names) => `Du planerar tillsammans med ${names}.`,
    alone: "Recepten, veckorna och skafferiet hör bara till ditt konto.",
    householdFailed: "Hushållet kan inte visas just nu.",
    noSignIn: "Här finns ingen inloggning: alla som når sidan delar samma recept och vecka.",
    appearance: "Utseende",
    themes: { auto: "Som enheten", light: "Ljust", dark: "Mörkt" },
    privacy: "Så hanteras dina uppgifter",
    signOut: "Logga ut",
    signOutFailed: "Det gick inte att logga ut. Försök igen.",
    unsaved: "Receptet du inte har sparat försvinner",
    delete: "Ta bort mitt konto",
    deleteSure: "Ta bort ditt konto?",
    deleteShared: (names) =>
      `Du lämnar hushållet. Recepten, veckorna och skafferiet som ni delar blir kvar hos ${names}. Det du hade själv innan du gick med tas bort. Det går inte att ångra.`,
    deleteAlone: "Dina recept, veckor och det du har markerat i skafferiet tas bort. Det går inte att ångra.",
    deleteAll: "Ta bort allt",
    deleteFailed: "Det gick inte att ta bort kontot. Försök igen.",
    keep: "Behåll det",
  },
  count: {
    ingredients: (n) => antal(n, "ingrediens", "ingredienser"),
    servings: (n) => antal(n, "portion", "portioner"),
    recipes: (n) => `${n} recept`,
  },
};
