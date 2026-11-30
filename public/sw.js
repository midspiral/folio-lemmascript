const CACHE="folio-shell-v1";
self.addEventListener("install",event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE);
    const response=await fetch("/",{cache:"reload"});
    if(!response.ok)throw new Error("App shell unavailable");
    await cache.put("/",response.clone());
    const html=await response.text();
    const assets=[...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m=>m[1]);
    await cache.addAll([...new Set([...assets,"/favicon.svg","/manifest.webmanifest"])]);
    await self.skipWaiting();
  })());
});
self.addEventListener("activate",event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key!==CACHE)await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener("fetch",event=>{
  const url=new URL(event.request.url);
  if(url.origin!==location.origin||url.pathname.startsWith("/api/")||event.request.method!=="GET")return;
  if(event.request.mode==="navigate"){
    event.respondWith(fetch(event.request).catch(async()=>await caches.match("/")||Response.error()));
  }else if(url.pathname.startsWith("/assets/")||url.pathname==="/favicon.svg"||url.pathname==="/manifest.webmanifest"){
    event.respondWith((async()=>{const cached=await caches.match(event.request);if(cached)return cached;const response=await fetch(event.request);if(response.ok)(await caches.open(CACHE)).put(event.request,response.clone());return response;})());
  }
});
