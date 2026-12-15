// 安裝到手機桌面用的 Service Worker。
// 網頁本身先用手機裡存的版本秒開，背景抓最新版（有新版會提示更新）；其他檔案先抓網路、離線才用存下來的。
const CACHE = 'linkcard-v1.10.0';
const ASSETS = ['./', './manifest.webmanifest', './icons/icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // LINE 登入、後端等外部請求不經過這裡
  // 網頁本身：先用手機裡存的版本（馬上打開），同時在背景抓最新版；有新版時通知頁面，跳出「有新版本」提示
  if (e.request.mode === 'navigate' || /\/(index\.html)?$/.test(url.pathname)) {
    const net = fetch(e.request, { cache: 'no-cache' }).then(res => {
      if (res && res.ok && res.type === 'basic') {
        const a = res.clone(), b = res.clone(), body = res.clone().text();
        e.waitUntil(caches.open(CACHE).then(async c => {
          const old = await c.match('./');
          const [was, now] = await Promise.all([old ? old.text() : '', body]);
          await Promise.all([c.put('./', a), c.put('./index.html', b)]);
          if (was && was !== now) (await self.clients.matchAll({ type: 'window' })).forEach(w => w.postMessage({ type: 'page-updated' }));
        }).catch(() => {}));
      }
      return res;
    });
    e.respondWith(caches.match('./').then(hit => hit || net).catch(() => net));
    e.waitUntil(net.then(() => {}, () => {}));
    return;
  }
  // 圖示與 logo 幾乎不會變：直接用存好的，省下網路往返
  if (/\/(icons|img)\//.test(url.pathname)) {
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })));
    return;
  }
  e.respondWith(
    fetch(e.request)
      .then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
