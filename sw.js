/* 오프라인 캐시. 앱 파일은 캐시로 바로 띄우고 뒤에서 새 버전을 받아 둠(다음에 열 때 반영).
   VERSION 을 올리면 옛 캐시를 지움. Supabase 요청(다른 주소)은 건드리지 않음. */
const VERSION = 'v13';
const CACHE = `reviewer-${VERSION}`;
const SHELL = ['./', './index.html', './app.js', './lib.js', './api.js', './config.js', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin || e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((cached) => {
    const network = fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => cached);
    return cached || network;
  }));
});
