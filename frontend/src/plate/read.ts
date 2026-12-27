import type { PieceName } from "./pieces";

/** What is served on what: a plate drawn from a recipe's own words. */
export interface Serving {
  vessel: "plate" | "bowl" | "pan" | "dish";
  base: "none" | "liquid" | "pasta" | "pancakes" | "tacos" | "pie" | "mash";
  /** The liquid's or the sauce's colour. */
  tone: string;
  /** Whether the first heap lies in that sauce on a plate. */
  saucy: boolean;
  /** Whether noodles lie in the soup. */
  noodles: boolean;
  /** The food, most important first. */
  food: PieceName[];
  /** Laid on top, a few pieces only. */
  garnish: PieceName[];
  ground: Ground;
  /** The main thing can't be drawn, and the rest without it would be a nearly empty plate. */
  missing: boolean;
}

export const GROUNDS = ["butter", "sky", "pea", "salmon", "lilac", "tomato", "mint", "linen"] as const;
export type Ground = (typeof GROUNDS)[number];

/** Names that hold the word for another food, put in words that FOOD reads right. */
const PLAIN: [RegExp, string][] = [
  [/(?:nöt|bland|fläsk|lamm|kalv|kött|kyckling|vego|soja)färs(?=$|[^a-zåäö])|(?:beef|pork|lamb|veal|chicken|turkey|meat) mince|minced? (?:beef|pork|lamb|veal|chicken|turkey|meat)|ground (?:beef|pork|lamb|veal|chicken|turkey|meat)/g, "mince"],
  [/sötpotatis|sweet potato(?:es)?/g, "pumpa"],
  [/bifftomat/g, "tomat"],
  [/lammkotlett(?:er)?|lamb chops?/g, "kotlett"],
  [/(halloumi|paneer|tofu)(?:ost| cheese)/g, "$1"],
  [/lemon wedges/g, "lemon"],
  [/lemon potatoes/g, "citronpotatis"],
  // Not on the plate as olives, tomatoes or berries.
  [/olive oil|tomato (?:pur[ée]e|paste|ketchup)|allspice berr(?:y|ies)/g, ""],
  // Potatoes, which the name doesn't say either.
  [/bubble and squeak/g, "potatis"],
  // Eggs in tomato sauce, which the name doesn't say.
  [/shakshuka/g, "ägg"],
  [/bläckfisk|tonfisk|fiskpinn\w*|fish ?(?:fingers?|cakes?)/g, ""],
];
const plainly = (name: string) => PLAIN.reduce((text, [words, plain]) => text.replace(words, plain), without(name.toLowerCase(), STOCKS));

// A word starts with START, whose match is kept, and not with a lookbehind: Safari before 16.4 can't
// read one, and then the whole app fails to open.
const START = "(^|[^a-zåäöé])";
const EDGE = "(?![a-zåäöé])";
const ANIMAL =
  "kalv|ank|and|gås|vilt|hummer|skaldjurs?|kräft|räk|mussel|krabb|höns|kyckling|kalkon|fisk|ox|nöt|kött|lamm|fläsk|skink|bacon|veal|duck|goose|game|venison|lobster|crab|shellfish|seafood|mussel|shrimp|prawn|fish|chicken|turkey|poultry|beef|pork|ham(?: hock| bone)?|meat|lamb";
const STOCK =
  "fond(?!ue)[a-zåäö]*|buljong[a-zåäö]*|spad|sky|fett|flott|ister|talg|(?:bone )?broth|stock|bouillon|consommé|consomme|demi[- ]glace|jus|gravy|fat|drippings?|lard|tallow|suet";
/** Only taste, whatever it is made from: "kalvfond", "veal or chicken stock", "fond (kalv)". */
const STOCKS: RegExp[] = [
  new RegExp(`${START}(?:(?:${ANIMAL})(?:- (?:eller|och)|,? (?:eller|or)|\\/) ?)?(?:${ANIMAL})[ -]?(?:${STOCK})(?: (?:cubes?|pots?|powder))?${EDGE}`, "g"),
  new RegExp(`${START}(?:(?:${STOCK}) ?[,(:] ?|(?:fond|buljong)[a-zåäö]* )(?:${ANIMAL})${EDGE}`, "g"),
];
/** What is named after a food there is no drawing of, and only goes with it: "burger buns", "sushi rice". */
const NAMED_AFTER = new RegExp(
  `${START}(?:hamburgar|hamburger|burgar|burger|sushi|gyoza|dumpling|schnitzel|ribs?|tuna|tonfisk|skink|ham|duck|ank|crab|krabb|lobster|hummer|mussel|oyster)[ -]?(?:sås|sauce|dressing|krydda|kryddning|seasoning|spices?(?: mix)?|rub|bröd|buns?|ost|cheese|gurka|relish|ris|rice|ättika|vinäger|vinegar|ingefära|ginger|wrappers?|eggs?)${EDGE}`,
  "g",
);
const without = (text: string, all: RegExp[]) => all.reduce((rest, words) => rest.replace(words, "$1 "), text);

/** Main things there is no drawing of, as whole words. A dish of one of them gets its initial. */
const UNKNOWN = new RegExp(
  [
    // Swedish names are often one word: "kalvschnitzel", "rökskinka", "ankbröst".
    "[a-zåäö]*(?:schnitzel|schnitzlar|skinka|skinkor|skinkstek|bläckfisk|tonfisk|musslor|revben|revbensspjäll|fiskpinnar|fiskpinne|dumplings?|gyoza|burgare|burger|burgers)",
    "skink(?:bitar|strimlor|tärningar|skivor)",
    "squids?|octopus|calamari|mussels?|scallops?|tuna|crabs?(?! apple)|lobsters?|krabb(?:a|or|kött|klor)|hummer|hummrar",
    "ham|veal(?! mince)|kalv(?!färs)[a-zåäöé]*",
    "ducks?|duckling|anka|ank(?:bröst|lår|kött|ben|filé)|vildand|venison|älg(?!gräs)[a-zåäöé]*|hjort(?!ron|horn)[a-zåäöé]*|renskav|renstek|renfilé|renkött",
    "seitan|tempeh|quorn(?:färs|filé|bitar)?|(?:spare)?ribs(?! (?:of )?celery)|pulled pork",
    "köttfärslimpa|meat ?loaf|sushi|kålpudding|lever|liver|fish ?(?:fingers?|cakes?)",
  ]
    .map((words) => `${START}(?:${words})${EDGE}`)
    .join("|"),
);
/** The same words for something else: mince is drawn, and celery is a vegetable. */
const NOT_UNKNOWN = new RegExp(`(minced?|ground) veal${EDGE}|(celery) (?:spare)?ribs${EDGE}`, "g");
const unknown = (text: string) => UNKNOWN.test(without(text.toLowerCase(), [...STOCKS, NAMED_AFTER]).replace(NOT_UNKNOWN, "$1$2 "));

/** Swedish and English words for what a piece looks like. First match per name wins. */
const FOOD: [RegExp, PieceName][] = [
  [/köttbull|meatball|frikadell|färsbiff|wallenbergare|falafel/, "meatball"],
  [/(?:^|[^f])lax|salmon|röding|trout/, "salmon"],
  [/räk|shrimp|prawn|kräft/, "shrimp"],
  [/torsk|strömming|herring|fisk(?!buljong|sås)|cod|\bsej\b|haddock|\bfish(?! sauce| stock)/, "whitefish"],
  [/roast chicken|hel kyckling|whole chicken|kycklingklubb|drumstick/, "drumstick"],
  [/kebab|gyros|shawarma/, "kebab"],
  [/\bmince\b/, "mince"],
  [/kyckling|chicken|kalkon|turkey/, "chicken"],
  [/halloumi/, "halloumi"],
  [/tofu/, "tofu"],
  [/paneer/, "paneer"],
  // Falukorv is thick and served in slices; so are the dishes that are always made with it.
  [/falukorv|korv ?stroganoff|sausage stroganoff|ugnskorv|(?:cooked smoked|falu) sausage/, "falukorv"],
  [/korv|sausage|chorizo/, "sausage"],
  [/kotlett|\bchops?\b(?! suey)/, "chop"],
  [/bacon|pancetta|guanciale|sidfläsk|(?:rökt|stekt) fläsk|pork belly/, "bacon"],
  [/fläsk(?!korv)|kassler|\bpork\b(?! sausage)/, "pork"],
  [/biff|entrecote|rostbiff|steak|lamm|lamb/, "beef"],
  [/högrev|grytbit|nötkött|\bbeef\b/, "stewbeef"],
  [/aubergine|eggplant/, "aubergine"],
  [/mos\b|mash/, "mash"],
  [/klyftpotatis|citronpotatis|wedges|pommes/, "wedge"],
  [/potati(?!smos)|potato(?! flour)/, "potato"],
  [/gnocchi/, "gnocchi"],
  [/\bris\b|\brice(?! vinegar| noodles)|risotto|couscous|bulgur|quinoa/, "rice"],
  [/svarta? bön|black bean/, "blackbean"],
  [/kidney/, "kidney"],
  [/vita bön|stora bön|smörbön|cannellini|butter beans?|white beans?/, "whitebean"],
  [/kikärt|chickpea/, "chickpea"],
  [/haricots|green beans|sparris|asparagus|gröna bönor/, "bean"],
  [/körsbärstomat|cherry tomato|rostade tomat|roasted tomato/, "cherry"],
  [/tomat(?!pur)|tomato(?! paste)/, "tomato"],
  [/lins(?!soppa)|lentil/, "lentil"],
  // Not kikärtor, which aren't green.
  [/(?:^|[^k])ärt|\bpeas?\b/, "pea"],
  [/majs|sweetcorn|\bcorn\b/, "corn"],
  [/lasagne/, "cheese"],
  [/morot|morötter|carrot/, "carrot"],
  [/pumpa|pumpkin|butternut/, "pumpkin"],
  [/broccoli/, "broccoli"],
  [/blomkål|cauliflower/, "cauliflower"],
  // Not the spice.
  [/(?:röda?|gula?|gröna?) paprik|paprikor|(?:red|yellow|green|bell|sweet) peppers?\b/, "pepper"],
  [/svamp|champinjon|kantarell|mushroom/, "mushroom"],
  [/gurka|gurk|cucumber|zucchini|squash|courgette/, "cucumber"],
  [/avokado|avocado|guacamole/, "avocado"],
  [/rödbet|beetroot|\bbeets?\b/, "beet"],
  [/rödlök|red onion/, "onion"],
  [/purjo|leek|fänkål|fennel|salladslök|spring onion/, "leek"],
  [/gula? lök|yellow onion|\blök\b|\bonions?\b/, "yellowonion"],
  [/oliv(?!olja)|olives?\b(?! oil)/, "olive"],
  [/lingon|tranbär|cranberr/, "lingon"],
  [/bär\b|berr(?:y|ies)|sylt/, "berry"],
  [/ägg|\beggs?\b/, "egg"],
  [/parmesan|pecorino/, "shaving"],
  [/ost\b|cheese|cheddar|feta|mozzarella/, "cheese"],
  [/citron|lemon/, "lemon"],
  [/\blime/, "lime"],
  [/crème fraiche|creme fraiche|gräddfil|yoghurt|yogurt|sour(?:ed)? cream|vispad grädde/, "cream"],
  [/\bdill/, "dill"],
  [/timjan|thyme|rosmarin|rosemary|dragon|tarragon/, "thyme"],
  [/basilika|basil/, "basil"],
  [/mynta|mint\b|koriander|coriander|cilantro/, "mint"],
  [/persilja|parsley|gräslök|chives/, "parsley"],
  [/sesam/, "sesame"],
];

const GARNISH = new Set<PieceName>(["lemon", "lime", "cream", "dill", "thyme", "basil", "mint", "parsley", "sesame", "shaving"]);
/** Never worth a pile of their own unless the title names them. */
const QUIET = new Set<PieceName>(["yellowonion", "egg", "leek"]);
/** Goes with something; when that something isn't known, these don't make a dinner by themselves. */
const SIDES = new Set<PieceName>(["lingon", "berry", "cheese", "pea", "corn", "olive", "onion", "yellowonion", "leek", "rice", "mash", "wedge", "potato"]);
/** What a dish is named after and built round: it gets the largest heap. */
const MAINS = new Set<PieceName>(["meatball", "salmon", "shrimp", "whitefish", "drumstick", "chicken", "kebab", "mince", "halloumi", "tofu", "paneer", "sausage", "falukorv", "chop", "bacon", "pork", "beef", "stewbeef", "gnocchi"]);
/** Dishes whose main thing there is no drawing of, though other words in the recipe would find one. */
const UNDRAWN = /steak tartar|biff tartar|råbiff|^tartar|kåldolm|cabbage rolls?|blodpudding|black pudding|omelett|\bmac\b.*cheese|hot ?dog|varmkorv|korv med bröd|toad.in.the.hole|korv i pannkakssmet/;
/** A jar of it; not the jam served with something. */
const JAM = /(?:sylt|\bjam|marmelad|marmalade|\bjelly|gelé)$/;

/** The colours that make a dish stand out, per leading piece. */
const GROUND_FOR: Partial<Record<PieceName, Ground[]>> = {
  salmon: ["mint", "sky"],
  shrimp: ["sky", "mint"],
  whitefish: ["sky", "tomato"],
  meatball: ["butter", "salmon"],
  chicken: ["pea", "mint"],
  drumstick: ["tomato", "sky"],
  sausage: ["butter", "mint"],
  falukorv: ["butter", "mint"],
  bacon: ["sky", "pea"],
  beef: ["linen", "pea"],
  stewbeef: ["linen", "pea"],
  mince: ["pea", "sky"],
  kebab: ["mint", "butter"],
  chop: ["pea", "sky"],
  pork: ["pea", "lilac"],
  halloumi: ["salmon", "lilac"],
  tofu: ["salmon", "mint"],
  paneer: ["lilac", "pea"],
  gnocchi: ["tomato", "sky"],
  kidney: ["butter", "mint"],
  chickpea: ["sky", "lilac"],
  pumpkin: ["sky", "lilac"],
  cauliflower: ["salmon", "sky"],
  pepper: ["butter", "sky"],
  aubergine: ["salmon", "butter"],
  cherry: ["pea", "sky"],
  tomato: ["butter", "mint"],
  lentil: ["lilac", "sky"],
  blackbean: ["tomato", "butter"],
  broccoli: ["lilac", "salmon"],
  mushroom: ["pea", "lilac"],
  carrot: ["sky", "lilac"],
  berry: ["salmon", "butter"],
  pea: ["salmon", "lilac"],
  beet: ["butter", "mint"],
};

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The same numbers for the same title, every time and on every device. */
export function randomFrom(text: string): () => number {
  let a = hash(text);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function foundIn(text: string): PieceName[] {
  const hits: [number, PieceName][] = [];
  for (const [words, piece] of FOOD) {
    const index = text.search(words);
    if (index >= 0) hits.push([index, piece]);
  }
  return hits.sort((a, b) => a[0] - b[0]).map(([, piece]) => piece);
}

function liquidTone(title: string, all: string): string {
  if (/ärtsoppa|pea soup/.test(title)) return "#d9b348";
  if (/saffran|saffron/.test(all)) return "#efb02e";
  if (/pumpa|pumpkin|morot|carrot/.test(title)) return "#ec8b2f";
  if (/spenat|spinach|broccoli|nässel/.test(title)) return "#89a548";
  if (/rödbet|borsch/.test(title)) return "#a62a5c";
  if (/svamp|mushroom|champinjon/.test(title)) return "#caa27a";
  if (/curry|kokos|coconut/.test(all)) return "#e8883a";
  if (/lasagne|moussaka/.test(title) || /tomat(?!puré|o pur[ée]e|o paste)|chili/.test(all)) return "#d9512f";
  if (/grädde|cream|crème/.test(all)) return /tomatpuré|tomato pur[ée]e|tomato paste|paprika/.test(all) ? "#e79a5b" : "#efd5a0";
  return "#c98a45";
}

/** Vegetables served next to a pie with mash, and not in it. */
export const BESIDE: PieceName[] = ["broccoli", "cauliflower", "bean"];

export function readServing(title: string, ingredients: string[]): Serving {
  const name = title.toLowerCase();
  const list = ingredients.map((i) => i.toLowerCase());
  const all = [name, ...list].join(" | ");
  const inList = list.flatMap((i) => foundIn(plainly(i)).slice(0, 1));
  // The title often just says "korv"; the ingredients know which.
  const inTitle = foundIn(plainly(title)).map((p) => (p === "sausage" && inList.includes("falukorv") ? "falukorv" : p));
  const seen = [...new Set([...inTitle, ...inList])];

  const soup = /soppa|soup|ramen|\bpho\b|chowder|dal\b|buljong med/.test(name);
  const stew = /gryta|stew|curry|stroganoff|chili|wok|tikka|ragu|shakshuka/.test(name);
  const pasta = /pasta|spaghetti|spagetti|linguine|tagliatelle|carbonara|penne|makaron|nudl|noodle|bolognese|pad thai/.test(name);
  const pancakes = /pannkak|pancake|plätt|crêpe|crepe|våffl/.test(name) && !/ugnspannkak/.test(name);
  const tacos = /taco|tortilla|wrap|quesadilla|fajita|burrito/.test(name);
  // Called pies, but it is mash that covers them.
  const mashed = /(?:cottage|shepherd.?s|fisherman.?s|fish) pie|herdepaj|paj med (?:potatis)?mos/.test(name);
  // "Tart", and not "tartare" or "starter".
  const pie = !mashed && /\bpaj|paj\b|quiche|\bpie\b|pizza|(?:^|[^s])tart(?!ar)|ugnspannkak/.test(name);
  const tray = /lasagne|moussaka|gratäng|gratin|låda|bake\b|sheet-pan|plåt|ugnsrostad|frestelse|temptation|cauliflower cheese|formbak/.test(name);
  const salad = /sallad|salad|bowl\b|poke/.test(name);

  // A piece in the title outranks any other; two kinds of the same thing are one.
  const doubles: [PieceName, PieceName][] = [["mash", "potato"], ["wedge", "potato"], ["cherry", "tomato"], ["drumstick", "chicken"], ["lingon", "berry"], ["shaving", "cheese"], ["falukorv", "sausage"], ["meatball", "beef"], ["meatball", "mince"], ["meatball", "chickpea"], ["kebab", "mince"], ["kebab", "beef"], ["beef", "stewbeef"], ["chop", "pork"], ["bacon", "pork"], ["chicken", "mince"]];
  const kept = seen.filter((p) => !doubles.some(([first, second]) => p === second && seen.includes(first)));
  let food = kept.filter((p) => !GARNISH.has(p) && (inTitle.includes(p) || !QUIET.has(p)));
  const garnish = kept.filter((p) => GARNISH.has(p));

  const base: Serving["base"] = mashed ? "mash" : soup || (stew && !food.includes("rice")) ? "liquid" : pancakes ? "pancakes" : tacos ? "tacos" : pie ? "pie" : pasta ? "pasta" : "none";
  if (base === "pasta" || base === "liquid") food = food.filter((p) => p !== "rice" && p !== "mash");
  if (base === "pancakes") food = food.filter((p) => ["berry", "lingon", "bacon"].includes(p));
  if (base === "mash") food = food.filter((p) => ["pea", "carrot", "corn", "shrimp", "mushroom", ...BESIDE].includes(p));
  const weight = (p: PieceName) => (inTitle.includes(p) ? 0 : 2) + (MAINS.has(p) ? 0 : 1);
  food.sort((a, b) => weight(a) - weight(b));
  const limit = base === "none" ? 4 : 3;
  food = food.slice(0, limit);

  const choice = randomFrom(`${title}/ground`)();
  const grounds = (soup && !food.includes("shrimp") ? (["sky", "lilac", "mint"] as Ground[]) : GROUND_FOR[food[0]]) ?? GROUNDS;
  return {
    vessel: mashed ? "dish" : soup || salad || base === "pasta" ? "bowl" : base === "liquid" || base === "pie" ? "pan" : tray ? "dish" : "plate",
    base,
    tone: base === "pasta" ? (/carbonara|crème|grädde|cream|pesto|pad thai/.test(all) ? "#f7e3b0" : "#dc4f31") : liquidTone(name, all),
    saucy: stew && base === "none",
    noodles: soup && /ramen|\bpho\b|laksa|nudl|noodle/.test(all),
    food,
    garnish: garnish.slice(0, 2),
    ground: grounds[Math.floor(choice * grounds.length)],
    missing: UNDRAWN.test(name) || (base === "none" && (unknown(name) || (list.some(unknown) && !food.some((p) => MAINS.has(p))))) || (JAM.test(name) && !/ (?:med|och|with|and|&) /.test(name)) || (base === "none" && !tray && food.every((p) => SIDES.has(p) && !inTitle.includes(p))),
  };
}
