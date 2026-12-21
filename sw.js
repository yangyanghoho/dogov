// 离线缓存：更新任何文件后把 VERSION 改大，已安装的应用才会拿到新版
const VERSION = "wangke-v1.1.0";
const ASSETS = [
  "./", "./index.html", "./manifest.webmanifest", "./css/style.css",
  "./js/main.js", "./js/game.js", "./js/world.js", "./js/models.js", "./js/hud.js", "./js/fx.js", "./js/input.js",
  "./js/audio.js", "./js/data.js", "./js/store.js", "./js/sync.js", "./js/docsync.js", "./js/vendor/three.module.min.js", "./js/vendor/addons/RoomEnvironment.js",
  "./icons/icon.svg", "./icons/icon-180.png", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/icon-maskable.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith("wangke-") && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  if (req.mode === "navigate") { // 页面：网络优先，断网用缓存
    e.respondWith(fetch(req).then((res) => { const c = res.clone(); caches.open(VERSION).then((x) => x.put("./index.html", c)); return res; })
      .catch(() => caches.match("./index.html")));
    return;
  }
  // 静态资源：缓存优先，后台更新（忽略 ?debug 之类的参数）
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => {
    const net = fetch(req).then((res) => {
      if (res.ok) { const c = res.clone(); caches.open(VERSION).then((x) => x.put(req, c)); }
      return res;
    }).catch(() => hit);
    return hit || net;
  }));
});
