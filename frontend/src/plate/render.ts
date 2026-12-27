import { drawBarePlate, drawOut, drawPlate, isBare } from "./draw";
import { at, INK, PIECES, WHOLE, type Piece, type PieceName, type WholeName } from "./pieces";
import { randomFrom, readServing, type Ground } from "./read";

const EDGE = "#f3dfc8";

/** Loose ingredients are one shape each, and a thin one needs more room around it than a share of its width. */
const LOOSE = 118;
const WHOLE_PICTURE = `filterUnits="userSpaceOnUse" x="${-LOOSE}" y="${-LOOSE}" width="${LOOSE * 2}" height="${LOOSE * 2}"`;

/**
 * Turns the flat drawings into cartoons: an SVG filter gives every piece a
 * darker shade at its lower right and an outline in ink. They are used as
 * images, so a page with a hundred plates holds a hundred <img>, painted once,
 * and not thousands of shapes. Data URLs are what the CSP already allows for
 * images.
 */
const inked = (id: string, width: number, shade: number, edge = 0) =>
  `<filter id="${id}" ${shade === 9 ? WHOLE_PICTURE : 'x="-30%" y="-30%" width="160%" height="160%"'} color-interpolation-filters="sRGB">` +
  // What the shape no longer covers when it is moved up and left is in shade.
  `<feOffset in="SourceAlpha" dx="${-shade}" dy="${-shade * 1.12}" result="moved"/>` +
  `<feFlood flood-color="${INK}" flood-opacity=".3"/><feComposite in2="SourceAlpha" operator="in"/><feComposite in2="moved" operator="out" result="shade"/>` +
  // A blur cut off sharply is the shape made wider, with round corners.
  `<feGaussianBlur in="SourceAlpha" stdDeviation="${width * 0.72}"/><feComponentTransfer result="wide"><feFuncA type="linear" slope="16" intercept="-.8"/></feComponentTransfer>` +
  `<feFlood flood-color="${INK}"/><feComposite in2="wide" operator="in" result="ink"/>` +
  // On a dark page the ink needs something light around it.
  (edge ? `<feGaussianBlur in="SourceAlpha" stdDeviation="${(width + edge) * 0.72}"/><feComponentTransfer result="wider"><feFuncA type="linear" slope="16" intercept="-.8"/></feComponentTransfer><feFlood flood-color="${EDGE}"/><feComposite in2="wider" operator="in" result="edge"/>` : "") +
  `<feMerge>${edge ? '<feMergeNode in="edge"/>' : ""}` +
  '<feMergeNode in="ink"/><feMergeNode in="SourceGraphic"/><feMergeNode in="shade"/></feMerge></filter>';

const DEFS =
  "<defs>" + inked("lit", 3.4, 3.6) + inked("small", 2, 2) + inked("big", 5, 9) + inked("edged", 5, 9, 4.5) +
  '<filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="11"/></filter>' +
  "</defs>";

const RIM: Record<Ground, string> = { butter: "#a86f00", sky: "#2f6385", pea: "#5c6d17", salmon: "#a8402a", lilac: "#6b4684", tomato: "#a03a20", mint: "#28704f", linen: "#7d6540" };

const picture = (half: number, body: string, rim = "") =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-half} ${-half} ${half * 2} ${half * 2}"><style>.rim{fill:${rim}}.rim-line{fill:none;stroke:${rim};stroke-width:3;stroke-linecap:round}.thin{stroke-width:1.5}.below{fill:#3a1710;opacity:.34;filter:url(#soft)}</style>${DEFS}${body}</svg>`,
  )}`;

export interface Dish {
  title: string;
  /** Ingredient names; undefined until they are known, and then the plate is still empty. */
  foods?: string[];
  /** The painted version of its photo, which is shown instead of the drawing. */
  photo?: string | null;
}

export interface PlatePicture {
  src: string;
  ground: Ground;
  /** Shown on the plate when nothing in the recipe could be drawn. */
  initial: string | null;
}

const kept = new Map<string, PlatePicture>();

/** The picture and the colour of a dish: the same every time, everywhere. */
export function plateFor({ title, foods }: Dish): PlatePicture {
  const key = `${title}\n${foods?.join("\n") ?? "?"}`;
  let plate = kept.get(key);
  if (!plate) {
    const serving = readServing(title, foods ?? []);
    const rim = RIM[serving.ground];
    const empty = isBare(serving);
    plate = {
      ground: serving.ground,
      src: foods && !empty ? picture(220, drawPlate(title, serving), rim) : picture(220, drawBarePlate(title), rim),
      initial: foods && empty ? (title.trim().match(/\p{L}/u)?.[0].toUpperCase() ?? null) : null,
    };
    if (kept.size > 400) kept.clear();
    kept.set(key, plate);
  }
  return plate;
}

/** What an ingredient looks like before it is cooked, for the ones that drift around a title. */
const RAW: [RegExp, ...(WholeName | PieceName)[]][] = [
  // Named after something they don't look like: nothing is drawn for these.
  [/citrongräs|lemon ?grass|citronmeliss|lemon balm|citronpeppar|lemon pepper|gräslök/i],
  [/paprika(?:pulver|krydda| powder)|(?:rökt|smoked|malen|ground|sweet|hot) paprika/i],
  [/purjo|leek/i, "leek"],
  [/vitlök|garlic/i, "garlic"],
  [/salladslök|spring onion|scallion/i, "springonion"],
  [/rödlök|red onion/i, "redonion"],
  [/lök|onion/i, "onion"],
  [/tomat(?!pur)|tomato(?! paste)/i, "tomato", "tomatowedge"],
  [/citron|lemon/i, "lemonhalf", "lemon"],
  [/\blime/i, "limehalf"],
  [/potati|potato/i, "potato"],
  [/morot|morötter|carrot/i, "carrot"],
  [/chili|chilli|sambal|currypasta/i, "chilli"],
  [/aubergine|eggplant/i, "aubergine"],
  // Not \b before "ägg": it only knows a to z.
  [/(?:^|\P{L})ägg(?!nudl|plant)|\beggs?\b(?! noodle)/iu, "egg"],
  [/lingon/i, "lingon"],
  [/bär\b|berries/i, "berry"],
  [/gurka|cucumber/i, "cucumber"],
  [/avokado|avocado/i, "avocado"],
  [/svamp|champinjon|kantarell|mushroom/i, "mushroom"],
  [/broccoli/i, "broccoli"],
  [/räk|shrimp|prawn/i, "shrimp"],
  [/\bdill/i, "dill"],
  [/basilika|basil/i, "basil"],
  [/koriander|coriander|mynta|\bmint\b/i, "mint"],
  [/persilja|parsley/i, "parsley"],
  [/timjan|thyme|dragon|rosmarin/i, "thyme"],
  [/ärtor|\bpeas?\b/i, "pea"],
  [/oliver|olives/i, "olive"],
  [/paprika|bell pepper|(?:red|green|yellow) pepper/i, "pepperstrip"],
  [/haricots|green beans|gröna bönor/i, "greenbeans"],
  [/pak choi|bok choy|pak choy/i, "pakchoi"],
  [/nudlar|noodle|ramen|udon/i, "noodles"],
  [/paneer|tofu/i, "paneer"],
];

/** Every ingredient that can lie loose on a page. */
export const LOOSE_NAMES = [...new Set(RAW.flatMap(([, ...names]) => names))] as (WholeName | PieceName)[];

export const looseFrom = (foods: string[]): (WholeName | PieceName)[] => [
  ...new Set(foods.flatMap((food) => (RAW.find(([words]) => words.test(food))?.slice(1) ?? []) as (WholeName | PieceName)[])),
];

const loose = new Map<string, string>();

export function loosePicture(name: WholeName | PieceName, dark = false): string {
  const key = `${name} ${dark}`;
  const filter = dark ? "edged" : "big";
  let src = loose.get(key);
  if (!src) {
    const r = randomFrom(name);
    if (name in WHOLE) src = picture(LOOSE, `<g filter="url(#${filter})">${WHOLE[name as WholeName]()}</g>`);
    else {
      const piece: Piece = PIECES[name as PieceName];
      const across = piece.bundle ? 100 : piece.size;
      src = picture(LOOSE, `<g filter="url(#${filter})">${at(0, 0, 0, piece.draw(r), 150 / across)}</g>`);
    }
    loose.set(key, src);
  }
  return src;
}

let out = "";
export const outPicture = () => (out ||= picture(220, drawOut(), RIM.lilac));
