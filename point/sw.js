/* 돈 프리미어 포인트 — 오프라인 셸 캐시
 * 화면(HTML/CSS/아이콘)만 캐시하고, 장부 데이터(/api/)는 항상 네트워크로 보낸다.
 */
const CACHE = "donpremier-point-v4";
const SHELL = [
  "./",
  "./index.html",
  "./check.html",
  "./master.html",
  "./manifest.json",
  "./assets/qrcode.min.js",
  "./icon-192.png",
  "./icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL).catch(() => undefined)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  /* 장부 API·외부(Worker) 요청은 절대 캐시하지 않는다 */
  if (url.origin !== self.location.origin || url.pathname.indexOf("/api/") >= 0) return;

  /* 화면 이동은 최신 HTML 우선, 실패하면 캐시 */
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req, { cache: "reload" })
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => undefined);
          return res;
        })
        .catch(() => caches.match("./index.html").then((r) => r || caches.match("./")))
    );
    return;
  }

  /* 그 밖의 정적 파일은 캐시 우선 + 뒤에서 갱신 */
  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) {
        fetch(req).then((res) => {
          if (res && res.ok) caches.open(CACHE).then((c) => c.put(req, res)).catch(() => undefined);
        }).catch(() => undefined);
        return hit;
      }
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => undefined);
        }
        return res;
      }).catch(() => caches.match("./index.html"));
    })
  );
});
