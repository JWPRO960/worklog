// 서비스 워커: 앱 화면 캐시 + 푸시 알림 수신
const CACHE = "worklog-v9";
const SHELL = ["./", "index.html", "style.css", "app.js", "annotate.js", "config.js", "manifest.webmanifest", "holidays.json", "icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
// 앱 파일: 저장해 둔 걸 바로 보여주고 뒤에서 최신 버전을 받아둠 (다음에 열 때 반영)
// 라이브러리(jsdelivr): 한 번 받으면 저장본 사용
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  const sameOrigin = url.origin === location.origin;
  const isLib = url.hostname === "cdn.jsdelivr.net";
  if (!sameOrigin && !isLib) return; // Supabase 등 데이터 요청은 건드리지 않음

  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const cached = await cache.match(e.request);
    const fresh = fetch(e.request).then((r) => { if (r.ok) cache.put(e.request, r.clone()); return r; });
    if (cached) {
      if (sameOrigin) e.waitUntil(fresh.catch(() => {}));
      return cached;
    }
    return fresh;
  }));
});

self.addEventListener("push", (e) => {
  let d = { title: "업무일지", body: "오늘 일지를 작성하세요.", url: "./#/write" };
  try { d = { ...d, ...e.data.json() }; } catch {}
  e.waitUntil(self.registration.showNotification(d.title, {
    body: d.body, icon: "icons/icon-192.png", badge: "icons/icon-192.png",
    tag: "worklog-remind", renotify: true, requireInteraction: true, data: { url: d.url },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || "./", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ("focus" in c) { c.navigate(target); return c.focus(); } }
    return self.clients.openWindow(target);
  }));
});
