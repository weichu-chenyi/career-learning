export function buildServiceWorker(version) {
  return `const CACHE_PREFIX="job-path-planner:"+encodeURIComponent(self.registration.scope)+":";
const CACHE_NAME=CACHE_PREFIX+${JSON.stringify(version)};
const APP_SHELL=["./","./index.html","./manifest.webmanifest","./icon-192.png","./icon-512.png"];
self.addEventListener("install",event=>event.waitUntil(caches.open(CACHE_NAME).then(cache=>cache.addAll(APP_SHELL))));
self.addEventListener("activate",event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith(CACHE_PREFIX)&&key!==CACHE_NAME).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener("message",event=>{if(event.data?.type==="SKIP_WAITING")self.skipWaiting()});
self.addEventListener("fetch",event=>{
 if(event.request.method!=="GET"||new URL(event.request.url).origin!==self.location.origin)return;
 const navigation=event.request.mode==="navigate";
 event.respondWith(caches.open(CACHE_NAME).then(async cache=>{
  const cached=await cache.match(navigation?"./index.html":event.request);
  if(cached)return cached;
  const response=await fetch(event.request);
  // 安装时写入完整应用壳；运行期间不以网络页面污染已激活版本。
  if(!response.ok)throw Error("离线资源未准备完成");
  return response;
 }));
});
`;
}
