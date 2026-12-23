import type { PieceName } from "./pieces";

/** What is served on what: a plate drawn from a recipe's own words. */
export interface Serving {
  vessel: "plate" | "bowl" | "pan" | "dish";
  base: "none" | "liquid" | "pasta" | "pancakes" | "tacos" | "pie" | "mash";
  /** The liquid's or the sauce's colour. */
  tone: string;
  /** Whether the first heap lies in that sauce on a plate. */
  saucy: boolean;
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

/** Swedish and English words for what a piece looks like. First match per name wins. */
const FOOD: [RegExp, PieceName][] = [
  [/köttbull|meatball|frikadell|färsbiff|wallenbergare|falafel/, "meatball"],
  [/lax|salmon|röding|trout/, "salmon"],
  [/räk|shrimp|prawn|kräft/, "shrimp"],
  [/torsk|strömming|herring|fisk(?!buljong|sås)|cod|\bsej\b|haddock|\bfish(?! sauce| stock)/, "whitefish"],
  [/roast chicken|hel kyckling|whole chicken|kycklingklubb|drumstick/, "drumstick"],
  [/kyckling(?!buljong)|chicken(?! stock)|kalkon|turkey/, "chicken"],
  [/halloumi|tofu|paneer/, "halloumi"],
  [/falukorv|korv|sausage|chorizo|prinskorv/, "sausage"],
  [/bacon|pancetta|fläsk|guanciale|pork/, "bacon"],
  [/biff|entrecote|ryggbiff|högrev|nötkött|beef|steak|lamm|lamb/, "beef"],
  [/aubergine|eggplant/, "aubergine"],
  [/mos\b|mash/, "mash"],
  [/klyftpotatis|citronpotatis|wedges|pommes/, "wedge"],
  [/potati(?!smos)|potato(?! flour)|gnocchi/, "potato"],
  [/\bris\b|\brice(?! vinegar| noodles)|risotto|couscous|bulgur|quinoa/, "rice"],
  [/svarta? bön|black bean|kidney/, "blackbean"],
  [/haricots|green beans|sparris|asparagus|gröna bönor/, "bean"],
  [/körsbärstomat|cherry tomato|rostade tomat|roasted tomato/, "cherry"],
  [/tomat(?!pur)|tomato(?! paste)/, "tomato"],
  [/lins(?!soppa)|lentil/, "lentil"],
  // Not kikärtor, which aren't green.
  [/(?:^|[^k])ärt|\bpeas?\b/, "pea"],
  [/majs|sweetcorn|\bcorn\b/, "corn"],
  [/lasagne/, "cheese"],
  [/morot|morötter|carrot|sötpotatis|sweet potato|pumpa|pumpkin/, "carrot"],
  [/broccoli|blomkål|cauliflower/, "broccoli"],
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
  [/crème fraiche|creme fraiche|gräddfil|yoghurt|yogurt|sour cream|vispad grädde/, "cream"],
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
const SIDES = new Set<PieceName>(["lingon", "berry", "cheese", "pea", "corn", "olive", "onion", "yellowonion", "leek"]);
/** Dishes whose main thing there is no drawing of, though other words in the recipe would find one. */
const UNDRAWN = /steak tartar|biff tartar|råbiff|^tartar|kåldolm|cabbage rolls?|blodpudding|black pudding|omelett|\bmac\b.*cheese|hot ?dog|varmkorv|korv med bröd|toad.in.the.hole/;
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
  bacon: ["sky", "pea"],
  beef: ["linen", "pea"],
  halloumi: ["salmon", "lilac"],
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
  if (/lasagne|moussaka/.test(title) || /tomat(?!puré)|chili/.test(all)) return "#d9512f";
  if (/grädde|cream|crème/.test(all)) return /tomatpuré|paprika/.test(all) ? "#e79a5b" : "#efd5a0";
  return "#c98a45";
}

export function readServing(title: string, ingredients: string[]): Serving {
  const name = title.toLowerCase();
  const list = ingredients.map((i) => i.toLowerCase());
  const all = [name, ...list].join(" | ");
  const inTitle = foundIn(name);
  const inList = list.flatMap((i) => foundIn(i).slice(0, 1));
  const seen = [...new Set([...inTitle, ...inList])];

  const soup = /soppa|soup|ramen|\bpho\b|chowder|dal\b|buljong med/.test(name);
  const stew = /gryta|stew|curry|stroganoff|chili|wok|tikka|ragu/.test(name);
  const pasta = /pasta|spaghetti|spagetti|linguine|tagliatelle|carbonara|penne|makaron|nudl|noodle|bolognese|pad thai/.test(name);
  const pancakes = /pannkak|pancake|plätt|crêpe|crepe|våffl/.test(name) && !/ugnspannkak/.test(name);
  const tacos = /taco|tortilla|wrap|quesadilla|fajita|burrito/.test(name);
  // Called pies, but it is mash that covers them.
  const mashed = /(?:cottage|shepherd.?s|fisherman.?s|fish) pie|herdepaj/.test(name);
  // "Tart", and not "tartare" or "starter".
  const pie = !mashed && /\bpaj|paj\b|quiche|\bpie\b|pizza|(?:^|[^s])tart(?!ar)|ugnspannkak/.test(name);
  const tray = /lasagne|moussaka|gratäng|gratin|låda|bake\b|sheet-pan|plåt|ugnsrostad|frestelse|formbak/.test(name);
  const salad = /sallad|salad|bowl\b|poke/.test(name);

  // A piece in the title outranks any other; two kinds of the same thing are one.
  const doubles: [PieceName, PieceName][] = [["mash", "potato"], ["wedge", "potato"], ["cherry", "tomato"], ["drumstick", "chicken"], ["lingon", "berry"], ["shaving", "cheese"]];
  const kept = seen.filter((p) => !doubles.some(([first, second]) => p === second && seen.includes(first)));
  let food = kept.filter((p) => !GARNISH.has(p) && (inTitle.includes(p) || !QUIET.has(p)));
  const garnish = kept.filter((p) => GARNISH.has(p));

  const base: Serving["base"] = mashed ? "mash" : soup || (stew && !food.includes("rice")) ? "liquid" : pancakes ? "pancakes" : tacos ? "tacos" : pie ? "pie" : pasta ? "pasta" : "none";
  if (base === "pasta" || base === "liquid") food = food.filter((p) => p !== "rice" && p !== "mash");
  if (base === "pancakes") food = food.filter((p) => ["berry", "lingon", "bacon"].includes(p));
  if (base === "mash") food = food.filter((p) => ["pea", "carrot", "corn", "shrimp"].includes(p));
  const limit = base === "none" ? 4 : 3;
  food = food.slice(0, limit);

  const choice = randomFrom(`${title}/ground`)();
  const grounds = (soup && !food.includes("shrimp") ? (["sky", "lilac", "mint"] as Ground[]) : GROUND_FOR[food[0]]) ?? GROUNDS;
  return {
    vessel: mashed ? "dish" : soup || salad || base === "pasta" ? "bowl" : base === "liquid" || base === "pie" ? "pan" : tray ? "dish" : "plate",
    base,
    tone: base === "pasta" ? (/carbonara|crème|grädde|cream|pesto|pad thai/.test(all) ? "#f7e3b0" : "#dc4f31") : liquidTone(name, all),
    saucy: stew && base === "none",
    food,
    garnish: garnish.slice(0, 2),
    ground: grounds[Math.floor(choice * grounds.length)],
    missing: UNDRAWN.test(name) || (JAM.test(name) && !/ (?:med|och|with|and|&) /.test(name)) || (base === "none" && !tray && food.every((p) => SIDES.has(p) && !inTitle.includes(p))),
  };
}
