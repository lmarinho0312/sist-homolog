// Service Worker leve para PWA Ao Ponto
const CACHE_NAME = 'aoponto-cache-v26';
const ASSETS_TO_CACHE = [
  '/css/design-system.css',
  '/assets/logo-dark-theme.png',
  '/assets/logo.png',
  '/assets/iFood-New-Logo-Small.png',
  '/assets/Logotipo_da_99.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE);
    }).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then((windowClients) => {
        windowClients.forEach((client) => {
          if (client.url && (client.url.includes('/motoboy') || client.url.includes('/admin'))) {
            try { client.navigate(client.url); } catch (_) {}
          }
        });
      }).catch(() => {})
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Nunca interceptar requisições cross-origin (tiles OSM, Leaflet CDN, APIs externas)
  if (url.origin !== self.location.origin) {
    return;
  }

  // NUNCA cachear chamadas de API ou requisições POST/PUT/DELETE
  if (url.pathname.startsWith('/api/') || event.request.method !== 'GET') {
    return;
  }

  // Network First para páginas HTML e módulos JS/CSS modulares, garantindo dados sempre frescos
  if (
    event.request.mode === 'navigate' ||
    url.pathname.endsWith('.html') ||
    url.pathname.startsWith('/js/') ||
    url.pathname === '/css/fechamento-funcionarios.css' ||
    url.pathname === '/motoboy' ||
    url.pathname === '/fechamento' ||
    url.pathname === '/escala' ||
    url.pathname === '/funcionario' ||
    url.pathname === '/insights' ||
    url.pathname === '/admin' ||
    url.pathname === '/gestao' ||
    url.pathname === '/compras'
  ) {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' }).catch(() => caches.match(event.request))
    );
    return;
  }

  // Cache First com fallback para rede em arquivos estáticos (CSS, imagens, fontes)
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      return cachedResponse || fetch(event.request);
    })
  );
});
