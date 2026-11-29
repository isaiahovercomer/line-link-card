// 自毀 Service Worker：這個網站已搬家。清掉舊快取、取消註冊、讓已開啟的分頁重新載入（會被轉址到新網站）。
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) {
  e.waitUntil((async function () {
    var keys = await caches.keys();
    await Promise.all(keys.map(function (k) { return caches.delete(k); }));
    await self.registration.unregister();
    var cs = await self.clients.matchAll({ type: 'window' });
    cs.forEach(function (c) { try { c.navigate(c.url); } catch (e) {} });
  })());
});
self.addEventListener('fetch', function () { /* 不攔截，一律走網路 */ });
