// 渲染适配器的 identifyRegions.command：输出可指认区域及其几何（CSS 像素）。
//
// 用法：node .design/tools/regions.mjs --route /my
// 输出：stdout JSON + .design/artifacts/regions-<route>.json
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const BASE_URL = process.env.DESIGN_BASE_URL ?? 'http://127.0.0.1:4173/contest-review/';
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const index = args.indexOf('--' + name);
  return index >= 0 ? args[index + 1] : fallback;
};
const route = opt('route', '/');
const viewportArg = opt('viewport', 'desktop');
const VIEWPORTS = {
  desktop: { width: 1440, height: 1000 },
  tablet: { width: 768, height: 960 },
  mobile: { width: 390, height: 844 },
};
const viewport = VIEWPORTS[viewportArg] ?? { width: 1440, height: 1000 };

// 区域名 → 选择器（按顺序取第一个可见命中）。
const REGIONS = {
  'tab-bar': '.tab-bar',
  header: '.view-header',
  main: '#main-content',
  card: '.agent-card, .card, .agent-view-panel',
  composer: '.astra-composer',
  chart: '.mastery-radar, .stacked-chart, .rating-chart',
  metrics: '.metrics, .agent-stats',
  cta: '.cta, .cta-send',
};

async function reachable() {
  try {
    return (await fetch(BASE_URL)).ok;
  } catch {
    return false;
  }
}
let preview;
if (!(await reachable())) {
  preview = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'preview', '--mode', 'pages', '--host', '127.0.0.1', '--port', '4173'],
    { stdio: 'ignore' },
  );
  const started = Date.now();
  while (!(await reachable())) {
    if (Date.now() - started > 60000) {
      preview.kill();
      throw new Error('preview 未能在 60 秒内就绪');
    }
    await new Promise((r) => setTimeout(r, 400));
  }
}

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport });
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem('contest-review:home-mode', 'agent');
    } catch {
      /* 隐私模式下不可写 */
    }
  });
  const page = await context.newPage();
  await page.route('https://codeforces.com/api/**', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ status: 'OK', result: [] }),
    }),
  );
  await page.goto(BASE_URL + '#' + route);
  await page.waitForTimeout(1200);

  const regions = await page.evaluate((selectors) => {
    const visible = (el) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    const result = {};
    for (const [name, selector] of Object.entries(selectors)) {
      const el = [...document.querySelectorAll(selector)].find(visible);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      result[name] = {
        x: Math.round(r.x),
        y: Math.round(r.y),
        width: Math.round(r.width),
        height: Math.round(r.height),
        selector,
      };
    }
    return result;
  }, REGIONS);

  const payload = { route, viewport, baseUrl: BASE_URL, regions };
  mkdirSync(resolve('.design/artifacts'), { recursive: true });
  const file = resolve(`.design/artifacts/regions-${route.replace(/\W+/g, '_') || 'home'}.json`);
  writeFileSync(file, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(payload, null, 2));
  await context.close();
} finally {
  await browser.close();
  preview?.kill();
}
