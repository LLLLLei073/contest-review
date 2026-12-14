import { readFileSync } from 'node:fs';

/**
 * 发布后自检：确认线上跑的确实是刚发布的那一份。
 *
 * 曾经出过的问题是「线上同时存在新旧两套资源」：浏览器抓到旧 index.html，
 * 于是跑的是旧壳，看起来像改动没生效。这里在发布后立刻核对四件事：
 * index.html 指向的 JS 是不是这一版、JS 里是不是有新版标记而没有旧版标记、
 * sw.js 预缓存的是不是同一个构建、version.json 是不是同一批产物。
 *
 * 用法：node scripts/verify-deploy.mjs <url> [--attempts=8] [--interval=15000]
 */
const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith('--'));
const number = (name, fallback) => {
  const hit = args.find((a) => a.startsWith('--' + name + '='));
  const value = hit ? Number(hit.slice(name.length + 3)) : NaN;
  return Number.isFinite(value) ? value : fallback;
};
if (!target) {
  console.error('Usage: node scripts/verify-deploy.mjs <url> [--attempts=8] [--interval=15000]');
  process.exit(2);
}
const attempts = number('attempts', 8);
const interval = number('interval', 15000);
const base = target.replace(/\/+$/, '') + '/';

/** 新版才有、旧版没有的标记：用来判断跑的是不是这一版。 */
const NEW_MARKERS = ['本轮工具调用次数已达上限', '查看数据', '历史对话'];
/** 旧版才有的标记：出现就说明还是旧壳。 */
const OLD_MARKERS = ['本轮执行摘要', '已达到本轮工具调用上限'];

async function get(url) {
  const response = await fetch(url, { cache: 'no-store' });
  const text = await response.text();
  return { status: response.status, text };
}

function localBuildId() {
  try {
    const data = JSON.parse(readFileSync('dist-pages/version.json', 'utf8'));
    return typeof data?.id === 'string' ? data.id : '';
  } catch {
    return '';
  }
}

async function check() {
  const problems = [];
  const index = await get(base + 'index.html');
  if (index.status !== 200) return { problems: [`index.html HTTP ${index.status}`], facts: {} };
  const match = index.text.match(/assets\/index-[A-Za-z0-9_-]+\.js/);
  if (!match) return { problems: ['index.html 里找不到 assets/index-*.js'], facts: {} };
  const bundle = match[0];
  const facts = { bundle };

  const js = await get(base + bundle);
  if (js.status !== 200) problems.push(`${bundle} HTTP ${js.status}`);
  else {
    for (const marker of NEW_MARKERS)
      if (!js.text.includes(marker)) problems.push(`${bundle} 缺少新版标记「${marker}」`);
    for (const marker of OLD_MARKERS)
      if (js.text.includes(marker)) problems.push(`${bundle} 仍含旧版标记「${marker}」`);
  }

  const sw = await get(base + 'sw.js');
  if (sw.status !== 200) problems.push(`sw.js HTTP ${sw.status}`);
  else {
    if (!sw.text.includes(bundle)) problems.push(`sw.js 没有预缓存 ${bundle}`);
    const cache = sw.text.match(/const CACHE="([^"]+)"/);
    if (!cache) problems.push('sw.js 里找不到 CACHE');
    else if (!/^contest-review-[0-9a-f]{12}$/.test(cache[1]))
      problems.push(`sw.js 的缓存名 ${cache[1]} 不是「contest-review-<哈希>」形式`);
    else facts.cache = cache[1];
    if (sw.text.includes('addAll'))
      problems.push('sw.js 仍在用 addAll（单个资源缺失会让整个离线壳安装失败）');
    if (sw.text.includes('slice(0,-1)')) problems.push('sw.js 仍在保留一代旧缓存');
    if (!sw.text.includes('SKIP_WAITING')) problems.push('sw.js 没有 SKIP_WAITING 通道');
  }

  const version = await get(base + 'version.json');
  if (version.status !== 200) problems.push(`version.json HTTP ${version.status}`);
  else {
    try {
      const data = JSON.parse(version.text);
      facts.buildId = data?.id ?? '';
      const local = localBuildId();
      if (!facts.buildId) problems.push('version.json 里没有 id');
      else if (local && local !== facts.buildId)
        problems.push(`线上构建号 ${facts.buildId} 与本地 ${local} 不一致`);
    } catch {
      problems.push('version.json 不是合法 JSON');
    }
  }

  return { problems, facts };
}

let last = { problems: ['尚未检查'], facts: {} };
for (let attempt = 1; attempt <= attempts; attempt++) {
  try {
    last = await check();
  } catch (error) {
    last = { problems: ['请求失败：' + (error?.message ?? error)], facts: {} };
  }
  if (!last.problems.length) {
    console.log(`发布自检通过（第 ${attempt} 次尝试）`);
    console.log('  构建：' + (last.facts.bundle ?? ''));
    console.log('  离线壳缓存：' + (last.facts.cache ?? ''));
    console.log('  构建号：' + (last.facts.buildId ?? ''));
    process.exit(0);
  }
  console.log(`第 ${attempt}/${attempts} 次自检未通过：${last.problems.join('；')}`);
  if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, interval));
}
console.error('发布自检失败：线上与本次发布不一致');
process.exit(1);
