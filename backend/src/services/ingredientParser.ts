import type { ParsedIngredient } from "../types.js";

// Best-effort parsing of a free-text ingredient line ("2 large eggs",
// "100g plain flour", "3 dl vetemjöl") into quantity/unit/name.
//
// This is intentionally simple regex/lookup based, not a real NLP
// ingredient parser. It's used for schema.org recipeIngredient strings on
// import. It will get plenty of lines wrong or partially wrong (compound
// quantities, ranges like "2-3", size words like "large" ending up glued
// to the name, etc) - the raw text is always kept alongside so nothing is
// lost, and manual add lets a human enter quantity/unit/name directly
// instead of relying on this parser.

const UNICODE_FRACTIONS: Record<string, number> = {
  "½": 1 / 2,
  "⅓": 1 / 3,
  "⅔": 2 / 3,
  "¼": 1 / 4,
  "¾": 3 / 4,
  "⅕": 1 / 5,
  "⅖": 2 / 5,
  "⅗": 3 / 5,
  "⅘": 4 / 5,
  "⅙": 1 / 6,
  "⅚": 5 / 6,
  "⅛": 1 / 8,
  "⅜": 3 / 8,
  "⅝": 5 / 8,
  "⅞": 7 / 8,
};

// Canonicalized unit aliases. Covers metric, common Swedish recipe units
// (Arla Köket) and common English/US units (BBC Good Food). Not
// exhaustive by design.
const UNIT_ALIASES: Record<string, string> = {
  g: "g",
  gram: "g",
  grams: "g",
  gr: "g",
  kg: "kg",
  kilo: "kg",
  kilogram: "kg",
  kilograms: "kg",
  ml: "ml",
  milliliter: "ml",
  milliliters: "ml",
  millilitre: "ml",
  millilitres: "ml",
  cl: "cl",
  dl: "dl",
  l: "l",
  liter: "l",
  liters: "l",
  litre: "l",
  litres: "l",
  msk: "msk",
  matsked: "msk",
  matskedar: "msk",
  tsk: "tsk",
  tesked: "tsk",
  teskedar: "tsk",
  krm: "krm",
  kryddmått: "krm",
  st: "st",
  styck: "st",
  stycken: "st",
  port: "port",
  portion: "port",
  portioner: "port",
  burk: "burk",
  burkar: "burk",
  förp: "förp",
  förpackning: "förp",
  förpackningar: "förp",
  paket: "paket",
  klyfta: "klyfta",
  klyftor: "klyfta",
  skiva: "skiva",
  skivor: "skiva",
  knippe: "knippe",
  knippen: "knippe",
  nypa: "nypa",
  nypor: "nypa",
  cup: "cup",
  cups: "cup",
  tbsp: "tbsp",
  tbsps: "tbsp",
  tablespoon: "tbsp",
  tablespoons: "tbsp",
  tsp: "tsp",
  tsps: "tsp",
  teaspoon: "tsp",
  teaspoons: "tsp",
  oz: "oz",
  ounce: "oz",
  ounces: "oz",
  lb: "lb",
  lbs: "lb",
  pound: "lb",
  pounds: "lb",
  pint: "pint",
  pints: "pint",
  quart: "quart",
  quarts: "quart",
  clove: "clove",
  cloves: "clove",
  can: "can",
  cans: "can",
  package: "package",
  packages: "package",
  pkg: "package",
  bunch: "bunch",
  bunches: "bunch",
  slice: "slice",
  slices: "slice",
  pinch: "pinch",
  pinches: "pinch",
  dash: "dash",
};

// "färsk eller fryst lax" is with the fresh fish, and so is "ej fryst lax".
const FROZEN =
  /^(?!.*(?:\b(?:ej|inte|icke|not|never)[\s-]+|\bo|un)(?:fryst|frozen))(?!(?=.*(?:färsk|fresh))(?=.*(?:\/|\b(?:eller|el|or)\b)).*(?:fryst|frozen)).*(?:fryst|frozen)/i;

// Fresh herbs are with the vegetables, dried ones with the spices.
const DRIED_HERB =
  /^(?!.*(?:färsk|fresh)).*(?:\btorkad|\bdried\b).*(?:basil|persilj|parsley|dill|timjan|thyme|oregano|rosmarin|rosemary|salvia|\bsage\b|mynta|\bmint\b|dragon|tarragon|koriander|coriander)/;

// Pantry goods that are also cooked with: only when they are what's bought, not "ost till lasagne",
// "kyckling i öl" or "beer can chicken". The app has the same.
const BOUGHT_ITSELF =
  /^(?:(?!\b(?:till|i|med|for|in|with|to|on)\s).)*(?:lasagn[ea](?:plattor(?:na)?|platta|blad|ark| sheets?| noodles?)?|gochujang(?:pasta|sås| paste| sauce)?|\b(?:ale|beer)s?|(?:^|[\s(,/-])(?:folk|lätt|stark)?öl)(?:\s*(?:$|[,;.(/)])|\s+(?:till|i|med|for|in|with|to|on|at|of|av|utan|without|från|from|eller|or|och|and)\s)/;

// Keyword -> shopping-list category. Checked in this order; first match
// wins. Keyword based on purpose (no external ingredient database) so it
// will misclassify unusual ingredients into "Other" - documented in the
// README as a known v1 limitation.
const CATEGORY_KEYWORDS: [string, (string | RegExp)[]][] = [
  // What a food is made into decides its aisle, not what is in it: these come before the
  // foods below. "fryst mozzarella" is in the freezer, "cheddarkorv" with the sausages.
  ["Pantry", ["frystork"]],
  ["Frozen", [FROZEN]],
  ["Bakery", ["korvbröd", "hamburgerbröd", "burger bun", "potatismjöl", "potato flour"]],
  ["Meat & Fish", ["korv", "sausage"]],
  ["Pantry", ["ravioli", "tortellini", "buljong", "bouillon", /\b(?:stock|broth)\b/, "prawn cracker", "räkchips", BOUGHT_ITSELF, DRIED_HERB]],
  ["Other", ["disksvamp"]],
  ["Meat & Fish", [/\bcod\b/, "ansjovis", "anchov", /sprats?\b/]],
  // The spice rack and the jars, not the vegetables or the bread.
  ["Pantry", [
    "peppercorn", /(?:black|white|svart|vit) ?pepp[ae]r/, "allspice", "kryddpeppar", /bay lea(?:f|ves)/, "lagerblad", "paprika powder", "smoked paprika", "paprikapulver",
    /^(?!.*färsk).*(?:\bmald|\bground (?:coriander|cumin|ginger|cinnamon|cardamom))/,
    "breadcrumb", "ströbröd", "panko", /tomato (?:pur[ée]e|paste|ketchup)/, "tomatpuré", "ketchup", /(?:chopped|crushed|tinned|canned) tomatoes/, "krossade tomater",
    "coconut milk", "kokosmjölk", /\bjam\b/, /sylt\b/, "marmalad", "soy sauce", "sojasås", "fish sauce", "fisksås", "curry paste", "currypasta", "peanut butter", "jordnötssmör",
    /lentils?\b/, "linser", /chickpeas?/, "kikärt", /(?:kidney|black|white|butter|baked) beans?/, /dried .*\b(?:peas|beans)/, /torkade .*(?:ärt|bön)/,
  ]],
  ["Produce", ["green beans", "haricots", "sweet potato", "sötpotatis"]],
  [
    "Produce",
    [
      "onion", "lök", "garlic", "vitlök", "tomato", "tomat", "potato", "potatis",
      "carrot", "morot", "morötter", "apple", "äpple", "lemon", "citron", "lime", "pepper",
      "paprika", "spinach", "spenat", "lettuce", "sallad", "cucumber", "gurka",
      "broccoli", "mushroom", "svamp", "champinjon", "kantarell", "basil", "basilika", "parsley", "persilja",
      "dill", "chili", "ginger", "ingefära", "banana", "banan", "berr", "bär", " hallon ", " hallon,",
      "avocado", "zucchini", "squash", "cabbage", "kål", "leek", "purjolök",
      "celery", "selleri", "fruit", "frukt", "grönsak", "citrus", "apelsin", "orange",
      "cauliflower", "palsternack", "parsnip", "rödbet", "beetroot", "jordärtskock", "salvia", /\bsage\b/,
    ],
  ],
  [
    "Dairy",
    [
      "milk", "mjölk", "cream", "grädde", "butter", "smör", "cheese", "ost",
      "yoghurt", "yogurt", "egg", "ägg", "creme fraiche", "crème fraiche",
      "quark", "kvarg", / fil\b(?!é)/, "filmjölk", "buttermilk",
      "parmesan", "mozzarella", "cheddar", "feta", "ricotta", "halloumi",
    ],
  ],
  [
    "Meat & Fish",
    [
      "chicken", "kyckling", "beef", "nötkött", "pork", "fläsk", "bacon",
      "mince", /färs(?!k)/, "fish", "fisk", "salmon", "lax",
      "shrimp", "prawn", "räka", "räkor", "torsk", "meat", "kött", /\b(?![a-zåäö]*graham\b)[a-zåäö]*ham\b/, "hamburg", "skinka", "turkey", "kalkon",
      "lamb", "lamm", "högrev",
    ],
  ],
  // Before Bakery: "tortillabröd" stands with the cupboard goods, not with fresh bread.
  ["Pantry", ["tortilla"]],
  [
    "Bakery",
    ["bread", "bröd", "flour", "mjöl", "yeast", "jäst", "bun", "bulle", "baguette"],
  ],
  [
    "Frozen",
    ["ice cream", "glass "],
  ],
  [
    "Pantry",
    [
      "sugar", "socker", "salt", "oil", "olja", "vinegar", "vinäger", "rice",
      "ris", "pasta", "spaghetti", "tagliatelle", "penne", "macaroni", "makaron",
      "fusilli", "passata", "wine", " vin ", "stock", "buljong", "broth", "spice", "krydda", "honung",
      "honey", "tomato paste", "tomatpuré", "beans", "bönor", "lentil", "lins",
      "nut", "nöt", "almond", "mandel", "chocolate", "choklad", "vanilla",
      "vanilj", "baking powder", "bakpulver", "bicarbonate", "natron", "curry",
      "cumin", "kummin", "cinnamon", "kanel", "turmeric", "gurkmeja",
    ],
  ],
];

export function categorize(name: string): string {
  const n = ` ${name.toLowerCase()} `;
  for (const [category, keywords] of CATEGORY_KEYWORDS) {
    if (keywords.some((k) => (typeof k === "string" ? n.includes(k) : k.test(n)))) return category;
  }
  return "Other";
}

function parseQuantityToken(token: string): number | null {
  const trimmed = token.trim();
  if (UNICODE_FRACTIONS[trimmed] !== undefined) return UNICODE_FRACTIONS[trimmed];

  const mixedUnicode = trimmed.match(/^(\d+)\s*([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])$/);
  if (mixedUnicode) {
    return Number(mixedUnicode[1]) + UNICODE_FRACTIONS[mixedUnicode[2]];
  }

  const mixed = trimmed.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) {
    return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  }

  const frac = trimmed.match(/^(\d+)\/(\d+)$/);
  if (frac) {
    return Number(frac[1]) / Number(frac[2]);
  }

  const num = Number(trimmed.replace(",", "."));
  return Number.isFinite(num) ? num : null;
}

const QUANTITY_TOKEN =
  /^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?\s*[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]?|[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])\s*/;

export function parseIngredientLine(raw: string): ParsedIngredient {
  const text = raw.trim().replace(/\s+/g, " ");
  let rest = text;
  let quantity: number | null = null;

  const qtyMatch = rest.match(QUANTITY_TOKEN);
  if (qtyMatch) {
    quantity = parseQuantityToken(qtyMatch[1]);
    rest = rest.slice(qtyMatch[0].length);
  }

  // Optional range like "2-3", "2–3", "2 to 3" or "2 till 3" collapses to the first number -
  // good enough for shopping-list purposes (better to have slightly too
  // much than too little).
  const rangeMatch = rest.match(/^(?:[-–]|to|till)\s*\d+(?:[.,]\d+)?\s*/);
  if (quantity !== null && rangeMatch) {
    rest = rest.slice(rangeMatch[0].length);
  }

  let unit: string | null = null;
  if (quantity !== null) {
    const unitMatch = rest.match(/^([a-zA-ZåäöÅÄÖ]+)\.?(\s+|$)/);
    if (unitMatch) {
      const token = unitMatch[1].toLowerCase();
      // hasOwn: "constructor" is a property of every object, and not a unit.
      if (Object.hasOwn(UNIT_ALIASES, token)) {
        unit = UNIT_ALIASES[token];
        rest = rest.slice(unitMatch[0].length);
      }
    }
  }

  const name = rest.trim() || text;
  return {
    rawText: text,
    quantity,
    unit,
    name,
    category: categorize(name),
  };
}

/**
 * Normalizes a name for shopping-list grouping/matching purposes: lowercase,
 * drop parenthetical asides ("onion (chopped)" -> "onion"), collapse
 * whitespace, and fold a crude English plural back to a singular so
 * "onion"/"onions" and "tomato"/"tomatoes" match.
 *
 * Deliberately crude - see README "Known limitations". It is not a stemmer:
 * it handles the common plural endings without a dictionary, and it leaves
 * words that merely end in "s" (asparagus, hummus, couscous) intact rather
 * than chopping a letter off them. Irregular plurals ("anchovy") and words
 * that look plural but aren't ("cookies" -> "cooky") can still miss.
 */
export function normalizeIngredientName(name: string): string {
  let n = name.toLowerCase().trim();
  n = n.replace(/\([^)]*\)/g, " ");
  n = n.replace(/[.,;:]+$/, "");
  n = n.replace(/\s+/g, " ").trim();
  return singularize(n);
}

function singularize(word: string): string {
  if (word.length <= 3) return word;
  // Words that are singular as written but end in "s"-like letters.
  if (/(?:ss|us|is)$/.test(word)) return word;
  // berries -> berry, anchovies -> anchovy.
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  // boxes -> box, dishes -> dish, tomatoes -> tomato.
  if (/(?:ses|xes|zes|ches|shes|oes)$/.test(word)) return word.slice(0, -2);
  // onions -> onion, eggs -> egg.
  if (word.endsWith("s")) return word.slice(0, -1);
  return word;
}
