// 규집수집 서비스 워커: 항상 최신 화면을 받아 옵니다 (서버에 바뀌었는지 먼저 확인)
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(fetch(req, { cache: 'no-cache' }).catch(function () { return fetch(req); }));
});
