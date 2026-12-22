// 星射击 · Service Worker：本地/网络优先 + 缓存兜底（离线也能进），并预缓存核心资源
const CACHE = 'starshooter-shell-v4';
const CORE = [
  './', './index.html', './maps.html',
  './css/menu.css', './css/fx.css', './css/training.css', './css/maps.css',
  './js/main.js', './js/data.js', './js/home_scene.js', './js/glb_opt.js', './js/training.js', './js/maps.js',
  './lib/three.module.js', './lib/three.core.js',
  './lib/addons/loaders/GLTFLoader.js', './lib/addons/utils/BufferGeometryUtils.js',
  './lib/addons/controls/OrbitControls.js', './lib/addons/environments/RoomEnvironment.js',
  './maps/training_layout.json', './maps/battle_layout.json', './maps/maps.json',
  './models/ak47_rifle.glb', './models/awm_sniper.glb', './models/deagle_pistol.glb',
  './models/usp_pistol.glb', './models/bayonet_knife.glb',
  './maps/training_ground.glb',
  './fonts/Rajdhani-Bold.ttf', './fonts/Rajdhani-SemiBold.ttf', './fonts/BarlowCondensed-SemiBold.ttf',
];

self.addEventListener('install', (ev) => {
  ev.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // 逐个缓存，单个失败不影响整体安装
    await Promise.all(CORE.map(async (u) => {
      try {
        const r = await fetch(u, { cache: 'no-cache' });
        if (r && (r.ok || r.type === 'opaque')) await cache.put(u, r);
      } catch { /* ignore */ }
    }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (ev) => {
  const req = ev.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // 网络优先：开发迭代时永远拿到最新脚本，不会被旧缓存卡住；断网/服务停止时回退缓存
  ev.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req, { cache: 'no-store' });   // 绕过 HTTP 缓存，永远拿磁盘上的最新文件
      if (res && res.ok) {
        // 运行期按需缓存（音效、对战图等大文件首次访问后也会被缓存）
        const len = Number(res.headers.get('content-length') || 0);
        if (len < 20 * 1024 * 1024) cache.put(req, res.clone()).catch(() => {});
      }
      return res;
    } catch (err) {
      const hit = await cache.match(req, { ignoreSearch: false });
      if (hit) return hit;
      const fallback = await cache.match('./index.html');
      if (fallback && req.mode === 'navigate') return fallback;
      throw err;
    }
  })());
});
