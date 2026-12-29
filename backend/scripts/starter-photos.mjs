// Makes the starter recipes' pictures from the photos as they were downloaded:
//   npm run build && node scripts/starter-photos.mjs <folder with <id>.jpg, .png or .webp>
// Without a folder, the photos already there are painted again, for a new look.
// Each needs its entry in frontend/src/starters/photos.json first: who took it, the licence and the page.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, parse } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const [from] = process.argv.slice(2);
const starters = fileURLToPath(new URL("../../frontend/src/starters/", import.meta.url));
const credits = JSON.parse(readFileSync(join(starters, "photos.json"), "utf8"));

const photos = [];
for (const id of from ? [] : Object.keys(credits)) photos.push([id, readFileSync(join(starters, "photos", `${id}.webp`))]);
for (const file of from ? readdirSync(from).sort() : []) {
  const id = parse(file).name;
  if (!credits[id]) throw new Error(`${file}: nothing in photos.json says whose it is`);
  photos.push([id, await sharp(join(from, file)).rotate().resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).webp({ quality: 78 }).toBuffer()]);
}
// Only now: from here on nothing but WebP can be opened.
const { drawDish } = await import("../dist/services/pictureDish.js");
for (const [id, photo] of photos) {
  const painted = await drawDish(photo, credits[id].crop ?? null);
  writeFileSync(join(starters, "photos", `${id}.webp`), photo);
  writeFileSync(join(starters, "photos", `${id}-painted.webp`), painted);
  console.log(id, photo.length, painted.length);
}
