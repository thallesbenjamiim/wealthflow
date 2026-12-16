// Service worker do WealthFlow — abre pela cópia guardada no aparelho e busca a versão nova por trás.
// A cada abertura o app INTEIRO é conferido na rede e trocado de uma vez só (nunca metade nova,
// metade antiga); a versão nova aparece na abertura seguinte. Não é preciso mudar nada aqui a cada
// publicação: a lista de arquivos sai do próprio index.html.
const CACHE = 'wf-v2';
const CACHE_FIREBASE = 'wf-firebase'; // biblioteca do Firebase: o endereço tem a versão, nunca muda
const FIREBASE = 'https://www.gstatic.com/firebasejs/';

async function atualizarCopia() {
  const buscar = async url => {
    const r = await fetch(url, { cache: 'no-cache' });
    // Redirecionado = tela de login da prévia da Vercel, não o app
    if (!r.ok || r.redirected) throw new Error('não atualizou: ' + url);
    // Baixa o conteúdo inteiro já aqui: respostas abertas sem ler travam as conexões do navegador
    return new Response(await r.blob(), { headers: { 'Content-Type': r.headers.get('Content-Type') || '' } });
  };
  const index = await buscar('/');
  const html = await index.clone().text();
  if (!html.includes('id="appShell"')) throw new Error('index inesperado');
  const arquivos = [...new Set([...html.matchAll(/(?:src|href)="((?:js|icons)\/[^"]+|styles\.css|manifest\.json)"/g)].map(m => '/' + m[1]))];
  // Só grava depois que TODOS chegaram
  const novos = await Promise.all(arquivos.map(async a => [a, await buscar(a)]));
  const c = await caches.open(CACHE);
  await Promise.all([['/', index], ...novos].map(([url, r]) => c.put(url, r)));
}

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(atualizarCopia().catch(() => {}));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== CACHE_FIREBASE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Notificações push (dia do aporte, dividendos) enviadas por api/cron-notify.js
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'WealthFlow', {
    body: d.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { url: d.url || '/' }
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if (c.url.startsWith(self.location.origin)) { c.navigate(url); return c.focus(); }
    return clients.openWindow(url);
  }));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;

  if (req.url.startsWith(FIREBASE)) {
    e.respondWith(caches.open(CACHE_FIREBASE).then(async c => {
      const guardado = await c.match(req.url);
      if (guardado) return guardado;
      const r = await fetch(req);
      if (r.ok) c.put(req.url, r.clone());
      return r;
    }));
    return;
  }

  // Só os arquivos do app; APIs e domínios externos passam direto
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/api')) return;
  const abrindo = req.mode === 'navigate';
  const chave = abrindo && url.pathname === '/index.html' ? '/' : url.pathname;
  e.respondWith(caches.open(CACHE).then(c => c.match(chave)).then(r => r || fetch(req)));
  // Espera a página terminar de abrir antes de trocar a cópia, para não misturar versões
  if (abrindo) e.waitUntil(new Promise(r => setTimeout(r, 4000)).then(atualizarCopia).catch(() => {}));
});
