import type { NextFunction, Request, Response } from "express";

/**
 * What the server tells people, in both languages. The code speaks English, through
 * say(), and an answer is put into Swedish on its way out (see speakTheirLanguage):
 * most messages come from code that knows nothing of the request, some of it in a
 * process of its own. A message missing here fails the type check.
 *
 * Messages only a faulty client can cause, such as "week must be a date", are for
 * developers and are written as they are. In Swedish they become one of BY_STATUS.
 */
const SWEDISH = {
  // Signing in, and requests in general
  Unauthorized: "Du är inte inloggad.",
  "Not signed in": "Du är inte inloggad.",
  "Internal server error": "Något gick fel på servern. Försök igen om en stund.",
  "Request body too large": "Det där är för mycket att skicka på en gång.",
  "Too many requests": "Det blev för många försök. Vänta en stund och försök igen.",
  "Too many requests at once - try again in a moment.": "Det blev för mycket på en gång. Försök igen om en stund.",
  "The server is busy right now. Please try again in a moment.": "Servern har mycket att göra just nu. Försök igen om en stund.",

  // Households
  "Households need a login.": "Hushåll kräver att man är inloggad.",
  "This household is full.": "Hushållet är fullt.",
  "There are too many open invitations. Take one back first.": "Det finns för många öppna inbjudningar. Ta tillbaka en först.",
  "This invitation is no longer valid. Ask for a new link.": "Inbjudan gäller inte längre. Be om en ny länk.",
  "Invitation not found": "Inbjudan finns inte längre.",
  "You are already in this household.": "Du är redan med i hushållet.",
  "You already share a household. Leave it first, then open the link again.": "Du delar redan ett hushåll. Lämna det först och öppna sedan länken igen.",
  "The shared household has no room for all your recipes.": "Alla dina recept får inte plats i det delade hushållet.",
  "There is nobody else in your household.": "Du är ensam i ditt hushåll.",
  "Your own household has no room for all the recipes.": "Alla recept får inte plats i ditt eget hushåll.",

  // Recipes
  "Recipe not found": "Receptet finns inte längre.",
  "Someone changed this recipe while you had it open.": "Någon ändrade receptet medan du hade det öppet.",
  "Recipe limit reached - delete some recipes to add more.": "Du har så många recept som får plats. Ta bort några för att lägga till fler.",
  "Recipe storage is full - delete some recipes to free space.": "Det finns ingen plats kvar för fler recept. Ta bort några först.",
  "A recipe can serve {max} at most.": "Ett recept kan vara för högst {max} personer.",
  "Recipe has too many ingredients (maximum {max}).": "Receptet har för många ingredienser (högst {max}).",
  "title is required": "Receptet behöver ett namn.",
  "at least one ingredient is required": "Receptet behöver minst en ingrediens.",
  "each ingredient needs a name": "Varje ingrediens behöver ett namn.",
  "sourceUrl must be a web address": "Länken till receptet måste vara en webbadress.",
  "{label} is too long (maximum {max} characters).": "{label} är för lång text (högst {max} tecken).",
  "{label} are too long (maximum {max} characters).": "{label} är för lång text (högst {max} tecken).",
  "{label}: remove the invalid character (NUL).": "{label}: ta bort det ogiltiga tecknet (NUL).",
  "Recipe title": "Receptets namn",
  "Ingredient name": "Ingrediensens namn",
  "Ingredient unit": "Ingrediensens enhet",
  "Ingredient text": "Ingrediensen",
  Instructions: "Beskrivningen",
  "Recipe source URL": "Länken till receptet",
  "Recipe source name": "Namnet på receptets källa",
  Note: "Anteckningen",

  // Recipes from a link or a copied text
  'Open the recipe in your own browser, copy it, and paste it under "Paste a copied recipe".':
    "Öppna receptet i din egen webbläsare, kopiera det och klistra in texten här i stället.",
  "Paste the recipe first.": "Klistra in receptet först.",
  "Only http/https URLs are supported.": "Länken måste börja med http eller https.",
  "That doesn't look like a valid URL.": "Det där ser inte ut som en länk.",
  "That URL points at a private or internal network address, which this importer won't fetch.":
    "Länken går till en adress i ett privat nät, och sådana hämtas inte.",
  "That page is too large to import (the importer only reads pages up to 2 MB).": "Sidan är för stor för att hämtas (högst 2 MB).",
  "{site} doesn't let this app fetch its recipes.": "{site} låter inte appen hämta recept.",
  "Import only supports links from {hosts}, not {site}.": "Det går bara att hämta från {hosts}, inte från {site}.",
  "Could not look up that URL's host. Check the link and try again.": "Webbplatsen gick inte att hitta. Kontrollera länken och försök igen.",
  "That site refused to let this app fetch the page (HTTP {status}).": "Webbplatsen låter inte appen hämta sidan (HTTP {status}).",
  "Could not fetch that page (HTTP {status}). The link may be old, or the site may have a problem.":
    "Sidan gick inte att hämta (HTTP {status}). Länken kan vara gammal, eller så har webbplatsen problem.",
  "That URL redirected without a destination.": "Länken skickade vidare utan att säga vart.",
  "That URL redirected to something that isn't a valid link.": "Länken skickade vidare till något som inte är en länk.",
  "That URL redirected too many times. Try the final link.": "Länken skickade vidare för många gånger. Prova länken till själva receptet.",
  "Could not reach that URL. Check the link, or try again later.": "Sidan gick inte att nå. Kontrollera länken eller försök igen senare.",
  "That page took too long to respond. Try again later. Or:": "Det tog för lång tid att hämta sidan. Försök igen senare, eller gör så här:",
  "That page is too complicated to import. Try adding the recipe manually instead.":
    "Sidan är för krånglig att läsa. Skriv in receptet själv i stället.",
  "Many recipes are being imported right now. Please try again in a minute.": "Många recept hämtas just nu. Försök igen om en minut.",
  "You already have {max} imports under way. Wait for one to finish, then try again.":
    "Du hämtar redan {max} recept. Vänta tills ett är klart och försök igen.",
  "Could not find recipe data (schema.org/Recipe structured data) on that page. This site may not publish it, or the page may not actually be a single recipe.":
    "Det gick inte att hitta något recept på sidan. Webbplatsen kanske inte visar det för andra, eller så är sidan inte ett enda recept.",
  "Found a recipe on that page, but it has no ingredient list we could read.": "Det finns ett recept på sidan, men ingredienserna gick inte att läsa.",
  "Could not find a list of ingredients in that text. Copy the whole recipe, from its title to the end of the method, and paste it again, or type the recipe into the form.":
    "Det gick inte att hitta några ingredienser i texten. Kopiera hela receptet, från namnet till sista steget, och klistra in det igen. Eller skriv in det själv.",
  "That is only a link. Open it in your browser, copy the recipe text on the page, and paste that here.":
    "Det där är bara en länk. Öppna den i webbläsaren, kopiera texten på sidan och klistra in den här.",
  "That page source has no recipe in it that can be read. Copy the text you see on the page instead.":
    "Det finns inget läsbart recept i sidans källkod. Kopiera texten du ser på sidan i stället.",

  // Pictures
  "Picture not found": "Bilden finns inte längre.",
  "The upload was cut off.": "Bilden kom inte fram. Försök igen.",
  "Use a JPEG, PNG or WebP picture.": "Använd en bild i JPEG, PNG eller WebP.",
  "HEIC and AVIF pictures can't be read here yet.": "Bilder i HEIC och AVIF går inte att läsa här än.",
  "A credit must be a site and the https address of its page.": "En källa ska vara en webbplats och https-adressen till sidan.",
  "That picture is too large (maximum {max} MB).": "Bilden är för stor (högst {max} MB).",
  "That picture has too many pixels. Try a smaller copy.": "Bilden har för många bildpunkter. Prova en mindre kopia.",
  "That picture can't be read. It may be damaged.": "Bilden går inte att läsa. Den kan vara skadad.",
  "That picture is too detailed to store. Try a smaller copy.": "Bilden är för detaljrik för att sparas. Prova en mindre kopia.",
  "That picture is too complicated to read. Try another one, or a smaller copy.": "Bilden är för krånglig att läsa. Prova en annan, eller en mindre kopia.",
  "Many pictures are being added right now. Please try again in a minute.": "Många bilder läggs till just nu. Försök igen om en minut.",
  "You already have {max} pictures under way. Wait for one to finish, then try again.":
    "Du lägger redan till {max} bilder. Vänta tills en är klar och försök igen.",
  "Your picture storage is full. Remove some pictures to add more.": "Det finns ingen plats kvar för fler bilder. Ta bort några först.",
  "This server has no room for more pictures.": "Servern har ingen plats för fler bilder.",

  // The week and the shopping list
  "Someone changed this day while you had it open.": "Någon ändrade dagen medan du hade den öppen.",
  "A dinner can be for {max} at most.": "En middag kan vara för högst {max} personer.",
  "recipeId does not exist": "Receptet finns inte längre.",
  "Meal plan limit reached - clear some slots to add more.": "Det finns ingen plats kvar i planeringen. Ta bort några måltider först.",
  "The shopping list is full. Remove something first.": "Inköpslistan är full. Ta bort något först.",
  "That week is too long ago to change.": "Den veckan ligger för långt tillbaka för att ändras.",
  "These changes were made in another household.": "Ändringarna gjordes i ett annat hushåll.",
  "Pantry limit reached - clear your marks to add more.": "Det finns ingen plats för fler varor hemma. Ta bort några först.",
} as const;

export type Message = keyof typeof SWEDISH;
type Values = Record<string, string | number>;

const fill = (text: string, values: Values) => text.replace(/\{(\w+)\}/g, (whole, name: string) => String(values[name] ?? whole));

/** A message people see, in English. */
export const say = (message: Message, values: Values = {}): string => fill(message, values);

/** Said in Swedish about a message that isn't in the list, by the answer's status. */
const BY_STATUS: Record<number, string> = {
  401: SWEDISH.Unauthorized,
  404: "Det finns inte längre.",
  409: "Någon annan hann före. Ladda om sidan och försök igen.",
  413: SWEDISH["Request body too large"],
  429: SWEDISH["Too many requests"],
};
const byStatus = (status: number) =>
  BY_STATUS[status] ?? (status >= 500 ? SWEDISH["Internal server error"] : "Servern förstod inte det där. Ladda om sidan och försök igen.");

// The longest first, so that a message isn't taken for a shorter one it begins with.
const READ = Object.entries(SWEDISH)
  .sort(([a], [b]) => b.length - a.length)
  .map(([english, swedish]) => {
    const names = [...english.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    const pattern = english.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w+\}/g, "(.{1,300}?)");
    return { names, swedish: swedish as string, pattern: new RegExp(`^${pattern}(?: |$)`) };
  });

/** An English message in Swedish, or null for one that isn't in the list. It may be several in a row. */
export function inSwedish(message: string): string | null {
  const said: string[] = [];
  for (let rest = message.trim(); rest; ) {
    const known = READ.flatMap((entry) => {
      const match = entry.pattern.exec(rest);
      return match ? [{ ...entry, match }] : [];
    })[0];
    if (!known) return null;
    const values = Object.fromEntries(
      known.names.map((name, i) => [name, (SWEDISH as Record<string, string>)[known.match[i + 1]] ?? known.match[i + 1]]),
    );
    said.push(fill(known.swedish, values));
    rest = rest.slice(known.match[0].length);
  }
  return said.length ? said.join(" ") : null;
}

export type Lang = "sv" | "en";

/** The language to answer in: `lang` in the URL for a plain link, or the one the app asks for. */
export const langOf = (req: Request): Lang => {
  const asked = req.query.lang;
  if (asked === "sv" || asked === "en") return asked;
  return req.acceptsLanguages("en", "sv") === "sv" ? "sv" : "en";
};

/** Puts the message of a refusal into the language of whoever asked. */
export function speakTheirLanguage(req: Request, res: Response, next: NextFunction): void {
  const send = res.json.bind(res);
  res.json = (body: unknown) => {
    const error = (body as { error?: unknown } | null)?.error;
    if (res.statusCode < 400 || typeof error !== "string") return send(body);
    res.vary("Accept-Language");
    if (langOf(req) === "en") return send(body);
    return send({ ...(body as object), error: inSwedish(error) ?? byStatus(res.statusCode) });
  };
  next();
}
