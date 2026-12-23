import { parseIngredientLine } from "./ingredientParser.js";
import { cut, ingredientOf, parseRecipePage, RecipeImportError, type PageRecipe } from "./recipePage.js";
import { RECIPE_LIMITS } from "./recipeSize.js";

// Reads a recipe out of what a person copied from a page in their own browser: the
// text they see (Swedish or English), or the page's source or JSON-LD. The result is
// a draft they check in the form; nothing here is saved.
//
// The text is untrusted and up to the size of a request body. It is read line by
// line, each line a fixed number of times, and only short lines meet the patterns.
// Like a fetched page, it is read in the import process (see importProcess.ts).

export interface RecipeDraft extends Omit<PageRecipe, "servings" | "pictureUrl"> {
  /** null when the text doesn't say. */
  servings: number | null;
  /** Lines among the ingredients that weren't taken for one, so the person can check. */
  leftOut: string[];
}

const NO_INGREDIENTS_MESSAGE =
  "Could not find a list of ingredients in that text. Copy the whole recipe, from its title to the end of the " +
  "method, and paste it again, or type the recipe into the form.";
const ONLY_A_LINK_MESSAGE =
  "That is only a link. Open it in your browser, copy the recipe text on the page, and paste that here.";
const SOURCE_WITHOUT_RECIPE_MESSAGE =
  "That page source has no recipe in it that can be read. Copy the text you see on the page instead.";

const HEADING_MAX = 80; // no heading, button or servings line is longer
const LEFT_OUT_MAX = 20;

const INGREDIENTS =
  /^(?:ingredienser|ingredients|(?:det här|detta) behöver du|you(?:'|’)?ll need|you will need|what you(?:'|’)?ll need)(?:\s*[(:,–-]?\s*(?:(?:för|till|for|serves|makes|ca)\s+)?\d+[^.]{0,30})?\s*[:)]*$/i;
const METHOD =
  /^(?:gör så här|så här gör du|så gör du|tillagning|tillagningssätt|instruktioner|method|directions|instructions|preparation|cooking instructions|how to make(?: it)?|steps)\s*:?$/i;
// What follows a recipe on a page: comments, nutrition, other recipes.
const END =
  /^(?:tips(?: från .*| & .*)?|recipe tips?|notes|(?:kommentarer|comments|recensioner|reviews)|näring(?:svärde|sinnehåll)?(?: per .*)?|nutrition(?:al)?(?: (?:facts|information|info|per .*))?|har du lagat receptet\??|vad tyckte du(?: om receptet)?\??|(?:testa )?(?:liknande|fler|relaterade) recept.*|(?:related|similar|more) recipes.*|you (?:may|might) also (?:like|enjoy).*|goes well with|overall rating|rate this recipe|sidfot|footer)\s*(?:\(?\d+\)?)?\s*[:!]?$/i;
const STEP_LABEL = /^(?:(?:steg|step)\s*)?\d{1,2}\s*[.):]?$/i;
const NUMBERED_STEP = /^\d{1,2}[.)]\s+(?=\D)/;
const TIMER = /^(?:\d{1,2}:\d{2}(?::\d{2})?|start(?:a)? timer|(?:markera som|mark as) \S+)$/i;
const BUTTON =
  /inköpslista|shopping list|^(?:läs mer|read more|lägg till|add to|logga in|log in|sign in|sign up|prenumerera|subscribe|spara|save|skriv ut|print|dela|share|handla|köp|buy|annons|reklam|advertisement|jump to|hoppa till|metric|imperial|us customary|cook mode|visa (?:mer|fler)|show more)(?:\s|$)|(?:\s|-)app(?:en)?$/i;
const SERVINGS = /(\d{1,3})(?:\s*[-–]\s*\d{1,3})?\s*(?:port(?:ion(?:er|s)?)?|pers(?:on(?:er|s)?)?|servings?|people)(?![a-zåäö])/i;
const SERVINGS_AFTER = /(?:^|\s)(?:serves|servings|portioner|portions|yields?|makes)\s*:?\s*(\d{1,3})(?!\d)/i;
// "2", "2 dl", "1/2 tsk": an amount copied apart from its ingredient.
const AMOUNT_ONLY = /^[\d½⅓⅔¼¾⅛⅜⅝⅞][\d\s.,/½⅓⅔¼¾⅛⅜⅝⅞–-]{0,12}(?:[a-zåäö]{1,5}\.?)?$/i;
const RATING_OR_TIME = /betyg|rating|kommentar|comment|\d+\s*(?:min|h\b|tim|hour|hr|ingred)|^\W*\d/i;
// Written without an amount and with a capital, these are still ingredients.
const STAPLES = /^(?:salt|(?:svart|vit)?peppar|(?:black |white )?pepper|smör|butter|(?:oliv)?olja|(?:olive )?oil|vatten|water|socker|sugar|mjöl|flour)(?:\s|$)/i;

const short = (line: string) => line.length <= HEADING_MAX;
const is = (pattern: RegExp, line: string) => short(line) && pattern.test(line);

/** The text's lines, without bullets, checkboxes, odd spaces and empty lines. */
function linesOf(text: string): string[] {
  const lines: string[] = [];
  for (const raw of text.split(/\r\n|[\n\r\u2028\u2029]/)) {
    let line = raw.replace(/[\u200B-\u200D\u2060\uFEFF\u00AD\0]/g, "").trim();
    // A table row: the amount may come after the name.
    const tab = line.lastIndexOf("\t");
    const last = tab < 0 ? "" : line.slice(tab + 1).trim();
    if (last && AMOUNT_ONLY.test(last)) line = `${last} ${line.slice(0, tab)}`;
    line = line
      .replace(/\s+/g, " ")
      .replace(/^(?:[•·●○◦▪▫■□▢☐☑✓✔*+−–-]\s*)+/, "")
      .trim();
    if (/[\p{L}\p{N}]/u.test(line)) lines.push(line);
  }
  return lines;
}

const hasAmount = (line: string) => parseIngredientLine(line).quantity !== null;
const isStep = (line: string) => NUMBERED_STEP.test(line) || /^(?:steg|step) \d/i.test(line);
const isProse = (line: string) => line.length > 60 && /[.!]\)?$/.test(line);

type Kind = "ingredients" | "method" | "other";
interface Section {
  kind: Kind;
  /** The heading's own line number, and the lines after it up to `end`. */
  start: number;
  end: number;
}

/** The text cut at its headings. A page can repeat one, as a tab or a link to it. */
function sectionsOf(lines: string[]): Section[] {
  const sections: Section[] = [];
  lines.forEach((line, i) => {
    const kind = is(INGREDIENTS, line) ? "ingredients" : is(METHOD, line) ? "method" : is(END, line) ? "other" : null;
    if (!kind) return;
    if (sections.length > 0) sections[sections.length - 1].end = i;
    sections.push({ kind, start: i, end: lines.length });
  });
  return sections;
}

/** The section with the highest score; the first of equals, none at zero. */
function best(sections: Section[], score: (section: Section) => number): Section | undefined {
  let found: Section | undefined;
  let highest = 0;
  for (const section of sections) {
    const value = score(section);
    if (value > highest) [found, highest] = [section, value];
  }
  return found;
}

/** Where the recipe's parts are: line numbers, each end exclusive. */
interface Layout {
  ingredients: [from: number, to: number];
  method: [from: number, to: number];
}

function layoutOf(lines: string[]): Layout | null {
  const sections = sectionsOf(lines);
  const amounts = lines.map((line) => (!isStep(line) && hasAmount(line) ? 1 : 0));
  const list = best(
    sections.filter(({ kind }) => kind === "ingredients"),
    ({ start, end }) => amounts.slice(start + 1, end).reduce<number>((sum, n) => sum + n, 0),
  );
  let from: number;
  let to: number;
  if (list) {
    from = list.start + 1;
    to = list.end;
  } else {
    // Only a part was copied: the list starts at its first "2 dl ...".
    from = lines.findIndex((line, i) => amounts[i] === 1 && parseIngredientLine(line).unit !== null && !is(SERVINGS, line));
    if (from < 0) return null;
    to = sections.find(({ start }) => start > from)?.start ?? lines.length;
  }
  const length = ({ start, end }: Section) => lines.slice(start + 1, end).reduce((sum, line) => sum + line.length, 0);
  const methods = sections.filter(({ kind }) => kind === "method");
  const method = best(methods.filter(({ start }) => start >= to), length) ?? best(methods, length);
  if (method) return { ingredients: [from, to], method: [method.start + 1, method.end] };
  // No heading for the method: it begins at the first line that reads like a step.
  const step = lines.findIndex((line, i) => i > from && i < to && (isStep(line) || (isProse(line) && !amounts[i])));
  const split = step < 0 ? to : step;
  return { ingredients: [from, split], method: [split, to] };
}

/** Puts "2 dl" on a line of its own together with the ingredient after it. */
function joinAmounts(lines: string[]): string[] {
  const joined: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const next = lines[i + 1];
    if (next !== undefined && AMOUNT_ONLY.test(lines[i]) && !hasAmount(next)) {
      joined.push(`${lines[i]} ${next}`);
      i++;
    } else {
      joined.push(lines[i]);
    }
  }
  return joined;
}

/** "Mos" or "For the sauce:", above the ingredients of one part of the dish. */
function isPartHeading(line: string, next: string | undefined): boolean {
  if (hasAmount(line)) return false;
  if (line.endsWith(":") || /^(?:för|till|for|to serve)(?:\s|$)/i.test(line)) return true;
  return (
    next !== undefined &&
    hasAmount(next) &&
    line.length <= 40 &&
    /^\p{Lu}/u.test(line) &&
    !/[,(]/.test(line) &&
    !STAPLES.test(line)
  );
}

function sortIngredients(lines: string[]): { kept: string[]; leftOut: string[] } {
  const kept: string[] = [];
  const leftOut = new Set<string>();
  const joined = joinAmounts(lines);
  joined.forEach((line, i) => {
    if (STEP_LABEL.test(line) || (is(SERVINGS, line) && !/\sà\s/.test(line)) || is(SERVINGS_AFTER, line)) return;
    if (is(BUTTON, line) && !hasAmount(line)) return;
    const skip = isPartHeading(line, joined[i + 1]) || (isProse(line) && !hasAmount(line));
    if (skip || kept.length >= RECIPE_LIMITS.ingredientCountMax) leftOut.add(cut(line, HEADING_MAX));
    else kept.push(line);
  });
  return { kept, leftOut: [...leftOut].slice(0, LEFT_OUT_MAX) };
}

function servingsIn(lines: string[]): number | null {
  for (const line of lines) {
    if (!short(line)) continue;
    const servings = Number((SERVINGS.exec(line) ?? SERVINGS_AFTER.exec(line))?.[1] ?? 0);
    if (servings > 0) return servings;
  }
  return null;
}

/**
 * The title, from the lines above the ingredients; "" rather than a wild guess.
 * On a whole page it is usually there twice (in the breadcrumbs and as the
 * heading), or stands right above the introduction.
 */
function titleIn(above: string[]): string {
  const fits = (line: string) =>
    line.length >= 3 && line.length <= 150 && !/[.:]$/.test(line) && !is(BUTTON, line) &&
    !RATING_OR_TIME.test(line) && !is(SERVINGS, line) && !is(SERVINGS_AFTER, line);
  if (above.length <= 8) return above.find(fits) ?? "";
  const seen = new Set<string>();
  let twice = "";
  for (const line of above) {
    if (seen.has(line) && line.length > twice.length && line.includes(" ") && fits(line)) twice = line;
    seen.add(line);
  }
  if (twice) return twice;
  const intro = above.findIndex(isProse);
  return intro > 0 ? (above.slice(Math.max(0, intro - 6), intro).reverse().find(fits) ?? "") : "";
}

function methodOf(lines: string[]): string {
  const steps = lines
    .filter((line) => !STEP_LABEL.test(line) && !is(TIMER, line) && !is(BUTTON, line))
    .map((line) => line.replace(NUMBERED_STEP, ""));
  return cut(steps.join("\n"), RECIPE_LIMITS.instructionsMax);
}

function parseVisibleText(text: string): RecipeDraft {
  const lines = linesOf(text);
  const layout = layoutOf(lines);
  if (!layout) throw new RecipeImportError(NO_INGREDIENTS_MESSAGE);
  const [from, to] = layout.ingredients;
  const { kept, leftOut } = sortIngredients(lines.slice(from, to));
  if (kept.length === 0) throw new RecipeImportError(NO_INGREDIENTS_MESSAGE);
  const read = kept.map(ingredientOf);
  // The heading itself can say it too: "Ingredienser (4 portioner)".
  const above = lines.slice(0, from);
  const heading = above.length > 0 && is(INGREDIENTS, above[above.length - 1]) ? above.pop()! : "";
  return {
    title: titleIn(above),
    servings:
      servingsIn([heading, ...lines.slice(from, to)]) ??
      servingsIn(above.slice(-30).reverse()) ??
      (Number(/\d+/.exec(heading)?.[0] ?? 0) || null),
    instructions: methodOf(lines.slice(...layout.method)),
    ingredients: read.map(({ ingredient }) => ingredient),
    shortenedIngredients: read.filter(({ shortened }) => shortened).length,
    leftOut,
  };
}

/** A draft of the recipe in `pasted`. Throws a RecipeImportError without one. */
export function parsePastedRecipe(pasted: string): RecipeDraft {
  const text = pasted.trim();
  if (/^https?:\/\/\S+$/i.test(text)) throw new RecipeImportError(ONLY_A_LINK_MESSAGE);
  const isJson = /^[[{]/.test(text) && text.includes('"@type"');
  const isSource = /<(?:script|html|head|body|div)[\s>]/i.test(text);
  if (!isJson && !isSource) return parseVisibleText(text);
  // "<\/" means the same in JSON, and can't end the script early.
  const page = isJson ? `<script type="application/ld+json">${text.replaceAll("</", "<\\/")}</script>` : text;
  try {
    const { pictureUrl: _pictureUrl, ...recipe } = parseRecipePage(page);
    return { ...recipe, leftOut: [] };
  } catch (err) {
    // Found but too long, say: its own message is the better one.
    if (!(err instanceof RecipeImportError) || err.status !== 422) throw err;
    throw new RecipeImportError(SOURCE_WITHOUT_RECIPE_MESSAGE);
  }
}
