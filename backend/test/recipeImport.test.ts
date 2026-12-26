import { describe, it, expect } from "@jest/globals";
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import {
  assertSupportedUrl,
  assertSafeRedirectUrl,
  isBlockedHost,
  downloadRecipe,
  pinnedFetch,
  RecipeImportError,
  type FetchLike,
  type HostResolver,
} from "../src/services/recipeImport.js";

// No network is touched: every test injects a fake fetch and a fake DNS
// resolver, so these run offline and deterministically.
const PUBLIC_IP = "93.184.216.34";
const publicResolver: HostResolver = async () => [PUBLIC_IP];

function response(
  body: string,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(body, {
    status: init.status ?? 200,
    headers: { "content-type": "text/html; charset=utf-8", ...(init.headers ?? {}) },
  });
}

function redirect(location: string, status = 302): Response {
  return new Response(null, { status, headers: { location } });
}

/** A fetch that hands back the queued responses in order. */
function queuedFetch(responses: Response[]): FetchLike {
  let i = 0;
  return async () => {
    if (i >= responses.length) throw new Error("fetch called more times than the test queued");
    return responses[i++];
  };
}

const RECIPE_JSON = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "Recipe",
  name: "Pannkaka",
  recipeYield: "4",
  recipeIngredient: ["2 dl vetemjöl", "3 dl mjölk"],
  recipeInstructions: [{ "@type": "HowToStep", text: "Vispa ihop allt." }],
});

function pageWithLdJson(typeAttribute: string, json = RECIPE_JSON): string {
  return `<!doctype html><html><head><script type="${typeAttribute}">${json}</script></head><body>ok</body></html>`;
}

describe("assertSupportedUrl - scheme checks", () => {
  it("accepts http and https", () => {
    expect(assertSupportedUrl("https://www.arla.se/recept/pannkaka/").protocol).toBe(
      "https:",
    );
    expect(assertSupportedUrl("http://arla.se/recept/pannkaka/").protocol).toBe("http:");
  });

  it.each(["ftp://bbcgoodfood.com/x", "file:///etc/passwd", "javascript:alert(1)"])(
    "rejects the non-http(s) scheme %s",
    (url) => {
      expect(() => assertSupportedUrl(url)).toThrow(/only http\/https/i);
    },
  );

  it.each(["https://www.ica.se/recept/x-1/", "https://ica.se./x", "https://www.bbcgoodfood.com/recipes/x"])(
    "sends %s, which refuses this server, on to pasting",
    (url) => {
      expect(() => assertSupportedUrl(url)).toThrow(/doesn't let this app fetch.*paste it under "Paste a copied recipe"/i);
    },
  );

  it("rejects something that is not a URL at all", () => {
    expect(() => assertSupportedUrl("not a url")).toThrow(RecipeImportError);
  });
});

describe("assertSupportedUrl - host allowlist", () => {
  it.each([
    "https://arla.se/recept/x",
    "https://www.arla.se/recept/x",
    "https://apple.news/abc",
  ])("accepts the allowlisted host %s", (url) => {
    expect(() => assertSupportedUrl(url)).not.toThrow();
  });

  it.each([
    "https://evil.com/recipes/x",
    "https://arla.se.evil.com/x", // suffix spoof
    "https://notarla.se/x", // substring spoof
    "https://notica.se/x",
    "https://apple.news.evil.com/x",
  ])("rejects the off-allowlist host %s", (url) => {
    expect(() => assertSupportedUrl(url)).toThrow(/only supports links from/i);
  });
});

describe("assertSupportedUrl - private, loopback and link-local targets", () => {
  it.each([
    "http://127.0.0.1/",
    "http://127.1.2.3/",
    "http://localhost/",
    "http://foo.localhost/",
    "http://0.0.0.0/",
    "http://10.0.0.5/",
    "http://172.16.0.9/",
    "http://172.31.255.255/",
    "http://192.168.1.1/",
    "http://100.64.0.1/", // CGNAT
    "http://169.254.169.254/latest/meta-data/", // cloud metadata
    "http://[::1]/",
    "http://[fe80::1]/",
    "http://[fe90::1]/", // link-local is the whole fe80::/10, not just "fe80"
    "http://[febf::1]/",
    "http://[fec0::1]/", // deprecated site-local, still not globally routable
    "http://[fd00::1]/",
    "http://[::ffff:169.254.169.254]/", // IPv4-mapped metadata endpoint
  ])("blocks the private target %s", (url) => {
    expect(() => assertSupportedUrl(url)).toThrow(/private or internal/i);
  });

  // The rule this guard implements: a host is blocked when the address it
  // points at is loopback, unspecified, link-local (fe80::/10), deprecated
  // site-local (fec0::/10), unique-local (fc00::/7), multicast (ff00::/8), or
  // an IPv4-mapped/compatible form whose embedded IPv4 is itself private.
  // Everything else - a genuinely globally routable address - is left alone.
  it("blocks the whole fe80::/10 link-local range, not just the fe80 prefix", () => {
    for (const host of ["fe80::1", "fe9a::1", "fe90::1", "febf::1", "fe80::abcd:1:2:3"]) {
      expect(isBlockedHost(host)).toBe(true);
    }
  });

  it("blocks the other non-public IPv6 ranges and the unspecified address", () => {
    for (const host of ["::", "::1", "fc00::1", "fd12:3456:789a::1", "fec0::1", "feff::1", "ff02::1"]) {
      expect(isBlockedHost(host)).toBe(true);
    }
  });

  it("blocks IPv4-mapped and -compatible addresses in both shapes", () => {
    // Dotted, as a person writes it.
    for (const host of ["::ffff:127.0.0.1", "::ffff:169.254.169.254", "::ffff:10.0.0.5", "::ffff:192.168.1.1"]) {
      expect(isBlockedHost(host)).toBe(true);
    }
    // Hex, which is what new URL() rewrites the dotted form to - the shape a
    // URL-derived host actually arrives in.
    for (const host of ["::ffff:7f00:1", "::ffff:a9fe:a9fe", "::ffff:0a00:5", "::ffff:c0a8:101"]) {
      expect(isBlockedHost(host)).toBe(true);
    }
  });

  it.each([
    ["64:ff9b::a9fe:a9fe", true], // NAT64 to 169.254.169.254
    ["64:ff9b::808:808", true], // the whole range, whatever it carries
    ["64:ff9b:0:0:0:1::", false], // just past the /96
    ["64:ff9b:1::1", true],
    ["64:ff9b:1:ffff::1", true],
    ["64:ff9b:2::1", false],
    ["::ffff:0:7f00:1", true], // IPv4-translated
    ["2002:7f00:1::", true], // 6to4 to 127.0.0.1
    ["2002:ffff::1", true],
    ["2001:0:a17:5::1", true], // Teredo
    ["2001:1::1", false],
    ["2003::1", false],
    ["198.17.255.255", false],
    ["198.18.0.0", true],
    ["198.19.255.255", true],
    ["198.20.0.0", false],
    ["191.255.255.255", false],
    ["192.0.0.0", true],
    ["192.0.0.255", true],
    ["192.0.1.0", false],
    ["::ffff:198.18.0.1", true],
    ["::1%lo", true],
    ["fe80::1%eth0", true],
  ])("isBlockedHost(%s) is %s", (host, blocked) => {
    expect(isBlockedHost(host)).toBe(blocked);
    const literal = host.includes(":") ? `[${host}]` : host;
    if (blocked && !host.includes("%")) {
      expect(() => assertSafeRedirectUrl(`http://${literal}/`)).toThrow(/private or internal/i);
    }
  });

  it("leaves a public address reachable", () => {
    expect(isBlockedHost("2001:4860:4860::8888")).toBe(false);
    expect(isBlockedHost("2606:4700::1111")).toBe(false);
    expect(isBlockedHost("2a00:1450:400f:80d::200e")).toBe(false);
    // A mapped address is judged on the IPv4 it carries, not blanket-blocked.
    expect(isBlockedHost("::ffff:5db8:d822")).toBe(false); // ::ffff:93.184.216.34
  });

  it("isBlockedHost classifies public hosts as reachable", () => {
    expect(isBlockedHost("127.0.0.1")).toBe(true);
    expect(isBlockedHost("169.254.169.254")).toBe(true);
    expect(isBlockedHost("::1")).toBe(true);
    expect(isBlockedHost("bbcgoodfood.com")).toBe(false);
    expect(isBlockedHost("93.184.216.34")).toBe(false);
  });
});

describe("assertSafeRedirectUrl - the redirect gate", () => {
  it("allows a non-allowlisted public publisher (the apple.news case)", () => {
    expect(assertSafeRedirectUrl("https://publisher.example.com/recipe").hostname).toBe(
      "publisher.example.com",
    );
  });

  it("still blocks a private address on a hop", () => {
    expect(() => assertSafeRedirectUrl("http://127.0.0.1/")).toThrow(/private or internal/i);
  });

  it("still blocks a non-http(s) scheme on a hop", () => {
    expect(() => assertSafeRedirectUrl("file:///etc/passwd")).toThrow(/only http\/https/i);
  });
});

describe("downloadRecipe - redirects are re-checked", () => {
  it.each([
    "http://127.0.0.1/admin",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.1.2.3/",
    "http://[fe90::1]/", // the redirect gate has no allowlist, so this is the live bypass
    "http://[::ffff:169.254.169.254]/latest/meta-data/",
  ])(
    "refuses a redirect to %s",
    async (target) => {
      const fetchImpl = queuedFetch([redirect(target)]);
      await expect(
        downloadRecipe("https://apple.news/abc", { fetchImpl, resolve: publicResolver }),
      ).rejects.toMatchObject({ status: 400 });
    },
  );

  it("refuses a redirect whose hostname resolves to a private address", async () => {
    const fetchImpl = queuedFetch([redirect("https://publisher.example.com/recipe")]);
    const resolve: HostResolver = async (host) =>
      host === "publisher.example.com" ? ["10.0.0.7"] : [PUBLIC_IP];
    await expect(
      downloadRecipe("https://apple.news/abc", { fetchImpl, resolve }),
    ).rejects.toThrow(/private or internal/i);
  });

  it("follows a redirect to an off-allowlist publisher that is genuinely public", async () => {
    const fetchImpl = queuedFetch([
      redirect("https://publisher.example.com/recipe"),
      response(pageWithLdJson("application/ld+json")),
    ]);
    const recipe = await downloadRecipe("https://apple.news/abc", {
      fetchImpl,
      resolve: publicResolver,
    });
    expect(recipe.title).toBe("Pannkaka");
  });

  it("never asks a site that refuses this server, also not after a redirect", async () => {
    const asked: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      asked.push(url.hostname);
      return redirect("https://www.bbcgoodfood.com/recipes/x");
    };
    await expect(
      downloadRecipe("https://apple.news/abc", { fetchImpl, resolve: publicResolver }),
    ).rejects.toMatchObject({ status: 422, message: expect.stringContaining("bbcgoodfood.com doesn't let this app") });
    expect(asked).toEqual(["apple.news"]);
  });

  it("gives up after too many redirects", async () => {
    const fetchImpl = queuedFetch(["a", "b", "c", "d", "e", "f"].map((path) => redirect(`https://apple.news/${path}`)));
    await expect(
      downloadRecipe("https://apple.news/start", {
        fetchImpl,
        resolve: publicResolver,
      }),
    ).rejects.toThrow(/too many times/i);
  });
});

describe("downloadRecipe - DNS resolution guard", () => {
  it("blocks an allowlisted host that resolves to a private address (rebinding)", async () => {
    const fetchImpl = queuedFetch([response(pageWithLdJson("application/ld+json"))]);
    const resolve: HostResolver = async () => ["10.0.0.5"];
    await expect(
      downloadRecipe("https://www.arla.se/recept/x", { fetchImpl, resolve }),
    ).rejects.toThrow(/private or internal/i);
  });

  it("imports normally when the host resolves to a public address", async () => {
    const fetchImpl = queuedFetch([response(pageWithLdJson("application/ld+json"))]);
    const recipe = await downloadRecipe("https://www.arla.se/recept/x", {
      fetchImpl,
      resolve: publicResolver,
    });
    expect(recipe.ingredients.map((i) => i.name)).toEqual(["vetemjöl", "mjölk"]);
  });
});

describe("downloadRecipe - response size cap", () => {
  const download = (body: string, headers = {}) =>
    downloadRecipe("https://arla.se/recept/x", {
      fetchImpl: async () => new Response(body, { headers }),
      resolve: publicResolver,
    });
  const page = pageWithLdJson("application/ld+json");
  const LIMIT = 2 * 1024 * 1024;
  const filled = page + " ".repeat(LIMIT - Buffer.byteLength(page));

  it("reads a page of exactly 2 MB, and refuses one byte more", async () => {
    expect((await download(filled)).title).toBe("Pannkaka");
    await expect(download(`${filled} `)).rejects.toMatchObject({ status: 413 });
  });

  it("refuses early when content-length already exceeds the cap", async () => {
    await expect(download(page, { "content-length": String(LIMIT + 1) })).rejects.toMatchObject({ status: 413 });
  });
});

describe("downloadRecipe - charsets", () => {
  const html = pageWithLdJson("application/ld+json", RECIPE_JSON.replace("Pannkaka", "Köttbullar på fat"));
  const latin1 = (text: string) => Buffer.from(text, "latin1");
  it.each([
    ["ISO-8859-1 in the header", latin1(html), "text/html; charset=ISO-8859-1"],
    ["ISO-8859-1 in the page", latin1(`<meta charset="iso-8859-1">${html}`), "text/html"],
    ["none named", Buffer.from(html), "text/html"],
    ["an unknown one", Buffer.from(html), "text/html; charset=nonsense"],
  ])("%s", async (_name, body, type) => {
    const fetchImpl = async () => new Response(body, { headers: { "content-type": type } });
    expect((await downloadRecipe("https://arla.se/x", { fetchImpl, resolve: publicResolver })).title).toBe("Köttbullar på fat");
  });
});

describe("downloadRecipe - JSON-LD extraction", () => {
  it("doesn't believe a page that serves thousands", async () => {
    const page = (recipeYield: string) => response(`<script type="application/ld+json">${JSON.stringify({ "@type": "Recipe", name: "Soppa", recipeIngredient: ["1 lök"], recipeYield })}</script>`);
    const servings = async (recipeYield: string) => (await downloadRecipe("https://www.arla.se/recept/x", { fetchImpl: queuedFetch([page(recipeYield)]), resolve: publicResolver })).servings;
    expect(await servings("999")).toBe(999);
    expect(await servings("1000")).toBe(await servings("some"));
  });

  it("reads a plain application/ld+json block", async () => {
    const fetchImpl = queuedFetch([response(pageWithLdJson("application/ld+json"))]);
    const recipe = await downloadRecipe("https://www.arla.se/recept/x", {
      fetchImpl,
      resolve: publicResolver,
    });
    expect(recipe.title).toBe("Pannkaka");
    expect(recipe.servings).toBe(4);
    expect(recipe.ingredients).toHaveLength(2);
  });

  it("REGRESSION: reads the +-entity-encoded type arla.se emits (ld&#x2B;json)", async () => {
    const fetchImpl = queuedFetch([response(pageWithLdJson("application/ld&#x2B;json"))]);
    const recipe = await downloadRecipe("https://arla.se/recept/pannkaka/", {
      fetchImpl,
      resolve: publicResolver,
    });
    expect(recipe.title).toBe("Pannkaka");
    expect(recipe.ingredients).toHaveLength(2);
  });

  it.each([
    "application/ld+json",
    "application/ld&#43;json",
    "application/ld&plus;json",
  ])("tolerates the equivalent encoding form %s", async (typeAttribute) => {
    const fetchImpl = queuedFetch([response(pageWithLdJson(typeAttribute))]);
    const recipe = await downloadRecipe("https://arla.se/recept/pannkaka/", {
      fetchImpl,
      resolve: publicResolver,
    });
    expect(recipe.title).toBe("Pannkaka");
  });

  it("fails cleanly when the page has no recipe JSON-LD", async () => {
    const fetchImpl = queuedFetch([response("<html><body>no structured data here</body></html>")]);
    await expect(
      downloadRecipe("https://www.arla.se/recept/x", {
        fetchImpl,
        resolve: publicResolver,
      }),
    ).rejects.toMatchObject({ status: 422 });
  });
});

describe("downloadRecipe - upstream failures are a 422", () => {
  it.each([401, 403, 429, 500, 502, 504])("says so plainly when the site answers %i, and what to do instead", async (status) => {
    const fetchImpl = queuedFetch([response("no", { status })]);
    const error = await downloadRecipe("https://arla.se/x", { fetchImpl, resolve: publicResolver }).catch((err) => err);
    expect(error.status).toBe(422);
    expect(error.message).toContain(`HTTP ${status}`);
    expect(error.message).toMatch(status < 500 ? /refused/ : /Could not fetch/);
    expect(error.message).toContain('paste it under "Paste a copied recipe"');
  });

  it("maps a failed name lookup and a broken redirect to a 422", async () => {
    const resolve: HostResolver = async () => {
      throw new Error("ENOTFOUND");
    };
    await expect(downloadRecipe("https://arla.se/x", { fetchImpl: queuedFetch([]), resolve })).rejects.toMatchObject({ status: 422 });
    const nowhere = queuedFetch([new Response(null, { status: 302 })]);
    await expect(downloadRecipe("https://arla.se/x", { fetchImpl: nowhere, resolve: publicResolver })).rejects.toMatchObject({ status: 422 });
  });

  it("maps a non-ok response to a 422", async () => {
    const fetchImpl = queuedFetch([response("nope", { status: 503 })]);
    await expect(
      downloadRecipe("https://www.arla.se/recept/x", {
        fetchImpl,
        resolve: publicResolver,
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("maps a transport failure to a 422", async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error("ECONNREFUSED");
    };
    await expect(
      downloadRecipe("https://www.arla.se/recept/x", {
        fetchImpl,
        resolve: publicResolver,
      }),
    ).rejects.toMatchObject({ status: 422 });
  });
});

describe("downloadRecipe - connects only to the vetted address (DNS rebinding)", () => {
  it("never reaches the private answer a second lookup would give", async () => {
    // First answer public, every later answer private: the classic rebinding
    // shape. A transport that resolved the name again would land on 10.0.0.9.
    let lookups = 0;
    const resolve: HostResolver = async () => (lookups++ === 0 ? [PUBLIC_IP] : ["10.0.0.9"]);
    const connectedTo: string[] = [];
    const fetchImpl: FetchLike = async (_url, address) => {
      connectedTo.push(address);
      return response(pageWithLdJson("application/ld+json"));
    };

    const recipe = await downloadRecipe("https://www.arla.se/recept/x", {
      fetchImpl,
      resolve,
    });

    expect(recipe.title).toBe("Pannkaka");
    expect(connectedTo).toEqual([PUBLIC_IP]);
    expect(lookups).toBe(1);
  });

  it("pins each redirect hop to that hop's own vetted address", async () => {
    const resolve: HostResolver = async (host) =>
      host === "publisher.example.com" ? ["93.184.216.35"] : [PUBLIC_IP];
    const connectedTo: string[] = [];
    const responses = [
      redirect("https://publisher.example.com/recipe"),
      response(pageWithLdJson("application/ld+json")),
    ];
    const fetchImpl: FetchLike = async (url, address) => {
      connectedTo.push(`${url.hostname}=${address}`);
      return responses.shift() as Response;
    };

    await downloadRecipe("https://apple.news/abc", { fetchImpl, resolve });
    expect(connectedTo).toEqual([`apple.news=${PUBLIC_IP}`, "publisher.example.com=93.184.216.35"]);
  });
});

describe("pinnedFetch - the real transport", () => {
  it("connects to the given address and keeps the URL's hostname as Host", async () => {
    // .invalid never resolves (RFC 6761), so this only succeeds if the
    // transport skips DNS and uses the pinned address.
    let seenHost: string | undefined;
    const server = http.createServer((req, res) => {
      seenHost = req.headers.host;
      res.writeHead(302, { location: "/next" }).end();
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    try {
      const res = await pinnedFetch(new URL(`http://rebind.invalid:${port}/recipe`), "127.0.0.1");
      expect(res.status).toBe(302); // redirects are returned, not followed
      expect(res.headers.get("location")).toBe("/next");
      expect(seenHost).toBe(`rebind.invalid:${port}`);
    } finally {
      await new Promise((done) => server.close(done));
    }
  });

  it("sends the URL's hostname as TLS SNI while connecting to the pinned address", async () => {
    // A bare TCP server: read the TLS ClientHello, check the SNI, hang up.
    let hello = Buffer.alloc(0);
    const server = net.createServer((socket) => {
      socket.once("data", (chunk) => {
        hello = chunk;
        socket.destroy();
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    try {
      await expect(
        pinnedFetch(new URL(`https://rebind.invalid:${port}/recipe`), "127.0.0.1"),
      ).rejects.toThrow();
      expect(hello.includes(Buffer.from("rebind.invalid"))).toBe(true);
    } finally {
      await new Promise((done) => server.close(done));
    }
  });
});
