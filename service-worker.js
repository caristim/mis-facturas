// service-worker.js
const CACHE_NAME = 'facturas-v2';
const urlsToCache = [
  './',
  './index.html',
  './manifest.json'
];

// Instalar el service worker
self.addEventListener('install', event => {
  // Hace que la versión nueva del service worker pase a "esperando" -> "activa"
  // de inmediato, en vez de quedar guardada hasta que se cierren todas las
  // pestañas. Así, cuando subís un cambio, con recargar una vez alcanza.
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        console.log('Cache abierto');
        return cache.addAll(urlsToCache);
      })
  );
});

// Interceptar peticiones y servir desde cache
self.addEventListener('fetch', event => {
  event.respondWith(
    caches.match(event.request)
      .then(response => {
        // Cache hit - devolver respuesta
        if (response) {
          return response;
        }
        return fetch(event.request);
      }
    )
  );
});

// Actualizar el cache
self.addEventListener('activate', event => {
  const cacheWhitelist = [CACHE_NAME];
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.map(cacheName => {
          if (cacheWhitelist.indexOf(cacheName) === -1) {
            return caches.delete(cacheName);
          }
        })
      );
    }).then(() => self.clients.claim())
    // clients.claim(): el service worker nuevo toma control de las pestañas
    // ya abiertas sin esperar a que las cierren y vuelvan a abrir.
  );
});

// ---------- Avisos de vencimiento (push) ----------
// Recibe el push enviado por el workflow de GitHub Actions y muestra la notificación.
self.addEventListener('push', event => {
  let data = { title: 'Mis Facturas', body: 'Tenés una factura por vencer.' };
  try {
    if (event.data) data = event.data.json();
  } catch (e) {
    if (event.data) data.body = event.data.text();
  }
  const options = {
    body: data.body || '',
    icon: data.icon,
    badge: data.badge,
    data: { url: data.url || './' }
  };
  event.waitUntil(self.registration.showNotification(data.title || 'Mis Facturas', options));
});

// Al tocar la notificación, enfoca la app si ya está abierta o la abre.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      for (const client of clientList) {
        if (client.url.includes(self.location.origin) && 'focus' in client) return client.focus();
      }
      if (clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});
