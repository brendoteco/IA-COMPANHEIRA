const CACHE="luna-2026-12-23-imagem-video-contas";
self.addEventListener("install",e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(["./","index.html","icon-192.png","manifest.json"])).then(()=>self.skipWaiting()))});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener("fetch",e=>{
  const url=new URL(e.request.url);
  // Nunca cachear API do GitHub, pedidos com chave nem gravações.
  if(e.request.method!=="GET" || url.origin!==self.location.origin) return;
  e.respondWith(fetch(e.request).then(r=>{
    const cp=r.clone();
    caches.open(CACHE).then(c=>c.put(e.request,cp)).catch(()=>{});
    return r;
  }).catch(()=>caches.match(e.request)));
});
