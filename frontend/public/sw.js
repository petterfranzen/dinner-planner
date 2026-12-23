// Keeps the app itself (never anything from /api) for when there is no connection.
// The page is fetched fresh whenever possible; files with a hash in their name never
// change. What the person stores is handled by the app, per user.
const SHELL = "dinner-shell-1";
// One answer per address, whatever a server or proxy says it varies by.
const ANY = { ignoreVary: true };

/** Keeps a page with every file it needs, and lets go of the files of older versions. */
async function keep(page) {
  const cache = await caches.open(SHELL);
  const html = await page.clone().text();
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  if (files.length === 0) return; // not this app: a proxy's own page, say
  const before = await cache.match("/", ANY);
  if (before && (await before.text()) === html) return;

  const fetched = async (file) => (await cache.match(file, ANY)) ?? (await cache.add(file), cache.match(file, ANY));
  const styles = await Promise.all(files.filter((f) => f.endsWith(".css")).map((f) => fetched(f).then((r) => r.text())));
  const inside = styles.flatMap((css) => [...css.matchAll(/url\(["']?(\/assets\/[^)"']+)/g)].map((m) => m[1]));
  const needed = [...new Set([...files, ...inside])];
  await Promise.all(needed.map(fetched));
  await cache.put("/", page); // last, so that a page is only kept once it can open
  for (const { url } of await cache.keys()) {
    const { pathname } = new URL(url);
    if (pathname !== "/" && !needed.includes(pathname)) await cache.delete(pathname);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    fetch("/", { cache: "no-cache" })
      .then(keep)
      .then(() => self.skipWaiting()),
  );
});

// Only this version's cache stays: after a change of name the old one would go on answering offline.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== SHELL).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).then(
        async (page) => {
          // The server is away behind its proxy: the kept page can still show what this device has.
          if (page.status >= 500) return (await caches.match("/", ANY)) ?? page;
          if (page.ok) event.waitUntil(keep(page.clone()).catch(() => {}));
          return page;
        },
        async () => (await caches.match("/", ANY)) ?? Response.error(),
      ),
    );
  } else if (url.pathname.startsWith("/assets/")) {
    event.respondWith(caches.match(request, ANY).then((kept) => kept ?? fetch(request)));
  }
});
