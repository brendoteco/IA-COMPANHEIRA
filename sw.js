const CACHE="luna-2026-12-23-design-claude-funcionando";
const CORE=["./","index.html","icon-192.png","icon-512.png","manifest.json","evolucao-muse.json","respostas-da-luna.json"];
self.addEventListener("install",e=>{
  e.waitUntil(caches.open(CACHE).then(c=>Promise.all(CORE.map(url=>c.add(url).catch(()=>null)))).then(()=>self.skipWaiting()));
});
self.addEventListener("activate",e=>{
  e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener("fetch",e=>{
  const url=new URL(e.request.url);
  if(e.request.method!=="GET" || url.origin!==self.location.origin) return;
  const ehAtualizacao=url.searchParams.has("atualiza")||url.searchParams.has("diagnostico");
  e.respondWith(fetch(e.request).then(r=>{
    if(r.ok && !ehAtualizacao){
      const cp=r.clone();
      caches.open(CACHE).then(c=>c.put(e.request,cp)).catch(()=>{});
    }
    return r;
  }).catch(async()=>{
    const direto=await caches.match(e.request,{ignoreSearch:true});
    if(direto) return direto;
    if(e.request.mode==="navigate" || (e.request.headers.get("accept")||"").includes("text/html")){
      const pagina=await caches.match("index.html",{ignoreSearch:true}) || await caches.match("./",{ignoreSearch:true});
      if(pagina) return pagina;
    }
    return new Response("Luna offline: esse arquivo ainda não está guardado neste aparelho.",{status:503,headers:{"Content-Type":"text/plain; charset=utf-8"}});
  }));
});
self.addEventListener("notificationclick",e=>{
  e.notification.close();
  e.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(lista=>{
    for(const c of lista){ if("focus" in c) return c.focus(); }
    if(clients.openWindow) return clients.openWindow("./");
  }));
});
self.addEventListener("push",e=>{
  let titulo="🌙 Luna", texto="Tem novidade pra você.";
  try{ const d=e.data?e.data.json():null; if(d){ titulo=d.titulo||titulo; texto=d.texto||texto; } }
  catch(_){ try{ texto=e.data.text()||texto; }catch(__){} }
  e.waitUntil(self.registration.showNotification(titulo,{body:texto,icon:"icon-192.png",badge:"icon-192.png"}));
});
