// ExamSuite — Lightweight Offline-Ready Service Worker
const CACHE_NAME = 'marks-entry-pwa-v25';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png'
];

const RUNTIME_CDN_HOSTS = [
  'cdn.tailwindcss.com',
  'cdnjs.cloudflare.com',
  'cdn.sheetjs.com',
  'cdn.jsdelivr.net',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(APP_SHELL);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.filter(function (k) { return k !== CACHE_NAME; })
            .map(function (k) { return caches.delete(k); })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Never intercept Google Apps Script API calls — always hit live network
  if (url.hostname.endsWith('script.google.com') || url.hostname.endsWith('script.googleusercontent.com')) {
    return;
  }

  // Navigation / index.html: Network-first so GitHub Pages updates apply immediately, with offline cache fallback
  if (req.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.pathname.endsWith('/')) {
    event.respondWith(
      fetch(req).then(function (networkRes) {
        if (networkRes && networkRes.ok) {
          const copy = networkRes.clone();
          caches.open(CACHE_NAME).then(function (cache) { cache.put('./index.html', copy); });
        }
        return networkRes;
      }).catch(function () {
        return caches.match('./index.html').then(function (cached) {
          return cached || caches.match('./');
        });
      })
    );
    return;
  }

  // Same-origin static assets (manifest, icons) or CDN libraries: Stale-While-Revalidate
  const isSameOrigin = url.origin === self.location.origin;
  const isAllowedCdn = RUNTIME_CDN_HOSTS.some(function (h) { return url.hostname === h || url.hostname.endsWith('.' + h); });

  if (isSameOrigin || isAllowedCdn) {
    event.respondWith(
      caches.match(req).then(function (cached) {
        const fetchPromise = fetch(req).then(function (networkRes) {
          if (networkRes && (networkRes.ok || networkRes.type === 'opaque')) {
            const copy = networkRes.clone();
            caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy); });
          }
          return networkRes;
        }).catch(function () {
          return cached;
        });
        return cached || fetchPromise;
      })
    );
  }
});

// Phase 1 & 2 Ready: Native OS Push + Notification Click -> Focus/Open App & Deep-Link Directly to Target Area
self.addEventListener('push', function (event) {
  let data = { title: 'ExamSuite Update', body: 'New exam update available — tap to open.', targetHash: '#dashboard', schoolCode: '' };
  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') data = Object.assign(data, parsed);
    }
  } catch (e) {
    try { if (event.data) data.body = event.data.text(); } catch (e2) {}
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'ExamSuite', {
      body: data.body || 'Tap to view update',
      icon: './icon-192.png',
      badge: './icon-192.png',
      vibrate: [120, 60, 120],
      tag: 'examsuite-live-sync',
      renotify: true,
      data: { targetHash: data.targetHash || '#dashboard', schoolCode: data.schoolCode || '' }
    })
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  const notifData = (event.notification && event.notification.data) || {};
  const targetHash = notifData.targetHash || '#dashboard';
  const schoolParam = notifData.schoolCode ? ('?school=' + encodeURIComponent(notifData.schoolCode)) : '';
  const targetUrl = new URL('./index.html' + schoolParam + targetHash, self.registration.scope).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (let i = 0; i < clientList.length; i++) {
        const client = clientList[i];
        if ('focus' in client) {
          return client.focus().then(function (focused) {
            try { focused.postMessage({ type: 'EXAMSUITE_DEEP_LINK', targetHash: targetHash }); } catch (e) {}
            return focused;
          });
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});
