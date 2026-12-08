// 홈 화면 앱 설치용 최소 서비스 워커 (항상 최신 화면을 받아 옵니다)
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function () {});
