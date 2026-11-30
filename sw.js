// ç¦»çº¿ç¼“å­˜ï¼šåº”ç”¨å¤–å£³ cache-firstï¼Œæ›´æ–°æ—¶æ”¹ VERSION å³å¯
const VERSION = "pinxie-v1.2.1";
const ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/style.css",
  "./js/app.js",
  "./js/words-ext.js",
  "./js/words-ext2.js",
  "./js/words.js",
  "./js/srs.js",
  "./js/spell.js",
  "./js/store.js",
  "./icons/icon.svg",
  "./icons/icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("pinxie-") && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;

  // é¡µé¢å¯¼èˆªï¼šç½‘ç»œä¼˜å…ˆï¼Œå¤±è´¥å›žé€€ç¼“å­˜ï¼Œä¿è¯èƒ½æ‹¿åˆ°æ–°ç‰ˆæœ¬
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put("./index.html", copy));
          return res;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  // é™æ€èµ„æºï¼šç¼“å­˜ä¼˜å…ˆ
  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
    )
  );
});
