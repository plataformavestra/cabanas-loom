// Avisos do painel da Loom. Não guarda páginas: o painel abre sempre na versão mais nova.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { /* mensagem sem conteúdo */ }
  e.waitUntil((async () => {
    await self.registration.showNotification(d.titulo || 'Cabanas Loom', { body: d.corpo || 'Abra o painel para ver.', icon: '/painel/icone-192.png', tag: d.tag, data: { url: d.url || '/painel/' } });
    if (self.navigator.setAppBadge) await self.navigator.setAppBadge().catch(() => {});
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  let u = new URL((e.notification.data || {}).url || '/painel/', self.location.origin);
  if (u.origin !== self.location.origin) u = new URL('/painel/', self.location.origin);
  e.waitUntil((async () => {
    const js = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const c = js.find((x) => new URL(x.url).pathname.startsWith('/painel/'));
    if (c) { await c.focus(); c.postMessage({ abrir: u.search }); } else await self.clients.openWindow(u.href);
  })());
});
