// Only cache the application. No imported clips or rendered videos are stored.
const version='slagspor-v1-1-8';
const assets=['./','./index.html','./manifest.webmanifest','./icons/slagspor.svg',
  './icons/icon-192.png','./icons/icon-512.png','./icons/apple-touch-icon.png',
  './images/links.svg','./images/eksempel.js','./css/style.css','./js/app.js',
  './js/motion.js','./js/trace.js','./js/tracking.js','./js/export.js','./js/video-info.js','./js/impact.js','./js/viewer.js'];
const paths=new Set(assets.map(path=>new URL(path,self.registration.scope).href));
self.addEventListener('install',event=>event.waitUntil(
  caches.open(version).then(cache=>cache.addAll(assets))
));
self.addEventListener('activate',event=>event.waitUntil(
  caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('slagspor-v')&&k!==version).map(k=>caches.delete(k))))
));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET'||!paths.has(event.request.url))return;
  event.respondWith(caches.open(version).then(cache=>cache.match(event.request)).then(response=>response||fetch(event.request)));
});
