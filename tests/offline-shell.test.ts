import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * 离线壳生成规则。
 *
 * 这一层曾经把用户钉在旧壳上：缓存名带 base、install 用 addAll、
 * activate 故意留一代旧缓存。规则变了，断言就得跟着变。
 */
function generate(base = '/', buildId = 'test-build') {
  const root = mkdtempSync(join(tmpdir(), 'contest-review-shell-'));
  try {
    mkdirSync(join(root, 'assets'), { recursive: true });
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>x</title>');
    writeFileSync(join(root, 'assets', 'index-abc123.js'), 'console.log(1)');
    execFileSync(process.execPath, ['scripts/build-offline.mjs'], {
      cwd: process.cwd(),
      stdio: 'pipe',
      env: { ...process.env, OFFLINE_ROOT: root, OFFLINE_BASE: base, BUILD_ID: buildId },
    });
    return {
      sw: readFileSync(join(root, 'sw.js'), 'utf8'),
      version: JSON.parse(readFileSync(join(root, 'version.json'), 'utf8')),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('offline shell: cache name drops the base and old caches are purged on activate', () => {
  const { sw } = generate('/contest-review/');
  const cache = sw.match(/const CACHE="([^"]+)"/);
  assert.ok(cache, 'sw.js 里应有 CACHE');
  // 缓存名里不能再有 base：base 一变，旧缓存就永远匹配不上清理条件。
  assert.match(cache[1], /^contest-review-[0-9a-f]{12}$/);
  assert.ok(!cache[1].includes('contest-review/'));
  // activate 要清掉所有同前缀旧缓存（含历史命名），且不留一代。
  assert.ok(sw.includes('startsWith(PREFIX)&&k!==CACHE'));
  assert.ok(!sw.includes('slice(0,-1)'));
});

test('offline shell: install tolerates a missing asset instead of failing whole', () => {
  const { sw } = generate();
  // addAll 是原子的：一个资源 404 就整体失败，旧壳因此长期盘踞。
  assert.ok(!sw.includes('addAll'));
  assert.ok(sw.includes('Promise.allSettled'));
});

test('offline shell: navigation prefers the network and falls back to the cached shell', () => {
  const { sw } = generate();
  const navigate = sw.slice(sw.indexOf("mode==='navigate'"));
  assert.ok(
    navigate.indexOf('await fetch(event.request)') < navigate.indexOf('cache.match'),
    '导航应先走网络',
  );
  assert.ok(sw.includes("BASE+'index.html'"));
});

test('offline shell: the offline fallback only reads this build cache', () => {
  const { sw } = generate();
  // 全局 caches.match 会翻到旧壳遗留的孤儿缓存，把旧 index.html 端给用户。
  assert.ok(!sw.includes('await caches.match('), '回落不应使用全局 caches.match');
  const navigate = sw.slice(sw.indexOf("mode==='navigate'"));
  assert.ok(navigate.includes("cache.match(BASE+'index.html')"), '回落只查当前这代缓存');
});

test('offline shell: relative base is normalised so the shell still intercepts', () => {
  const { sw } = generate('./');
  assert.ok(sw.includes('BASE="/"'), '相对 base 要归一成根路径');
  assert.ok(!sw.includes('BASE="./"'));
});

test('offline shell: exposes a SKIP_WAITING channel for the in-app refresh', () => {
  const { sw } = generate();
  assert.ok(sw.includes('SKIP_WAITING'));
  assert.ok(sw.includes('self.skipWaiting()'));
});

test('offline shell: the version probe always goes to the network', () => {
  const { sw } = generate();
  // 版本探针被缓存住的话，页面会永远以为自己是最新的。
  assert.ok(sw.includes("endsWith('/version.json')"));
});

test('offline shell: version.json carries the build id used by the app', () => {
  const { version } = generate('/', 'abc123-m0');
  assert.equal(version.id, 'abc123-m0');
  assert.match(version.cache, /^contest-review-[0-9a-f]{12}$/);
  assert.equal(version.base, '/');
  assert.ok(typeof version.builtAt === 'string' && version.builtAt.length > 0);
});
