import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";
import { duringPhase } from "../phase.js";
import { parsePage, type ParsePageOptions } from "./parsePage.js";
import { RecipeImportError, type PageRecipe } from "./recipePage.js";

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

const ALLOWED_HOSTS = ["bbcgoodfood.com", "arla.se", "apple.news"];

/** Redirect hops followed before giving up. */
const MAX_REDIRECTS = 5;

// Hard ceiling on the response body we will read, so one page (or a hostile
// / looping response) cannot exhaust the container's memory.
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB

// Each piece of a body costs time on the main thread, however small it is. A
// normal 2 MB page comes in about 1500 at most (one per packet); a hostile one
// could send a byte each.
const MAX_RESPONSE_CHUNKS = 5_000;

// Whole-request wall clock. Apple News short links and a slow origin fit well
// inside this; a black-holed connect does not.
const FETCH_TIMEOUT_MS = 15_000;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const BROWSER_HEADERS: Record<string, string> = {
  // A plain fetch UA gets blocked/soft-blocked by some sites; a normal
  // browser UA is enough to get the same HTML a person's browser sees.
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml",
};

const PRIVATE_ADDRESS_MESSAGE =
  "That URL points at a private or internal network address, which this importer won't fetch.";

const TOO_LARGE_MESSAGE =
  "That page is too large to import (the importer only reads pages up to 2 MB).";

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

function isAllowedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^www\./, "");
  return ALLOWED_HOSTS.some((allowed) => h === allowed || h.endsWith(`.${allowed}`));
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
  if (!isAllowedHost(url.hostname)) {
    throw new RecipeImportError(
      `Import only supports links from ${ALLOWED_HOSTS.join(", ")} for now. ` +
        `Got: ${url.hostname}. Add the recipe manually instead.`,
      400,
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
  return url;
}

// --- fetching --------------------------------------------------------------

export interface FetchInit {
  redirect: "manual";
  signal: AbortSignal;
  headers: Record<string, string>;
  /** The vetted IP to connect to. The URL's hostname is still used for the
   * Host header and TLS (SNI and certificate check); only the connect target
   * is pinned, so the request never resolves the name a second time. */
  address: string;
}

export interface FetchResponse {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  body: ReadableStream<Uint8Array> | null;
  text(): Promise<string>;
}

export type FetchLike = (url: string, init: FetchInit) => Promise<FetchResponse>;

export type HostResolver = (hostname: string) => Promise<string[]>;

/** A lookup that answers every query with the one vetted address. */
function pinnedLookup(address: string): LookupFunction {
  const family = isIP(address);
  return (_hostname, options, callback) => {
    if (options.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };
}

/**
 * The real transport: one request (no redirect following) to `init.address`,
 * using node:http(s) so the connect address can be pinned while the hostname
 * still drives Host, SNI and certificate validation. A fresh agent per request
 * means no pooled socket from another lookup is ever reused.
 */
export const pinnedFetch: FetchLike = (rawUrl, init) =>
  new Promise((resolve, reject) => {
    const url = new URL(rawUrl);
    const client = url.protocol === "https:" ? https : http;
    const req = client.request(
      url,
      { headers: init.headers, signal: init.signal, agent: false, lookup: pinnedLookup(init.address) },
      (res) => {
        const status = res.statusCode ?? 0;
        const body = Readable.toWeb(res) as ReadableStream<Uint8Array>;
        resolve({
          status,
          ok: status >= 200 && status < 300,
          headers: {
            get(name) {
              const value = res.headers[name.toLowerCase()];
              return Array.isArray(value) ? value.join(", ") : (value ?? null);
            },
          },
          body,
          text: () => new Response(body).text(),
        });
      },
    );
    req.on("error", reject);
    req.end();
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
async function vettedAddress(url: URL, { deps: { resolve }, signal }: FetchContext): Promise<string> {
  const host = unbracket(url.hostname);
  if (isIP(host)) return host; // literal IP - already judged by the caller
  let addresses: string[];
  try {
    // A lookup can't be cancelled, but the import needn't wait for a slow one.
    const outOfTime = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    addresses = await Promise.race([resolve(host), outOfTime]);
  } catch {
    if (signal.aborted) throw signal.reason;
    throw new RecipeImportError(
      "Could not look up that URL's host. Check the link and try again.",
      502,
    );
  }
  if (addresses.length === 0 || addresses.some((address) => isBlockedHost(address))) {
    throw new RecipeImportError(PRIVATE_ADDRESS_MESSAGE, 400);
  }
  return addresses[0];
}

/** Reads the body, bailing out as soon as it exceeds the cap. */
async function readBodyCapped(res: FetchResponse, maxBytes: number): Promise<string> {
  const declared = res.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) {
    throw new RecipeImportError(TOO_LARGE_MESSAGE, 413);
  }
  const body = res.body;
  if (!body || typeof body.getReader !== "function") {
    return readWholeBody(res, maxBytes);
  }
  return readStreamCapped(body.getReader(), maxBytes);
}

async function readWholeBody(res: FetchResponse, maxBytes: number): Promise<string> {
  const text = await res.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new RecipeImportError(TOO_LARGE_MESSAGE, 413);
  }
  return text;
}

async function readStreamCapped(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxBytes: number,
): Promise<string> {
  // Copied into one buffer: a small piece can keep a far larger one alive.
  let page = Buffer.alloc(Math.min(64 * 1024, maxBytes));
  let total = 0;
  let chunks = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      chunks += 1;
      if (total + value.byteLength > maxBytes || chunks > MAX_RESPONSE_CHUNKS) {
        throw new RecipeImportError(TOO_LARGE_MESSAGE, 413);
      }
      if (total + value.byteLength > page.length) {
        const larger = Buffer.alloc(Math.min(maxBytes, Math.max(page.length * 2, total + value.byteLength)));
        page.copy(larger, 0, 0, total);
        page = larger;
      }
      page.set(value, total);
      total += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return page.toString("utf8", 0, total);
}

interface FetchDeps {
  fetchImpl: FetchLike;
  resolve: HostResolver;
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
}

/** One hop's needs: the injected seams plus the shared abort signal. */
interface FetchContext {
  deps: FetchDeps;
  signal: AbortSignal;
}

/** The next URL a redirect response points at, re-checked before it is used. */
function redirectTarget(res: FetchResponse, current: URL): URL {
  const location = res.headers.get("location");
  if (!location) {
    throw new RecipeImportError("That URL redirected without a destination.", 502);
  }
  let next: URL;
  try {
    next = new URL(location, current);
  } catch {
    throw new RecipeImportError("That URL redirected to something that isn't a valid link.", 502);
  }
  return assertSafeRedirectUrl(next.toString()); // scheme + private block on the hop
}

/** Maps any thrown value to the 502 RecipeImportError the API returns. */
function asImportError(err: unknown): RecipeImportError {
  if (err instanceof RecipeImportError) return err;
  const aborted = (err as { name?: string }).name === "AbortError";
  return new RecipeImportError(
    aborted
      ? "That page took too long to respond. Try again, or add the recipe manually."
      : "Could not reach that URL. Check the link and your internet connection.",
    502,
  );
}

/** The final (non-redirect) response's body, or a 502 when the fetch failed. */
async function finalBody(res: FetchResponse, maxBytes: number): Promise<string> {
  if (!res.ok) {
    throw new RecipeImportError(
      `Could not fetch that page (HTTP ${res.status}). It may have moved or be blocking automated requests.`,
      502,
    );
  }
  return readBodyCapped(res, maxBytes);
}

/** Resolves the host and issues one request, following redirects manually. */
async function requestHop(url: URL, ctx: FetchContext): Promise<FetchResponse> {
  const address = await vettedAddress(url, ctx);
  return ctx.deps.fetchImpl(url.toString(), {
    redirect: "manual",
    signal: ctx.signal,
    headers: BROWSER_HEADERS,
    address,
  });
}

/** Walks the redirect chain, re-checking every hop, and returns the final body. */
async function followRedirects(start: URL, ctx: FetchContext): Promise<string> {
  let url = start;
  for (let hop = 0; hop <= ctx.deps.maxRedirects; hop++) {
    const res = await requestHop(url, ctx);
    if (!REDIRECT_STATUSES.has(res.status)) return finalBody(res, ctx.deps.maxBytes);
    await res.body?.cancel().catch(() => undefined); // release the hop's connection
    url = redirectTarget(res, url);
  }
  throw new RecipeImportError("That URL redirected too many times. Try the final link.", 502);
}

/**
 * Fetches `rawUrl` following redirects *manually* so every hop is re-checked:
 * the scheme and the private/loopback/link-local block apply to each target,
 * not just the URL the user pasted. The whole request shares one abort signal
 * (the timeout) and one size cap.
 */
async function fetchHtml(rawUrl: string, deps: FetchDeps): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs);
  try {
    return await followRedirects(assertSupportedUrl(rawUrl), { deps, signal: controller.signal });
  } catch (err) {
    throw asImportError(err);
  } finally {
    clearTimeout(timer);
  }
}

// --- public API ------------------------------------------------------------

export interface ImportedRecipe extends PageRecipe {
  sourceUrl: string;
  sourceSite: string;
}

/** Overridable seams (fetch, DNS resolver, limits) - the defaults are the
 * real ones; tests inject fakes so no network is touched. */
export interface RecipeImportOptions {
  fetchImpl?: FetchLike;
  resolve?: HostResolver;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  parse?: ParsePageOptions;
}

export async function importRecipeFromUrl(
  rawUrl: string,
  options: RecipeImportOptions = {},
): Promise<ImportedRecipe> {
  const url = assertSupportedUrl(rawUrl);
  const deps: FetchDeps = {
    fetchImpl: options.fetchImpl ?? pinnedFetch,
    resolve: options.resolve ?? defaultResolve,
    timeoutMs: options.timeoutMs ?? FETCH_TIMEOUT_MS,
    maxBytes: options.maxBytes ?? MAX_RESPONSE_BYTES,
    maxRedirects: options.maxRedirects ?? MAX_REDIRECTS,
  };
  return duringPhase(`importing a recipe from ${url.hostname}`, () =>
    fetchAndParse(url, rawUrl, deps, options.parse),
  );
}

// rawUrl is carried through rather than re-derived from `url`: it's what
// gets stored as sourceUrl, and URL parsing normalises things (trailing
// slashes, default ports, escaping) that would otherwise silently change
// what the recipe records as its source.
async function fetchAndParse(
  url: URL,
  rawUrl: string,
  deps: FetchDeps,
  parse?: ParsePageOptions,
): Promise<ImportedRecipe> {
  const recipe = await parsePage(await fetchHtml(rawUrl, deps), parse);
  return { ...recipe, sourceUrl: rawUrl, sourceSite: url.hostname.replace(/^www\./, "") };
}
