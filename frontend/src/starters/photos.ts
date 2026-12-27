import type { Crop, Photo } from "../types";
import list from "./photos.json";

/**
 * The starter recipes' photos. Other people took them and let everyone use them,
 * on the terms of the licence named with each. Every one is a file of its own,
 * with a painted version next to it (backend/scripts/starter-photos.mjs makes both).
 */
interface Entry {
  /** Who took it, as they want to be named. */
  by: string;
  licence: string;
  /** The page it is from, which says the same. */
  page: string;
  /** The part to show round, when it isn't the middle. */
  crop?: Crop;
}

export interface StarterPhoto extends Entry {
  original: string;
  painted: string;
}

const files = import.meta.glob<string>("./photos/*.webp", { query: "?url", import: "default", eager: true });

export const STARTER_PHOTOS: Record<string, StarterPhoto> = Object.fromEntries(
  Object.entries(list as Record<string, Entry>).map(([id, entry]) => [id, { ...entry, original: files[`./photos/${id}.webp`], painted: files[`./photos/${id}-painted.webp`] }]),
);

export const creditOf = ({ by, licence, page }: Entry): NonNullable<Photo["credit"]> => ({ site: `${by} (${licence})`, url: page });

const LICENCES: Record<string, string> = {
  "CC0 1.0": "publicdomain/zero/1.0/",
  "Public domain": "publicdomain/mark/1.0/",
};

/** The licence's own page: "CC BY-SA 3.0" is at by-sa/3.0. */
export const licencePage = (licence: string) => {
  const [, kind, version] = licence.match(/^CC (BY|BY-SA) (\d\.\d)$/) ?? [];
  return `https://creativecommons.org/${LICENCES[licence] ?? `licenses/${kind.toLowerCase()}/${version}/`}`;
};
