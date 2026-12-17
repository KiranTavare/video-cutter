const CACHE = "video-cutter-v2";
const SHELL = ["./", "./index.html", "./app.js", "./cutter-core.js", "./ffmpeg.js",
  "./814.ffmpeg.js", "./manifest.json", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

/* Pages come from the network first, so an updated app is never stale;
   the engine files come from the cache first, because they are large and never change. */
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const nav = e.request.mode === "navigate";
  if (nav) {
    e.respondWith(
      fetch(e.request).then((resp) => {
        const copy = resp.clone();
        caches.open(CACHE).then((c) => c.put("./index.html", copy));
        return resp;
      }).catch(() => caches.match("./index.html").then((hit) => hit || caches.match("./")))
    );
    return;
  }
  e.respondWith(
    caches.match(e.request).then((hit) => {
      if (hit) return hit;
      return fetch(e.request).then((resp) => {
        try {
          const url = new URL(e.request.url);
          if (url.hostname.endsWith("jsdelivr.net") || url.origin === self.location.origin) {
            const copy = resp.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy));
          }
        } catch (err) { /* ignore */ }
        return resp;
      }).catch(() => new Response("", { status: 504 }));
    })
  );
});
