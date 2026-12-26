import { at, blob, circle, INK, line, lit, n, path, PIECES, type Piece, type PieceName, type Rng } from "./pieces";
import { BESIDE, randomFrom, type Serving } from "./read";

const TURN = 137.5;

/** Heaps a piece in a round patch, the ones in the middle on top. */
function pile(name: PieceName, x: number, y: number, radius: number, r: Rng, most = Infinity): string {
  const piece: Piece = PIECES[name];
  const step = piece.size * piece.pack;
  const count = Math.max(1, Math.min(piece.max, most, Math.round((radius / step) ** 2 * 3)));
  if (piece.bundle) {
    const side = Math.max(1, Math.min(count, Math.floor((radius * 2.5) / step)));
    const tilt = -35 + r() * 30;
    return Array.from({ length: side }, (_, i) => {
      const off = (i - (side - 1) / 2) * step;
      const angle = (tilt * Math.PI) / 180;
      return lit(x - Math.sin(angle) * off, y + Math.cos(angle) * off, tilt - 5 + r() * 10, piece.draw(r));
    }).join("");
  }
  const start = r() * 360;
  const spread = count === 1 ? 0 : Math.max(0, radius - piece.size * 0.45) / Math.sqrt(count - 0.5);
  const spots = Array.from({ length: count }, (_, i) => {
    const angle = ((start + i * TURN) * Math.PI) / 180;
    const reach = spread * Math.sqrt(count === 1 ? 0 : i + 0.35);
    return lit(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach, r() * 360, piece.draw(r), 1, piece.size < 30);
  });
  // Big single heaps (mash, rice) are drawn for a radius of 70.
  if (piece.size > 120) return lit(x, y, r() * 40 - 20, piece.draw(r), radius / 70);
  return spots.reverse().join("");
}

/** Spreads a few of each kind evenly over a surface, mixed. */
function scatter(names: PieceName[], radius: number, r: Rng, perKind: (name: PieceName) => number): string {
  const queue = names.map((name) => Array.from({ length: perKind(name) }, () => name));
  const mixed: PieceName[] = [];
  for (let i = 0; queue.some((q) => q.length > i); i++) queue.forEach((q) => q[i] && mixed.push(q[i]));
  const start = r() * 360;
  return mixed
    .map((name, i) => {
      const angle = ((start + i * TURN) * Math.PI) / 180;
      const reach = radius * Math.sqrt((i + 0.6) / mixed.length);
      return lit(Math.cos(angle) * reach, Math.sin(angle) * reach, r() * 360, PIECES[name].draw(r), 1, PIECES[name].size < 30);
    })
    .join("");
}

const several = (name: PieceName) => Math.min(PIECES[name].max, Math.round(150 / PIECES[name].size) + 2);

/** Round a rim, one of five printed borders. */
function border(r: Rng, inner: number, outer: number): string {
  const kind = Math.floor(r() * 5);
  const mid = (inner + outer) / 2;
  const ring = (count: number, body: (i: number) => string) =>
    Array.from({ length: count }, (_, i) => `<g transform="rotate(${(360 / count) * i})">${body(i)}</g>`).join("");
  if (kind === 0) return ring(40, () => `<circle cy="${-mid}" r="3.4" class="rim"/>`);
  if (kind === 1) return ring(32, () => `<path d="M0 ${-mid - 9}Q7 ${-mid} 0 ${-mid + 9}Q-7 ${-mid} 0 ${-mid - 9}Z" class="rim"/>`);
  if (kind === 2) return `<circle r="${mid + 5}" class="rim-line"/><circle r="${mid - 3}" class="rim-line thin"/>`;
  if (kind === 3) return ring(60, (i) => `<path d="M0 ${-mid - (i % 2 ? 8 : 4)}V${-mid + (i % 2 ? 8 : 4)}" class="rim-line"/>`);
  return ring(26, () => `<path d="M-14 ${-mid + 6}Q0 ${-mid - 16} 14 ${-mid + 6}" class="rim-line"/><circle cy="${-mid + 5}" r="2.6" class="rim"/>`);
}

const RADIUS = { plate: 126, bowl: 142, pan: 150, dish: 140 };

const CHINA = "#fffcf4";
const DEEP = "#efe4d0";
const edged = (radius: number, fill: string, width = 4) => circle(0, 0, radius, fill, `stroke="${INK}" stroke-width="${width}"`);

function vessel(kind: Serving["vessel"], r: Rng): string {
  if (kind === "pan") {
    return (
      `<g transform="rotate(${-38 + r() * 16})"><rect x="150" y="-17" width="160" height="34" rx="17" fill="#46404b" stroke="${INK}" stroke-width="4"/><rect x="262" y="-6" width="30" height="12" rx="6" fill="#19151a"/></g>` +
      edged(178, "#46404b") + edged(156, "#322c35", 3)
    );
  }
  if (kind === "dish") {
    return (
      `<rect x="-206" y="-44" width="412" height="88" rx="30" fill="#e9dcc2" stroke="${INK}" stroke-width="4"/>` +
      `<rect x="-184" y="-140" width="368" height="280" rx="56" fill="${CHINA}" stroke="${INK}" stroke-width="4"/>` +
      `<rect x="-162" y="-118" width="324" height="236" rx="38" fill="${DEEP}" stroke="${INK}" stroke-width="3"/>`
    );
  }
  if (kind === "bowl") return edged(182, CHINA) + border(r, 150, 182) + edged(150, DEEP, 3);
  return edged(182, CHINA) + border(r, 142, 180) + edged(138, "#fbf5e9", 2.5);
}

/** Darkens (or, above 0, lightens) a #rrggbb colour. */
function shade(hex: string, by: number): string {
  const parts = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `#${parts.map((p) => Math.round(by < 0 ? p * (1 + by) : p + (255 - p) * by).toString(16).padStart(2, "0")).join("")}`;
}

function liquid(serving: Serving, r: Rng): string {
  const radius = serving.vessel === "bowl" ? 140 : 150;
  const light = shade(serving.tone, 0.28);
  return (
    circle(0, 0, radius, shade(serving.tone, -0.14)) + circle(0, 0, radius - 6, serving.tone) +
    (serving.noodles ? noodles(r) : "") +
    at(0, 0, r() * 360, line("M-100 16C-108 -62 -36 -112 34 -98C96 -84 114 -14 80 34C50 74 -18 74 -44 34C-62 2 -34 -40 4 -36", light, 9)) +
    scatter(serving.food, 100, r, several) +
    scatter(serving.garnish, 46, r, (name) => (PIECES[name].size > 40 ? 1 : 4))
  );
}

/** Bundles of them, just under the surface. */
function noodles(r: Rng): string {
  const turn = r() * 360;
  return [0, 120, 240].map((angle, bundle) => {
    const strands = Array.from({ length: 6 }, (_, i) => {
      const y = i * 11 - 28;
      return line(`M-62 ${n(y)}Q-30 ${n(y - 20 - r() * 6)} 0 ${n(y)}T62 ${n(y - 4 + r() * 8)}`, (i + bundle) % 2 ? "#f8dc8e" : "#eec263", 8);
    }).join("");
    return at(0, 0, turn + angle, lit(4, -62, 0, strands));
  }).join("");
}

function pasta(serving: Serving, r: Rng): string {
  const strands = ["#e2ae42", "#f3cb68", "#f8dc8e"];
  let out = lit(0, 0, 0, path(blob(r, 118, 0.05, 12), "#cf9630"));
  let layer = "";
  for (let i = 0; i < 26; i++) {
    const reach = 26 + (i % 13) * 7;
    const wide = reach * (0.86 + r() * 0.2);
    layer += `<ellipse rx="${Math.round(reach * 1.05)}" ry="${Math.round(wide)}" transform="rotate(${Math.round(r() * 180)} ) translate(${Math.round(r() * 16 - 8)} ${Math.round(r() * 16 - 8)})" fill="none" stroke="${strands[i % 3]}" stroke-width="7" stroke-dasharray="${Math.round(reach * 3.4)} ${Math.round(reach * 0.9)}" stroke-linecap="round"/>`;
    if (i % 4 === 3 || i === 25) {
      out += lit(0, 0, 0, layer);
      layer = "";
    }
  }
  const saucy = serving.tone !== "#f7e3b0";
  if (saucy) out += lit(0, 0, 0, path(blob(r, 58, 0.18, 10), serving.tone));
  return out + scatter(serving.food, 78, r, (name) => (name === "mince" ? 14 : Math.min(5, several(name)))) + scatter(serving.garnish, 50, r, (name) => (name === "basil" ? 3 : name === "shaving" ? 5 : 2));
}

function pancakes(serving: Serving, r: Rng): string {
  let out = "";
  for (let i = 0; i < 4; i++) {
    const [x, y] = [-9 + r() * 18, 14 - i * 9];
    out += lit(x, y, 0, path(blob(r, 104, 0.03, 12), "#a8642a") + path(blob(r, 100, 0.03, 12), "#efbf72", 'transform="translate(0 -4)"'));
  }
  out += at(-4, -16, r() * 90, line("M-70 -8Q-50 -58 0 -66M34 58Q66 40 74 4M-54 40Q-44 52 -30 60", "#c98238", 7));
  out += lit(0, -14, 0, path(blob(r, 48, 0.12), "#fffdf7"));
  return out + pile(serving.food[0] ?? "berry", 0, -18, 46, r) + (serving.food.length < 1 ? "" : at(66, 40, 0, pile(serving.food[0], 0, 0, 14, r, 2)));
}

function tacos(serving: Serving, r: Rng): string {
  const filling = serving.food.length ? serving.food : (["tomato", "pea"] as PieceName[]);
  const one = (y: number, tilt: number) => {
    const inside = Array.from({ length: 13 }, (_, i) => {
      const t = i / 12;
      const angle = Math.PI * (1.04 + t * 0.92);
      const name = filling[i % filling.length];
      return lit(Math.cos(angle) * 97, Math.sin(angle) * 74 + 4, r() * 360, PIECES[name].draw(r), Math.min(0.95, 34 / PIECES[name].size));
    });
    const leaves = Array.from({ length: 9 }, (_, i) => {
      const angle = Math.PI * (1.08 + (i / 8) * 0.84);
      return lit(Math.cos(angle) * 96, Math.sin(angle) * 68 + 6, 0, circle(0, 0, 20, i % 2 ? "#8db54a" : "#6f9a39"));
    });
    return at(
      0, y, tilt,
      leaves.join("") + path("M-104 18C-104 -44 -56 -76 0 -76C56 -76 104 -44 104 18Z", "#d59a3d", 'transform="translate(5 -6)"') + inside.join("") +
        lit(0, 0, 0, path("M-106 16C-106 -38 -58 -66 0 -66C58 -66 106 -38 106 16C60 26 -60 26 -106 16Z", "#f6d489")) +
        [[-54, -8, 7], [-12, -34, 9], [38, -16, 8], [66, 4, 5], [-26, 6, 5], [8, 4, 6]].map(([x, yy, s]) => circle(x, yy, s, "#dda851")).join(""),
    );
  };
  return at(0, 0, -14 + r() * 28, one(-46, 4) + one(12, -3) + one(72, 3)) + at(98, 78, 20, (PIECES[serving.garnish.includes("lime") ? "lime" : "tomato"] as Piece).draw(r));
}

function pie(serving: Serving, r: Rng): string {
  const crust = Array.from({ length: 30 }, (_, i) => `<circle cx="0" cy="-138" r="17" fill="${i % 2 ? "#dfa24b" : "#e9b461"}" transform="rotate(${i * 12})"/>`).join("");
  return lit(0, 0, 0, crust + circle(0, 0, 134, "#c4822f")) + circle(0, 0, 126, "#f7d57d") + scatter(serving.food, 104, r, (name) => several(name) + 2) + scatter(serving.garnish, 60, r, () => 2);
}

/** Cottage pie and its like: gravy at the edges, and mash forked into furrows over the rest. */
function mash(serving: Serving, r: Rng): string {
  const inside = serving.food.filter((name) => !BESIDE.includes(name));
  const beside = serving.food.filter((name) => BESIDE.includes(name)).map((name, i) => pile(name, i ? -112 : 112, 72, 46, r, 4)).join("");
  const edge = Array.from({ length: 26 }, (_, i) => {
    const t = (i / 26) * Math.PI * 2;
    // Along the inside of the dish, which is a rounded rectangle.
    const [x, y] = [Math.cos(t), Math.sin(t)].map((v) => Math.sign(v) * Math.abs(v) ** 0.45);
    const name = inside[i % Math.max(1, inside.length)];
    if (!name || i % 3) return lit(x * 143, y * 99, 0, circle(0, 0, 9 + r() * 5, i % 2 ? "#7d4322" : "#93532b"));
    return lit(x * 142, y * 98, r() * 360, PIECES[name].draw(r), Math.min(1, 22 / PIECES[name].size));
  }).join("");
  // The mash is one soft sheet with a lumpy edge.
  const lumps = Array.from({ length: 24 }, (_, i) => {
    const t = (i / 24) * Math.PI * 2;
    const [x, y] = [Math.cos(t), Math.sin(t)].map((v) => Math.sign(v) * Math.abs(v) ** 0.5);
    return circle(x * 110, y * 68, 17 + r() * 8, "#f8e2a0");
  }).join("");
  const sheet = lit(0, 0, 0, `<rect x="-118" y="-76" width="236" height="152" rx="34" fill="#f8e2a0"/>${lumps}`);
  // The fork went across it in waves, and the oven browned the ridges.
  const wave = (y: number, by: number) => `M-108 ${y}q18 ${by} 36 0t36 0 36 0 36 0 36 0 36 0`;
  const ridges = Array.from({ length: 6 }, (_, i) => {
    const y = -62 + i * 25;
    const by = i % 2 ? 15 : 19;
    const browned = [0, 1, 2].map(() => `<path d="${wave(y, -by)}" fill="none" stroke="${r() > 0.5 ? "#c98432" : "#dfa650"}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${n(14 + r() * 26)} 300" stroke-dashoffset="${n(-r() * 200)}"/>`).join("");
    return lit(0, 0, 0, line(wave(y, -by), "#fdf0c4", 15) + browned);
  }).join("");
  return `<rect x="-158" y="-114" width="316" height="228" rx="34" fill="#6f3a1d"/>${edge}${sheet}${ridges}${beside}${scatter(serving.garnish, 60, r, () => 2)}`;
}

function served(serving: Serving, r: Rng): string {
  const { food, garnish } = serving;
  const room = RADIUS[serving.vessel];
  if (serving.vessel === "dish") {
    const crumbs = Array.from({ length: 34 }, () => circle(-140 + r() * 280, -98 + r() * 196, 4 + r() * 5, r() > 0.5 ? "#c9822c" : "#fbe3a0")).join("");
    const kindAt = (i: number): Piece => PIECES[food[i % food.length]];
    const spots = Array.from({ length: 15 }, (_, i) => lit(-116 + (i % 5) * 58, -68 + Math.floor(i / 5) * 68, r() * 360, kindAt(i).draw(r), Math.min(1.25, 60 / kindAt(i).size)));
    return `<rect x="-158" y="-114" width="316" height="228" rx="34" fill="#c98a35"/><rect x="-152" y="-108" width="304" height="216" rx="30" fill="${serving.tone === "#d9512f" ? "#e58a48" : "#f2c765"}"/>` + spots.join("") + crumbs + scatter(garnish, 60, r, () => 2);
  }
  if ( serving.vessel === "bowl" && food.length > 1) {
    const greens = Array.from({ length: 16 }, (_, i) => {
      const reach = 104 * Math.sqrt((i + 1) / 16);
      return lit(Math.cos(i * 2.4) * reach, Math.sin(i * 2.4) * reach, r() * 360, path(blob(r, 44, 0.2, 7), i % 2 ? "#8db54a" : "#a9c866"));
    }).join("");
    return greens + scatter([...food].reverse(), 104, r, (name) => (PIECES[name].size > 100 ? 0 : several(name))) + scatter(garnish, 60, r, () => 2);
  }
  // Up to four heaps round the plate, the first one largest.
  const turn = r() * Math.PI * 2;
  const heaps = food.length === 1 ? [[0, 0, room * 0.82]] : food.length === 2 ? [[-58, 0, 74], [66, 6, 62]] : food.length === 3 ? [[-34, -50, 72], [64, 8, 58], [-34, 72, 50]] : [[-44, -46, 68], [60, -32, 52], [44, 68, 46], [-50, 68, 42]];
  const lean = Math.sin(turn) * 0.35;
  const spot = ([x, y]: number[]) => [x * Math.cos(lean) - y * Math.sin(lean), x * Math.sin(lean) + y * Math.cos(lean)];
  const drawn = heaps.map((h, i) => {
    const [x, y] = spot(h);
    return pile(food[i], x, y, h[2], r);
  });
  const [hx, hy] = spot(heaps[0]);
  const sauce = serving.saucy ? lit(hx, hy, 0, path(blob(r, heaps[0][2], 0.1, 11), serving.tone)) : "";
  let out = sauce + drawn.reverse().join("");
  garnish.forEach((name, i) => {
    const [x, y] = spot(heaps[0]);
    const away = heaps.length > 1 && (name === "lemon" || name === "lime" || name === "cream");
    out += away ? pile(name, i ? 6 : 14, 34 + i * 26, 30, r, name === "lemon" ? 2 : 1) : pile(name, x + 8, y - 4, 34, r, name === "sesame" ? 14 : name === "parsley" ? 5 : 2);
  });
  return `<g transform="scale(1.17)">${out}</g>`;
}

/** The plate and what is on it, as SVG text in a 440 unit square around 0,0. */
export function drawPlate(title: string, serving: Serving): string {
  const r = randomFrom(title);
  const below = serving.vessel === "dish" ? '<rect x="-184" y="-126" width="368" height="280" rx="56" class="below"/>' : '<circle cx="5" cy="16" r="178" class="below"/>';
  const body = { liquid, pasta, pancakes, tacos, pie, mash, none: served }[serving.base];
  return below + vessel(serving.vessel, r) + (isBare(serving) ? "" : body(serving, r));
}

/** Nothing in the recipe's words could be drawn: the plate gets the dish's initial instead. */
export const isBare = (serving: Serving) => serving.missing || (serving.food.length === 0 && (serving.base === "none" || serving.base === "pie"));

/** An empty plate with the dish's own border: while the recipe loads, and under an initial. */
export const drawBarePlate = (title: string) => '<circle cx="5" cy="16" r="178" class="below"/>' + vessel("plate", randomFrom(title));

/** Eating out: a finished plate. */
export const drawOut = () =>
  '<circle cx="5" cy="16" r="178" class="below"/>' + vessel("plate", () => 0.45) +
  '<g filter="url(#lit)" fill="#c9c3c0"><g transform="rotate(38) translate(-34 0)"><path d="M-7 -20H7L10 128Q0 142 -10 128Z"/><path d="M-25 -132V-62Q-25 -34 0 -28Q25 -34 25 -62V-132Q18 -140 14 -132V-76H6V-134Q0 -141 -6 -134V-76H-14V-132Q-18 -140 -25 -132Z"/></g><g transform="rotate(38) translate(34 0)"><path d="M-8 6H9L11 128Q0 142 -11 128Z"/><path d="M-9 -2V-134Q22 -118 21 -46Q20 -14 11 -2Z"/></g></g>';
