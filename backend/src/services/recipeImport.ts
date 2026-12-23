import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import { BlockList, isIP } from "node:net";
import { parseRecipePage, PASTE_INSTEAD, RecipeImportError, type PageRecipe } from "./recipePage.js";

export { RecipeImportError };

// One-URL-at-a-time personal recipe import. This deliberately:
//   - only accepts a single URL per call (no batch/list input anywhere in
//     the API)
//   - only reads the schema.org/Recipe JSON-LD a page *already* publishes
//     for search engines and recipe apps to consume (the same structured
//     data Google Rich Results / Paprika / Mealie read) - it never scrapes
//     arbitrary HTML as a fallback
//   - is restricted to a small allowlist of sites the household actually
//     uses, both to keep this obviously a personal clipper (not a general
//     purpose fetcher) and to avoid this becoming an SSRF-style "fetch any
//     URL the server can reach" endpoint
//   - refuses an address that is private, loopback or link-local, and one
//     whose hostname *resolves* to such an address - checked on the pasted
//     URL and again on every redirect hop - so the fetch cannot be bounced
//     at the container's own network, a cloud metadata endpoint, or another
//     service on the LAN. The request then connects to the very address that
//     was checked (no second DNS lookup), so a DNS answer that changes between
//     the check and the connect (rebinding) cannot reach an internal address. A redirect deliberately does not have to be on the
//     allowlist (an apple.news share link 30x's to the publisher's own
//     domain), but it must still pass the scheme and private-address checks.
//   - stores only the one recipe the person pasted, not the site's catalog
//
// Whatever goes wrong at the other site is a 422, never a 502 or 504: Cloudflare, in
// front of the app, replaces the body of those with a page of its own.
//
// The server itself uses only assertSupportedUrl. The rest runs in the short-lived
// process importProcess.ts starts, whose end is what bounds the time and frees
// every socket, lookup and buffer, so nothing here has timeouts or cleans up.

const ALLOWED_HOSTS = ["arla.se", "apple.news"];

// These answer the server with a 403 from their bot protection (checked 23 December
// 2026). That is their choice to make, so they are never asked, not even by way of a
// redirect: the person copies the recipe from their own browser instead.
// The last two hold their pictures.
const REFUSING_HOSTS = ["ica.se", "bbcgoodfood.com", "icanet.se", "immediate.co.uk"];

/** Redirect hops followed before giving up. */
const MAX_REDIRECTS = 5;

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** Largest picture taken, from a page or from a person. */
export const MAX_PICTURE_BYTES = 8 * 1024 * 1024;

// Says what it is, so a site can choose to refuse it.
const USER_AGENT = "recipe-importer/1.0";

const PRIVATE_ADDRESS_MESSAGE =
  "That URL points at a private or internal network address, which this importer won't fetch.";

const TOO_LARGE_MESSAGE =
  `That page is too large to import (the importer only reads pages up to 2 MB). ${PASTE_INSTEAD}`;

// --- target validation -----------------------------------------------------

// Every IPv4 block that is not globally routable, as [network, prefix length].
// Held as data so the check is a table lookup, not a ladder of ifs.
const PRIVATE_IPV4_BLOCKS: ReadonlyArray<readonly [string, number]> = [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // private
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, incl. 169.254.169.254 cloud metadata
  ["172.16.0.0", 12], // private
  ["192.168.0.0", 16], // private
  ["100.64.0.0", 10], // CGNAT
  ["192.0.0.0", 24], // IETF protocol assignments
  ["198.18.0.0", 15], // benchmarking
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved
];

/** Strips the brackets Node's URL puts around an IPv6 host and a trailing dot. */
function unbracket(hostname: string): string {
  return hostname.replace(/^\[/, "").replace(/\]$/, "").replace(/\.$/, "");
}

/** A dotted-quad IPv4 as a 32-bit unsigned integer, or null when it isn't one. */
function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = (value << 8) | octet;
  }
  return value >>> 0;
}

function maskForPrefix(prefix: number): number {
  return prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
}

function isPrivateIPv4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  if (value === null) return false;
  return PRIVATE_IPV4_BLOCKS.some(([network, prefix]) => {
    const mask = maskForPrefix(prefix);
    return (value & mask) === ((ipv4ToInt(network) as number) & mask);
  });
}

// Every non-globally-routable IPv6 prefix, as [mask, value] on the leading 16
// bits. Masking the value rather than matching a string prefix is what makes
// the whole /10 match: fe80::/10 runs fe80-febf, so "fe80" as a prefix misses
// fe90::-febf::.
const PRIVATE_IPV6_PREFIXES: ReadonlyArray<readonly [number, number]> = [
  [0xffc0, 0xfe80], // fe80::/10 link-local
  [0xffc0, 0xfec0], // fec0::/10 site-local (deprecated, RFC 3879)
  [0xfe00, 0xfc00], // fc00::/7 unique-local
  [0xff00, 0xff00], // ff00::/8 multicast
];

// IPv6 ranges that lead to an IPv4 address through a gateway, if the network has
// one. What they carry isn't judged: no recipe site needs them.
const IPV4_GATEWAYS = new BlockList();
IPV4_GATEWAYS.addSubnet("64:ff9b::", 96, "ipv6"); // NAT64
IPV4_GATEWAYS.addSubnet("64:ff9b:1::", 48, "ipv6"); // NAT64, local use
IPV4_GATEWAYS.addSubnet("::ffff:0:0:0", 96, "ipv6"); // IPv4-translated
IPV4_GATEWAYS.addSubnet("2002::", 16, "ipv6"); // 6to4
IPV4_GATEWAYS.addSubnet("2001::", 32, "ipv6"); // Teredo

function high16Bits(ip: string): number {
  // A leading "::" means the address is zero-padded on the left, so its first
  // hextet is 0 (::1, ::ffff:a9fe:a9fe).
  const first = ip.startsWith(":") ? "0" : ip.split(":")[0];
  return /^[0-9a-f]{1,4}$/.test(first) ? parseInt(first, 16) : 0;
}

// IPv4-mapped / -compatible forms. Two shapes: the dotted one a person types
// (::ffff:127.0.0.1), and the hex one new URL() rewrites it to
// (::ffff:a9fe:a9fe) - the hex shape is what actually reaches this module for
// any URL-derived host, so both have to be understood.
const MAPPED_DOTTED = /^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/;
const MAPPED_HEX = /^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/;

function mappedIpv4(ip: string): string | null {
  const dotted = ip.match(MAPPED_DOTTED);
  if (dotted) return dotted[1];
  const hex = ip.match(MAPPED_HEX);
  if (!hex) return null;
  const n = (parseInt(hex[1], 16) << 16) | parseInt(hex[2], 16);
  return `${n >>> 24}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
}

function isPrivateIPv6(ip: string): boolean {
  const h = ip.toLowerCase().split("%")[0]; // without a zone ("fe80::1%eth0")
  const embedded = mappedIpv4(h);
  if (embedded) return isPrivateIPv4(embedded); // judge the IPv4 it carries
  if (h === "::1" || h === "::") return true; // loopback / unspecified
  if (IPV4_GATEWAYS.check(h, "ipv6")) return true;
  const high = high16Bits(h);
  return PRIVATE_IPV6_PREFIXES.some(([mask, value]) => (high & mask) === value);
}

/**
 * True for a host that is (or is a name for) a private, loopback, link-local
 * or otherwise non-public address. IP literals and the well-known internal
 * names are caught here; a public-looking name that *resolves* to a private
 * address is caught separately, after the DNS lookup.
 */
export function isBlockedHost(hostname: string): boolean {
  const h = unbracket(hostname.toLowerCase());
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  const version = isIP(h);
  if (version === 4) return isPrivateIPv4(h);
  if (version === 6) return isPrivateIPv6(h);
  return false;
}

function isOneOf(hosts: string[], hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  return hosts.some((host) => h === host || h.endsWith(`.${host}`));
}

/** Refuses a site that refuses this server, without asking it. */
function assertNotRefusing(url: URL): void {
  if (!isOneOf(REFUSING_HOSTS, url.hostname)) return;
  const site = url.hostname.replace(/^www\./, "");
  throw new RecipeImportError(`${site} doesn't let this app fetch its recipes. ${PASTE_INSTEAD}`);
}

function assertScheme(url: URL): void {
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new RecipeImportError("Only http/https URLs are supported.", 400);
  }
}

function parseUrl(rawUrl: string): URL {
  try {
    return new URL(rawUrl);
  } catch {
    throw new RecipeImportError("That doesn't look like a valid URL.", 400);
  }
}

/** Entry gate for a URL the user pasted: http(s) only, not a private/internal
 * target, and on the allowlist. */
export function assertSupportedUrl(rawUrl: string): URL {
  const url = parseUrl(rawUrl);
  assertScheme(url);
  if (isBlockedHost(url.hostname)) {
    throw new RecipeImportError(PRIVATE_ADDRESS_MESSAGE, 400);
  }
  assertNotRefusing(url);
  if (!isOneOf(ALLOWED_HOSTS, url.hostname)) {
    throw new RecipeImportError(
      `Import only supports links from ${ALLOWED_HOSTS.join(" and ")}, not ${url.hostname}. ${PASTE_INSTEAD}`,
    );
  }
  return url;
}

/**
 * Gate for a *redirect* target. Deliberately does not re-apply the host
 * allowlist: an apple.news share link 30x's to the publisher's own domain,
 * which is the whole point of following it. It does enforce the trust
 * boundary - scheme, and the private/loopback/link-local block - so an
 * allowlisted host cannot bounce the fetch at the container's own network or
 * a metadata endpoint.
 */
export function assertSafeRedirectUrl(rawUrl: string): URL {
  const url = parseUrl(rawUrl);
  assertScheme(url);
  if (isBlockedHost(url.hostname)) {
    throw new RecipeImportError(PRIVATE_ADDRESS_MESSAGE, 400);
  }
  assertNotRefusing(url);
  return url;
}

// --- fetching --------------------------------------------------------------

export interface FetchResponse {
  status: number;
  headers: { get(name: string): string | null };
  body: AsyncIterable<Uint8Array> | null;
}

/** Makes one request to `address`, the vetted IP. The URL's hostname is still
 * used for the Host header and TLS (SNI and certificate check); only the connect
 * target is pinned, so the request never resolves the name a second time. */
export type FetchLike = (url: URL, address: string, accept?: string) => Promise<FetchResponse>;

export type HostResolver = (hostname: string) => Promise<string[]>;

/** A lookup that answers every query with the one vetted address. */
function pinnedLookup(address: string): LookupFunction {
  const family = isIP(address);
  return (_hostname, options, callback) => {
    if (options.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };
}

/** The real transport: node:http(s), which can pin the address. No redirects. */
export const pinnedFetch: FetchLike = (url, address, accept = "text/html,application/xhtml+xml") =>
  new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    client
      .get(url, { headers: { "User-Agent": USER_AGENT, Accept: accept }, agent: false, lookup: pinnedLookup(address) }, (res) => {
        const get = (name: string) => {
          const value = res.headers[name];
          return Array.isArray(value) ? value.join(", ") : (value ?? null);
        };
        resolve({ status: res.statusCode ?? 0, headers: { get }, body: res });
      })
      .on("error", reject);
  });

const defaultResolve: HostResolver = async (hostname) => {
  const addresses = await lookup(hostname, { all: true });
  return addresses.map((a) => a.address);
};

/**
 * Resolves the host, refuses if *any* address it points at is private, and
 * returns the address to connect to. An allowlisted name whose A record points
 * into the container's network is blocked even though the name looks fine,
 * and because the caller connects to the returned address rather than
 * resolving again, a later DNS answer cannot change where the request goes.
 */
async function vettedAddress(url: URL, resolve: HostResolver): Promise<string> {
  const host = unbracket(url.hostname);
  if (isIP(host)) return host; // literal IP - already judged by the caller
  const addresses = await resolve(host).catch(() => {
    throw new RecipeImportError("Could not look up that URL's host. Check the link and try again.");
  });
  if (addresses.length === 0 || addresses.some((address) => isBlockedHost(address))) {
    throw new RecipeImportError(PRIVATE_ADDRESS_MESSAGE, 400);
  }
  return addresses[0];
}

/** The page as text, in the charset its header or first <meta> names. */
function decode(page: Buffer, contentType: string | null): string {
  const charset = /charset\s*=\s*["']?([\w-]+)/i;
  const named = charset.exec(contentType ?? "") ?? charset.exec(page.toString("latin1", 0, 1024));
  try {
    return new TextDecoder(named?.[1]).decode(page);
  } catch {
    return page.toString("utf8"); // a charset nobody knows
  }
}

/** The final (non-redirect) response's page, if it is one and not too large. */
async function readPage({ status, headers, body }: FetchResponse): Promise<string> {
  if (status < 200 || status > 299) {
    const refused = status === 401 || status === 403 || status === 429;
    const why = refused
      ? `That site refused to let this app fetch the page (HTTP ${status}).`
      : `Could not fetch that page (HTTP ${status}). The link may be old, or the site may have a problem.`;
    throw new RecipeImportError(`${why} ${PASTE_INSTEAD}`);
  }
  const page = await readBody(body, headers, MAX_RESPONSE_BYTES, TOO_LARGE_MESSAGE);
  return decode(page, headers.get("content-type"));
}

/** A whole response body, refused once it is over `max` bytes. */
async function readBody(
  body: FetchResponse["body"],
  headers: FetchResponse["headers"],
  max: number,
  tooLarge: string,
): Promise<Buffer> {
  if (Number(headers.get("content-length")) > max) throw new RecipeImportError(tooLarge, 413);
  // Copied into one buffer: a body can come in a million tiny pieces.
  const whole = Buffer.alloc(max);
  let size = 0;
  for await (const piece of body ?? []) {
    if (size + piece.length > max) throw new RecipeImportError(tooLarge, 413);
    whole.set(piece, size);
    size += piece.length;
  }
  return whole.subarray(0, size);
}

/** The next URL a redirect response points at, re-checked before it is used. */
function redirectTarget(res: FetchResponse, current: URL): URL {
  const location = res.headers.get("location");
  if (!location) {
    throw new RecipeImportError("That URL redirected without a destination.");
  }
  let next: URL;
  try {
    next = new URL(location, current);
  } catch {
    throw new RecipeImportError("That URL redirected to something that isn't a valid link.");
  }
  return assertSafeRedirectUrl(next.toString()); // scheme + private block on the hop
}

/** What a download needs from outside; tests inject fakes so no network is touched. */
export interface DownloadOptions {
  fetchImpl?: FetchLike;
  resolve?: HostResolver;
}

/**
 * Fetches `first`, an address already checked, following redirects *manually* so
 * every hop is re-checked: the scheme and the private/loopback/link-local block
 * apply to each target, not just the first.
 */
async function fetchFollowing(
  first: URL,
  { fetchImpl = pinnedFetch, resolve = defaultResolve }: DownloadOptions,
  accept?: string,
): Promise<{ res: FetchResponse; url: URL }> {
  let url = first;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetchImpl(url, await vettedAddress(url, resolve), accept);
    if (!REDIRECT_STATUSES.has(res.status)) return { res, url };
    url = redirectTarget(res, url);
  }
  throw new RecipeImportError("That URL redirected too many times. Try the final link.");
}

/** Downloads a page and reads its recipe. `onPage` is called between the two. */
export async function downloadRecipe(
  rawUrl: string,
  options: DownloadOptions = {},
  onPage = () => {},
): Promise<PageRecipe> {
  const download = async () => {
    const { res, url } = await fetchFollowing(assertSupportedUrl(rawUrl), options);
    return { html: await readPage(res), url };
  };
  const { html, url } = await download().catch((err) => {
    if (err instanceof RecipeImportError) throw err;
    throw new RecipeImportError("Could not reach that URL. Check the link, or try again later.");
  });
  onPage();
  return parseRecipePage(html, url.href);
}

/**
 * Downloads the picture a recipe page names. The page chose the address, and
 * pictures usually have a host of their own, so any public host will do. It gets
 * the same checks as a redirect: scheme, internal addresses, sites that refuse us.
 */
export async function downloadPicture(pictureUrl: string, options: DownloadOptions = {}): Promise<Buffer> {
  const accept = "image/webp,image/jpeg,image/png";
  const { res } = await fetchFollowing(assertSafeRedirectUrl(pictureUrl), options, accept);
  if (res.status !== 200) throw new RecipeImportError(`The picture could not be fetched (HTTP ${res.status}).`);
  return readBody(res.body, res.headers, MAX_PICTURE_BYTES, "The picture is too large.");
}
