import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

/**
 * 离线壳（Service Worker）生成。
 *
 * 这一层的职责是「发布之后，用户一定拿到新构建」。曾经有三个缺陷把用户钉在旧壳上：
 * 缓存名里带 base（base 一变，旧缓存永不清）、install 用 addAll（一个资源 404 就整体失败）、
 * activate 故意留一代旧缓存（而资源是 cache-first）。现在逐条修掉，并给应用留一个
 * SKIP_WAITING 通道，让「刷新」按钮能主动换壳。
 */
const root = process.env.OFFLINE_ROOT || 'dist-pages';
const rawBase = process.env.OFFLINE_BASE || process.env.PAGES_BASE_PATH || '/contest-review/';
/** base 必须是绝对路径：'./' 这类相对写法会让 pathname 判断失效，壳形同虚设。 */
const base = rawBase.startsWith('/') ? rawBase : '/';
/** 缓存名前缀固定：历史命名（带 base 的旧缓存）同样以它开头，能被 activate 一并清掉。 */
const CACHE_PREFIX = 'contest-review-';

const rootAbs = resolve(root);
const rootKey = rootAbs.replaceAll('\\', '/').replace(/\/+$/, '');
const files = readdirSync(rootAbs, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && f.name !== 'sw.js' && f.name !== 'version.json')
  .map((f) => resolve(f.parentPath || f.path, f.name).replaceAll('\\', '/'))
  .filter((p) => p.startsWith(rootKey + '/'))
  .map((p) => p.slice(rootKey.length + 1));
const hash = createHash('sha256');
for (const f of files) hash.update(readFileSync(join(rootAbs, f)));
const cache = CACHE_PREFIX + hash.digest('hex').slice(0, 12);

writeFileSync(
  join(rootAbs, 'sw.js'),
  `
const CACHE=${JSON.stringify(cache)},PREFIX=${JSON.stringify(CACHE_PREFIX)},BASE=${JSON.stringify(base)},ASSETS=${JSON.stringify(files.map((f) => base + f))};
self.addEventListener('install',event=>event.waitUntil((async()=>{
const cache=await caches.open(CACHE);
// 逐个添加：个别资源缺失不该让整个离线壳安装失败（旧壳会因此一直盘踞）。
await Promise.allSettled(ASSETS.map(u=>cache.add(u)));
await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
const keys=await caches.keys();
// 清掉所有同前缀的旧缓存，包括历史命名（曾把 base 拼进缓存名）与孤儿缓存。
await Promise.all(keys.filter(k=>k.startsWith(PREFIX)&&k!==CACHE).map(k=>caches.delete(k)));
await self.clients.claim();
})()));
// 应用里的「刷新」按钮用这条通道主动换壳。
self.addEventListener('message',event=>{
if(event.data&&event.data.type==='SKIP_WAITING')self.skipWaiting();
});
self.addEventListener('fetch',event=>{
const url=new URL(event.request.url);
if(event.request.method!=='GET'||url.origin!==self.location.origin)return;
if(!url.pathname.startsWith(BASE))return;
if(url.pathname.includes('/api/'))return;
// sw.js 交给浏览器按字节比对更新，这里不缓存。
if(url.pathname.endsWith('/sw.js'))return;
// version.json 是版本探针：必须每次走网络，否则缓存里的旧版本号会让
// 页面永远以为自己是最新的。
if(url.pathname.endsWith('/version.json'))return;
if(event.request.mode==='navigate'){
// 导航优先走网络：发布后立刻拿到新壳；断网时回落到缓存里的首页。
event.respondWith((async()=>{
try{
const response=await fetch(event.request);
const cache=await caches.open(CACHE);
cache.put(BASE+'index.html',response.clone()).catch(()=>{});
return response;
}catch(e){
// 回落只查当前这代缓存：全局 caches.match 会翻到旧壳遗留的孤儿缓存，
// 把旧 index.html 端给用户，看起来又像「改了没生效」。
const cache=await caches.open(CACHE);
const cached=await cache.match(BASE+'index.html');
return cached||new Response('offline',{status:503,statusText:'offline'});
}
})());
return;
}
// 其余静态资源：先给缓存里的（离线可用），同时后台换新。
event.respondWith((async()=>{
const cache=await caches.open(CACHE);
const cached=await cache.match(event.request,{ignoreVary:true});
const network=fetch(event.request).then(response=>{
if(response&&response.ok)cache.put(event.request,response.clone()).catch(()=>{});
return response;
}).catch(()=>null);
if(cached){void network;return cached;}
const fresh=await network;
return fresh||new Response('',{status:504,statusText:'offline'});
})());
});
`,
  'utf8',
);

// 版本戳：页面拿它和服务器上的版本比对，判断自己是不是旧壳。
const buildId = process.env.BUILD_ID || '';
writeFileSync(
  join(rootAbs, 'version.json'),
  JSON.stringify({ id: buildId, builtAt: new Date().toISOString(), cache, base }, null, 2) + '\n',
  'utf8',
);

console.log(
  'Offline shell generated for ' +
    base +
    ' (' +
    files.length +
    ' files, cache ' +
    cache +
    ')' +
    (buildId ? ', build ' + buildId : ''),
);
