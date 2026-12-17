// Sigma 形态量化：把「界面变轻」变成可复跑的证据。
//
// 用法：
//   node scripts/measure-sigma.mjs                     # 测当前构建
//   node scripts/measure-sigma.mjs --label baseline   # 给本次结果打标签
//   node scripts/measure-sigma.mjs --out docs/verification/sigma-metrics.json
//
// 依赖已构建的 Pages 产物（npm run build:pages）与 4173 端口的 preview 服务；
// 服务未启动时脚本会自行拉起 preview，测完关闭。
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const baseURL = 'http://127.0.0.1:4173/contest-review/';
const routes = ['/', '/today', '/contests', '/my', '/settings'];
const themes = ['light', 'dark'];
const args = process.argv.slice(2);
const label = args.includes('--label') ? args[args.indexOf('--label') + 1] : 'current';
const outIndex = args.indexOf('--out');
const outFile = outIndex >= 0 ? args[outIndex + 1] : 'docs/verification/sigma-metrics.json';

// 容器口径：卡片与面板类容器；列表行、表格行、tab 组、输入框不计入描边统计。
const CARD_SELECTOR = '[class*="card"], [class*="panel"], [class*="tile"], [class*="box"]';
const SHADOW_SELECTOR = `section, article, aside, header, footer, ${CARD_SELECTOR}, .modal, .toast`;

const FORBIDDEN = [
  '+ 新建会话',
  '一键复盘全部待复盘比赛',
  '快捷指令',
  'ASTRA VIEW',
  'LOOK BACK, MOVE FORWARD',
  'AGENT ORCHESTRATED',
  '历史成长已汇总',
  '成长与里程碑',
  '连战记录',
];

function startPreview() {
  const child = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'preview', '--mode', 'pages', '--host', '127.0.0.1', '--port', '4173'],
    { cwd: root, stdio: 'ignore', detached: false },
  );
  return child;
}
async function waitForServer(timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(baseURL);
      if (response.ok) return true;
    } catch {
      /* 还没起来，继续等 */
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return false;
}

async function measurePage(page, route) {
  await page.goto(baseURL + '#' + route, { waitUntil: 'load' });
  await page.waitForTimeout(600);
  return page.evaluate(
    ({ cardSelector, shadowSelector, forbidden, route }) => {
      const visible = (el) => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      };
      const hasBorder = (el) => {
        const style = getComputedStyle(el);
        return ['Top', 'Right', 'Bottom', 'Left'].some(
          (side) => parseFloat(style[`border${side}Width`]) > 0 && style[`border${side}Style`] !== 'none',
        );
      };
      const cards = [...document.querySelectorAll(cardSelector)].filter(visible);
      const shadowed = [...document.querySelectorAll(shadowSelector)].filter(visible);
      const text = document.body.innerText || '';
      const main = document.querySelector('#main-content');
      const tabBar = main?.querySelector('.tab-bar');
      const homeBottom =
        route === '/'
          ? tabBar
            ? [...tabBar.parentElement.children].filter(
                (el) => el !== tabBar && el !== tabBar.previousElementSibling && visible(el),
              ).length
            : 0
          : 0;
      return {
        sidebarEntries: document.querySelectorAll(
          'nav[aria-label="主导航"] a, aside a, [class*="sidebar"] a',
        ).length,
        asideCount: document.querySelectorAll('aside').length,
        sidebarClassCount: document.querySelectorAll('[class*="sidebar"]').length,
        tabBarItems: document.querySelectorAll('.tab-bar a').length,
        buttons: document.querySelectorAll('button').length,
        viewportButtons: [...document.querySelectorAll('button')].filter((el) => {
          const rect = el.getBoundingClientRect();
          return rect.top >= 0 && rect.bottom <= innerHeight && rect.width > 0;
        }).length,
        outlinedCards: cards.filter(hasBorder).length,
        shadowedContainers: shadowed.filter((el) => getComputedStyle(el).boxShadow !== 'none').length,
        zoneBars: document.querySelectorAll('.zone-bar').length,
        homeBottom,
        navIcons: document.querySelectorAll('.tab-bar svg').length,
        strokeWidths: [
          ...new Set(
            [...document.querySelectorAll('.tab-bar svg, .tab-bar svg *')].map((el) =>
              el.getAttribute('stroke-width'),
            ).filter(Boolean),
          ),
        ],
        solidCtas: document.querySelectorAll('.cta').length,
        legacyPrimaries: document.querySelectorAll('.primary').length,
        ctaSends: document.querySelectorAll('.cta-send').length,
        agentMarks: document.querySelectorAll('.agent-mark').length,
        forbidden: forbidden.filter((needle) => text.includes(needle)),
      };
    },
    { cardSelector: CARD_SELECTOR, shadowSelector: SHADOW_SELECTOR, forbidden: FORBIDDEN, route },
  );
}

/** 静态扫描：硬编码颜色与禁用字号（token 源与 canvas 生成器豁免）。 */
async function scanSources() {
  const roots = ['src', 'index.html'];
  // 豁免：token 定义源、canvas 下载图生成器（非 DOM 样式）、index.html 的 theme-color（meta 标签不能用 CSS 变量）。
  const skip = ['src/styles/tokens.css', 'src/contest-card.ts'];
  const files = [];
  async function walk(dir) {
    const { readdir } = await import('node:fs/promises');
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (/\.(vue|css|ts|html)$/.test(entry.name)) files.push(full.replace(/\\/g, '/'));
    }
  }
  await walk(path.join(root, 'src'));
  files.push('index.html');
  const hex = [];
  const sizes = [];
  for (const file of files) {
    const relative = file.replace(/\\/g, '/').replace(/^.*?(src\/|index\.html$)/, '$1');
    if (skip.includes(relative)) continue;
    const raw = await readFile(path.join(root, relative), 'utf8');
    // 注释里的十六进制（如 electron issue 编号）不是颜色，先去掉注释再扫描。
    const content = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1')
      .replace(/<!--[\s\S]*?-->/g, '')
      // 豁免 index.html 的 theme-color（meta 标签不能引用 CSS 变量），其余内容照常扫描。
      .replace(/<meta[^>]*name=["']theme-color["'][^>]*>/g, '');
    const hexHits = [...content.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0]);
    if (hexHits.length) hex.push({ file: relative, count: hexHits.length, samples: [...new Set(hexHits)].slice(0, 4) });
    for (const needle of ['13px', '27px']) {
      const count = content.split(needle).length - 1;
      if (count) sizes.push({ file: relative, needle, count });
    }
  }
  return { hex, sizes, exempt: [...skip, 'index.html (theme-color：meta 标签不能引用 CSS 变量)'] };
}

async function main() {
  if (!existsSync(path.join(root, 'dist-pages'))) {
    console.error('缺少 dist-pages 产物，请先运行 npm run build:pages');
    process.exit(1);
  }
  const preview = startPreview();
  const up = await waitForServer();
  if (!up) {
    preview.kill();
    console.error('preview 服务未能在 30 秒内就绪');
    process.exit(1);
  }
  const browser = await chromium.launch();
  const results = {};
  try {
    for (const theme of themes) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      await context.addInitScript((value) => {
        try {
          window.localStorage.setItem('contest-review:home-mode', 'agent');
          window.localStorage.setItem(`contest-review:${location.pathname}:appearance`, value);
        } catch {
          /* 隐私模式下不可写 */
        }
      }, theme);
      const page = await context.newPage();
      for (const route of routes) {
        await page.evaluate((value) => {
          document.documentElement.dataset.theme = value;
        }, theme);
        results[`${theme}${route}`] = await measurePage(page, route);
      }
      await context.close();
    }
  } finally {
    await browser.close();
    preview.kill();
  }
  const sources = await scanSources();
  const payload = { label, generatedAt: new Date().toISOString(), routes: results, sources };
  const target = path.join(root, outFile);
  await mkdir(path.dirname(target), { recursive: true });
  let existing = {};
  if (existsSync(target)) {
    try {
      existing = JSON.parse(await readFile(target, 'utf8'));
    } catch {
      existing = {};
    }
  }
  const merged = { ...existing, [label]: payload };
  await writeFile(target, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  console.log(`已写入 ${outFile} 的「${label}」段`);
  for (const [key, value] of Object.entries(results)) {
    console.log(
      `${key}: nav=${value.sidebarEntries} tab=${value.tabBarItems} btn=${value.buttons}/${value.viewportButtons} ` +
        `描边卡=${value.outlinedCards} 阴影=${value.shadowedContainers} cta=${value.solidCtas} 禁用串=${value.forbidden.length}`,
    );
  }
  console.log(`静态扫描: hex ${sources.hex.length} 个文件 / 禁用字号 ${sources.sizes.length} 个文件`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
