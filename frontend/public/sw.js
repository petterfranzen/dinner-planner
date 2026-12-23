// Keeps the app itself (never anything from /api) for when there is no connection:
// the shell is fetched fresh whenever possible, and files with a hash in their name
// never change. What the person stores is handled by the app, per user.
const SHELL = "dinner-shell-1";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then(async (cache) => {
        const page = await fetch("/", { cache: "no-cache" });
        const html = await page.clone().text();
        await cache.put("/", page);
        const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
        const styles = await Promise.all(files.filter((f) => f.endsWith(".css")).map((f) => fetch(f).then((r) => r.text())));
        const inside = styles.flatMap((css) => [...css.matchAll(/url\((\/assets\/[^)]+)\)/g)].map((m) => m[1]));
        await cache.addAll([...new Set([...files, ...inside])]);
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== SHELL).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then((page) => {
          if (page.ok) {
            const copy = page.clone();
            event.waitUntil(caches.open(SHELL).then((cache) => cache.put("/", copy)));
          }
          return page;
        })
        .catch(async () => (await caches.match("/")) ?? Response.error()),
    );
  } else if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.match(event.request).then(
        (kept) =>
          kept ??
          fetch(event.request).then((file) => {
            if (file.ok) {
              const copy = file.clone();
              event.waitUntil(caches.open(SHELL).then((cache) => cache.put(event.request, copy)));
            }
            return file;
          }),
      ),
    );
  }
});
