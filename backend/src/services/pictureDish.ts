import sharp from "sharp";
import { DISH_SIZE, MAX_DISH_BYTES, type Crop } from "./pictureLimits.js";

// Loaded only by the picture process, like pictureConvert.ts, and given only our own files.
sharp.block({ operation: ["VipsForeignLoad"] });
sharp.unblock({ operation: ["VipsForeignLoadWebp"] });
sharp.cache(false);
sharp.concurrency(1);

/**
 * A photo made to look painted, with ink outlines, for where a dish is shown small
 * and round. In short: lift dark pictures, flatten the detail into strokes, step the
 * light so that it looks laid on, and draw ink where the colours change. Pale things
 * (rice, cream, the plate) are treated more softly, or they would turn grey.
 *
 * A change to the look needs a new DISH_STYLE, so that the pictures already made are
 * painted again, and new starter pictures (scripts/starter-photos.mjs).
 *
 * The lengths below are for a picture this wide, and are scaled to the real one.
 */
const DRAWN_AT = 800;
const INK = [58, 22, 28];

type Plane = Float32Array<ArrayBuffer>;
/**
 * Three planes: red, green and blue, or L, a and b, all from 0 to 255. Most steps
 * below write their result over what they are given: the container has little memory.
 */
type Planes = [Plane, Plane, Plane];

const clamp = (value: number, least = 0, most = 1) => (value < least ? least : value > most ? most : value);
const planes = (length: number): Planes => [new Float32Array(length), new Float32Array(length), new Float32Array(length)];

// ---- colour: L, a and b as in CIELAB, with L stretched to 255 and a and b moved to start at 0 ----

const LINEAR = Float32Array.from({ length: 1025 }, (_, i) => {
  const c = i / 1024;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const toLinear = (value: number) => LINEAR[Math.round(clamp(value / 255) * 1024)];
const fromLinear = (value: number) => 255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);
const root = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
const unroot = (t: number) => (t > 0.206893 ? t ** 3 : (t - 16 / 116) / 7.787);

function toLab(colours: Planes): Planes {
  const [red, green, blue] = colours;
  for (let i = 0; i < red.length; i++) {
    const [r, g, bl] = [toLinear(red[i]), toLinear(green[i]), toLinear(blue[i])];
    const x = root((0.412453 * r + 0.35758 * g + 0.180423 * bl) / 0.950456);
    const y = root(0.212671 * r + 0.71516 * g + 0.072169 * bl);
    const z = root((0.019334 * r + 0.119193 * g + 0.950227 * bl) / 1.088754);
    red[i] = (116 * y - 16) * 2.55;
    green[i] = 500 * (x - y) + 128;
    blue[i] = 200 * (y - z) + 128;
  }
  return colours;
}

function toRgb(lab: Planes): Planes {
  const [light, a, b] = lab;
  for (let i = 0; i < light.length; i++) {
    const y = (light[i] / 2.55 + 16) / 116;
    const x = unroot(y + (a[i] - 128) / 500) * 0.950456;
    const z = unroot(y - (b[i] - 128) / 200) * 1.088754;
    const mid = unroot(y);
    light[i] = clamp(fromLinear(3.240479 * x - 1.53715 * mid - 0.498535 * z), 0, 255);
    a[i] = clamp(fromLinear(-0.969256 * x + 1.875991 * mid + 0.041556 * z), 0, 255);
    b[i] = clamp(fromLinear(0.055648 * x - 0.204043 * mid + 1.057311 * z), 0, 255);
  }
  return lab;
}

// ---- the steps ----

/** Past an edge the picture is seen as in a mirror. */
const mirrored = (at: number, size: number) => (at < 0 ? -at : at >= size ? 2 * size - 2 - at : at);

/** Used again by every blur. */
let halfway: Plane | undefined;

function blur(from: Plane, size: number, sigma: number): Plane {
  const reach = Math.ceil(sigma * 3);
  const weights = Float32Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma)));
  const sum = weights.reduce((a, b) => a + b);
  const once = (source: Plane, step: number, across: number, out: Plane) => {
    for (let row = 0; row < size; row++) {
      for (let i = 0; i < size; i++) {
        let total = 0;
        for (let k = -reach; k <= reach; k++) total += weights[k + reach] * source[row * across + mirrored(i + k, size) * step];
        out[row * across + i * step] = total / sum;
      }
    }
    return out;
  };
  halfway = halfway?.length === from.length ? halfway : new Float32Array(from.length);
  return once(once(from, 1, size, halfway), size, 1, new Float32Array(from.length));
}

/** Every point takes the colour of the calmest of the eight directions around it, which leaves brush strokes and sharp edges. */
function paint(from: Planes, size: number, radius: number): Planes {
  const SECTORS = 8;
  const reach = Math.ceil(radius);
  // The picture with a mirrored margin, so that the loop below needs no checks.
  const wide = size + 2 * reach;
  const [r, g, b, squares] = Array.from({ length: 4 }, () => new Float32Array(wide * wide));
  for (let y = 0; y < wide; y++) {
    for (let x = 0; x < wide; x++) {
      const source = mirrored(y - reach, size) * size + mirrored(x - reach, size);
      const at = y * wide + x;
      r[at] = from[0][source];
      g[at] = from[1][source];
      b[at] = from[2][source];
      squares[at] = r[at] ** 2 + g[at] ** 2 + b[at] ** 2;
    }
  }
  const sectors = Array.from({ length: SECTORS }, (_, k) => {
    const cells: { step: number; weight: number }[] = [];
    for (let y = -reach; y <= reach; y++) {
      for (let x = -reach; x <= reach; x++) {
        const far = Math.hypot(x, y);
        if (far > radius) continue;
        const turn = Math.atan2(y, x) - (2 * Math.PI * k) / SECTORS;
        const off = Math.atan2(Math.sin(turn), Math.cos(turn));
        const weight = Math.exp(-((far / (radius * 0.55)) ** 2) - (off / ((Math.PI / SECTORS) * 1.1)) ** 2);
        if (weight > 0.002) cells.push({ step: y * wide + x, weight });
      }
    }
    const sum = cells.reduce((total, { weight }) => total + weight, 0);
    return { steps: Int32Array.from(cells, ({ step }) => step), weights: Float32Array.from(cells, ({ weight }) => weight / sum) };
  });
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const centre = (y + reach) * wide + x + reach;
      let red = 0;
      let green = 0;
      let blue = 0;
      let all = 0;
      for (const { steps, weights } of sectors) {
        let mr = 0;
        let mg = 0;
        let mb = 0;
        let ms = 0;
        for (let i = 0; i < steps.length; i++) {
          const at = centre + steps[i];
          const weight = weights[i];
          mr += weight * r[at];
          mg += weight * g[at];
          mb += weight * b[at];
          ms += weight * squares[at];
        }
        const spread = Math.max(0, ms - mr * mr - mg * mg - mb * mb) / 9;
        const say = 1 / (1 + spread ** 4) + 1e-12;
        red += say * mr;
        green += say * mg;
        blue += say * mb;
        all += say;
      }
      const at = y * size + x;
      from[0][at] = red / all;
      from[1][at] = green / all;
      from[2][at] = blue / all;
    }
  }
  return from;
}

/** Lifts a dark photo, by how light the middle of it is. A light one is left as it is. */
function lighten(lab: Planes, size: number): Planes {
  const light = lab[0];
  const seen: number[] = [];
  const middle = (size - 1) / 2;
  for (let y = 0; y < size; y += 3) {
    for (let x = 0; x < size; x += 3) if (Math.hypot(x - middle, y - middle) < 0.4 * size) seen.push(light[y * size + x] / 255);
  }
  const median = Float32Array.from(seen).sort()[seen.length >> 1];
  const power = clamp(Math.log(0.62) / Math.log(clamp(median, 0.05, 0.99)), 0.5, 1);
  for (let i = 0; i < light.length; i++) {
    const l = clamp(light[i] / 255) ** power;
    light[i] = 255 * (l + 0.02 * clamp(1 - l / 0.45) * clamp(l / 0.12));
  }
  return lab;
}

/** Stronger colours, but not for what has next to none. This one leaves what it is given. */
function vivid([light, a, b]: Planes, by: number): Planes {
  const out: Planes = [light.slice(), new Float32Array(a.length), new Float32Array(b.length)];
  for (let i = 0; i < a.length; i++) {
    const [x, y] = [a[i] - 128, b[i] - 128];
    const scale = 1 + (by - 1) * clamp((Math.hypot(x, y) - 8) / 14);
    out[1][i] = 128 + x * scale;
    out[2][i] = 128 + y * scale;
  }
  return out;
}

/** The light in a few steps with soft edges, like layers of paint. */
function stepped(lab: Planes): Planes {
  const light = lab[0];
  const [STEPS, SOFT] = [6, 4];
  for (let i = 0; i < light.length; i++) {
    const l = (light[i] / 255) * STEPS;
    const whole = Math.floor(l);
    light[i] = ((whole + 0.5 + (0.5 * Math.tanh((l - whole - 0.5) * SOFT)) / Math.tanh(SOFT / 2)) / STEPS) * 255;
  }
  return lab;
}

/** 1 where the picture is light and nearly without colour. */
function paleness(lab: Planes, size: number, scale: number): Plane {
  const [light, a, b] = lab.map((plane) => blur(plane, size, 14 * scale));
  return light.map((l, i) => clamp((l - 135) / 40) * clamp((30 - Math.hypot(a[i] - 128, b[i] - 128)) / 12));
}

/** How much the picture changes at each point, more than it does around it. */
function edges(lab: Planes, size: number, scale: number): Plane {
  const found = new Float32Array(size * size);
  lab.forEach((plane, channel) => {
    const weight = ([1, 1.6, 1.3][channel] * scale) / 255;
    const soft = blur(plane, size, 1.6 * scale);
    for (let y = 1; y < size - 1; y++) {
      for (let x = 1; x < size - 1; x++) {
        const at = y * size + x;
        const [nw, n, ne, w, e, sw, s, se] = [soft[at - size - 1], soft[at - size], soft[at - size + 1], soft[at - 1], soft[at + 1], soft[at + size - 1], soft[at + size], soft[at + size + 1]];
        found[at] = Math.max(found[at], weight * Math.hypot(ne + 2 * e + se - nw - 2 * w - sw, sw + 2 * s + se - nw - 2 * n - ne));
      }
    }
  });
  const around = blur(found, size, 4.8 * scale);
  return found.map((value, i) => value - 1.1 * around[i]);
}

/** The lines where the edges are clear enough, without the specks. */
function lines(edge: Plane, size: number, scale: number, least: number, area: number): Plane {
  const out = new Float32Array(edge.length);
  const seen = new Uint8Array(edge.length);
  const line = new Int32Array(edge.length);
  for (let start = 0; start < edge.length; start++) {
    if (seen[start] || edge[start] <= least) continue;
    let length = 1;
    line[0] = start;
    seen[start] = 1;
    for (let next = 0; next < length; next++) {
      const x = line[next] % size;
      const y = (line[next] - x) / size;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(size - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(size - 1, x + 1); nx++) {
          const at = ny * size + nx;
          if (seen[at] || edge[at] <= least) continue;
          seen[at] = 1;
          line[length++] = at;
        }
      }
    }
    if (length >= area * scale * scale) for (let i = 0; i < length; i++) out[line[i]] = 1;
  }
  return blur(out, size, 0.9 * scale);
}

/** Paints a square picture, given and returned as red, green and blue bytes. */
export function painted(pixels: Uint8Array, size: number): Buffer {
  const scale = size / DRAWN_AT;
  const photo = planes(size * size);
  for (let i = 0; i < pixels.length; i++) photo[i % 3][(i / 3) | 0] = pixels[i];

  const lab = lighten(toLab(photo), size);
  const pale = paleness(lab, size, scale);
  const strokes = toLab(paint(paint(toRgb(lab), size, 5 * scale), size, 3 * scale));
  const strong = toRgb(stepped(vivid(strokes, 1.12)));
  const soft = toRgb(vivid(strokes, 1.05));
  const edge = edges(strokes, size, scale);
  const bold = lines(edge, size, scale, 0.08, 420);
  const fine = lines(edge, size, scale, 0.1, 60);

  const out = Buffer.allocUnsafe(pixels.length);
  for (let i = 0; i < pale.length; i++) {
    const w = pale[i];
    const ink = clamp(1.3 * (bold[i] * (1 - w) + 0.6 * w * fine[i])) * 0.8;
    for (let c = 0; c < 3; c++) {
      const paint = strong[c][i] * (1 - w) + (soft[c][i] + (255 - soft[c][i]) * 0.18) * w;
      out[i * 3 + c] = Math.round(clamp(paint * (1 - ink) + INK[c] * ink, 0, 255));
    }
  }
  return out;
}

/** The square around the circle to show, moved inside the picture where it goes past an edge. */
export function squareOf(width: number, height: number, crop: Crop | null) {
  const { x, y, radius } = crop ?? { x: 0.5, y: 0.5, radius: 0.5 };
  const shorter = Math.min(width, height);
  const side = Math.round(clamp(2 * radius * shorter, Math.min(16, shorter), shorter));
  const start = (part: number, whole: number) => Math.round(clamp(part * whole - side / 2, 0, whole - side));
  return { left: start(x, width), top: start(y, height), width: side, height: side };
}

/** The dish picture for one of our own stored photos: square, to be shown round. */
export async function drawDish(photo: Buffer, crop: Crop | null): Promise<Buffer> {
  const { width, height } = await sharp(photo).metadata();
  const pixels = await sharp(photo)
    .extract(squareOf(width, height, crop))
    .resize(DISH_SIZE, DISH_SIZE)
    .flatten({ background: "white" })
    .toColourspace("srgb")
    .raw()
    .toBuffer();
  const picture = sharp(painted(pixels, DISH_SIZE), { raw: { width: DISH_SIZE, height: DISH_SIZE, channels: 3 } });
  for (const quality of [80, 60, 30]) {
    const file = await picture.clone().webp({ quality }).toBuffer();
    if (file.length <= MAX_DISH_BYTES) return file;
  }
  throw new Error("the dish picture is too large");
}
