/** Swedish recipe text is marked as Swedish, so it is hyphenated and read aloud right. */
export const langOf = (text: string): "sv" | "en" =>
  /[åäö]|\b(?:med|och|på|till|i ugn)\b/i.test(text) ? "sv" : "en";

export const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** As many as a recipe can be for: the same limit as the server's. */
export const MOST_SERVINGS = 999;

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const UNIT = "sek(?:und|under)?|sec(?:onds?|s)?|min(?:ut|uter|utes?|s)?|tim(?:me|mar)?|h(?:ours?|rs?)?|grader|degrees|°C?|[kmh]?g|[dcm]?l|msk|tsk|krm|tbsp|tsp|cups?|oz|lbs?|[cm]m";
const BEFORE_UNIT = new RegExp(`([\\d½⅓⅔¼¾⅛]) (?=(?:${UNIT})(?![a-zåäö]))`, "gi");

/** A number and its unit stay on one line: "18 minuter", "2 dl". The text keeps its length. */
export const keepUnits = (text: string) => text.replace(BEFORE_UNIT, "$1\u00a0");

/** The steps of a recipe: one per line, without numbers someone typed. */
export const stepsOf = (instructions: string): string[] =>
  instructions
    .split(/\n+/)
    .map((line) => line.replace(/^\s*(?:step|steg)?\s*\d{1,2}\s*[.):]\s+/i, "").trim())
    .filter((line) => line.length > 1);

/** Lines a copied page leaves after the method: comments, share buttons, other recipes. */
const PAGE_LEFTOVER =
  /^(?:comments?|kommentar(?:er)?|recensioner|reviews?|questions|skriv ut|print|dela\b|share|spara|save recipe|betygs?|rate|rating|relaterade|related|fler recept|more recipes|you may also|du kanske också|tips? från|logga in|sign in|nyhetsbrev|newsletter|annons|advert|follow us|följ oss)/i;

export function splitLeftovers(instructions: string): { method: string; leftOut: string } {
  const lines = instructions.split("\n");
  const from = lines.findIndex((line, i) => i > 0 && PAGE_LEFTOVER.test(line.trim()));
  if (from < 0) return { method: instructions, leftOut: "" };
  return { method: lines.slice(0, from).join("\n").trim(), leftOut: lines.slice(from).join("\n").trim() };
}
