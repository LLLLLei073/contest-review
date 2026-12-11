// 渲染适配器的 capture.command：打开真实应用页面，可选注入方向样式，输出截图。
//
// 用法：
//   node .design/tools/capture.mjs --route /my --out .design/artifacts/my.png
//   node .design/tools/capture.mjs --route / --theme dark --viewport mobile --css .design/directions/a.css --out x.png
//
// 参数：
//   --route <path>      路由（Pages 用 hash 路由，传 /my 这种应用内路径即可）
//   --theme <light|dark>
//   --viewport <desktop|tablet|mobile|WxH>
//   --css <file>        可重复；注入的方向样式覆盖层
//   --seed              先用 .design/fixtures/seed-backup.json 恢复一份确定性数据
//   --full              整页截图（默认只截视口）
//   --wait <ms>         注入样式后的稳定等待（默认 900）
//   --out <file>        输出路径（缺省落 .design/artifacts）
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const BASE_URL = process.env.DESIGN_BASE_URL ?? 'http://127.0.0.1:4173/contest-review/';
const VIEWPORTS = {
  desktop: { width: 1440, height: 1000 },
  tablet: { width: 768, height: 960 },
  mobile: { width: 390, height: 844 },
};

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const index = args.indexOf('--' + name);
  return index >= 0 ? args[index + 1] : fallback;
};
const flag = (name) => args.includes('--' + name);
const all = (name) =>
  args.flatMap((value, index) => (value === '--' + name ? [args[index + 1]] : []));

const route = opt('route', '/');
const theme = opt('theme', 'light');
const viewportArg = opt('viewport', 'desktop');
const wait = Number(opt('wait', 900));
const cssFiles = all('css').filter(Boolean);
const out = resolve(opt('out', `.design/artifacts/${route.replace(/\W+/g, '_') || 'home'}-${theme}.png`));
const viewport = VIEWPORTS[viewportArg] ?? (() => {
  const [width, height] = viewportArg.split('x').map(Number);
  return { width: width || 1440, height: height || 1000 };
})();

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
      throw new Error('preview 未能在 60 秒内就绪（先跑 node .design/tools/render.mjs）');
    }
    await new Promise((r) => setTimeout(r, 400));
  }
}

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await context.addInitScript((value) => {
    try {
      window.localStorage.setItem('contest-review:home-mode', 'agent');
      window.localStorage.setItem(`contest-review:${location.pathname}:appearance`, value);
    } catch {
      /* 隐私模式下不可写 */
    }
  }, theme);
  const page = await context.newPage();
  // 离线确定性：Codeforces 接口一律返回空结果，避免真实网络与超时。
  await page.route('https://codeforces.com/api/**', (route_) =>
    route_.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ status: 'OK', result: [] }),
    }),
  );

  if (flag('seed')) {
    const fixture = resolve('.design/fixtures/seed-backup.json');
    if (!existsSync(fixture)) throw new Error(`缺少种子数据 ${fixture}`);
    await page.goto(BASE_URL + '#/settings?view=backup');
    await page.waitForTimeout(1200);
    await page.getByLabel('选择备份文件').setInputFiles(fixture);
    await page.getByRole('button', { name: '恢复此备份' }).click();
    const confirm = page.getByRole('dialog', { name: '操作确认' });
    await confirm.waitFor({ state: 'visible', timeout: 15000 });
    await confirm.getByRole('button', { name: '确定', exact: true }).click();
    await page.getByText('备份恢复完成', { exact: true }).waitFor({ timeout: 20000 });
    // 恢复成功的通知会跨路由留在全局 toast 栈里，截图前先关掉，保证样例只比较视觉变量。
    for (const close of await page.getByRole('button', { name: '关闭通知' }).all()) {
      await close.click().catch(() => {});
    }
    await page.waitForTimeout(300);
  }

  await page.goto(BASE_URL + '#' + route);
  await page.waitForTimeout(700);
  await page.evaluate((value) => {
    document.documentElement.dataset.theme = value;
  }, theme);
  for (const file of cssFiles) await page.addStyleTag({ path: resolve(file) });
  await page.waitForTimeout(wait);

  mkdirSync(dirname(out), { recursive: true });
  await page.screenshot({ path: out, fullPage: flag('full') });
  console.log(JSON.stringify({ out, route, theme, viewport, css: cssFiles }, null, 2));
  await context.close();
} finally {
  await browser.close();
  preview?.kill();
}
