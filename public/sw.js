/* NousPixel — service worker.
 * Estrategia:
 * - Navegaciones/HTML: network-first (para no servir versiones viejas
 *   tras un despliegue).
 * - Estáticos versionados (/_next/static/*, /opencv/opencv.js, /icons/*,
 *   /manifest.json): cache-first.
 * - NUNCA se cachean URLs de huggingface.co: los modelos de quitar
 *   fondo ya usan Cache Storage directamente desde la app.
 * - En activate se borran las cachés con otro nombre.
 * Subir CACHE_NAME en cada versión con cambios de estáticos.
 */
const CACHE_NAME = "nouspixel-v1.8.10";
const STATIC_CACHE_URLS = ["/", "/manifest.json", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        // Si algún recurso no está disponible, no se bloquea la
        // instalación: el resto se cachea bajo demanda en fetch.
        Promise.allSettled(STATIC_CACHE_URLS.map((url) => cache.add(url))),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

function isCacheFirst(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname === "/opencv/opencv.js" ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.json"
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // Nunca cachear los modelos de huggingface.co (los gestiona la app).
  if (url.hostname.endsWith("huggingface.co")) return;
  if (request.mode === "navigate" || request.headers.get("accept")?.includes("text/html")) {
    // Network-first para navegaciones/HTML.
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          return response;
        })
        .catch(() => caches.match(request)),
    );
    return;
  }
  if (isCacheFirst(url)) {
    // Cache-first para estáticos versionados.
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ??
          fetch(request).then((response) => {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            return response;
          }),
      ),
    );
  }
});
