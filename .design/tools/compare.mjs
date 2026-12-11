// 把多张真实渲染截图拼成一张带标签的对比总览图（S1 方向挑选用）。
// 用法：node .design/tools/compare.mjs --out .design/artifacts/compare.png --cols 2 --title "..." a=path.png b=path.png
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const index = args.indexOf('--' + name);
  return index >= 0 ? args[index + 1] : fallback;
};
const VALUE_OPTS = new Set(['out', 'cols', 'title', 'cell']);
const pairs = [];
for (let index = 0; index < args.length; index += 1) {
  const value = args[index];
  if (value.startsWith('--')) {
    if (VALUE_OPTS.has(value.slice(2))) index += 1; // 跳过该选项的取值
    continue;
  }
  if (value.includes('=')) pairs.push(value);
}

const out = resolve(opt('out', '.design/artifacts/compare.png'));
const cols = Number(opt('cols', 2));
const title = opt('title', '视觉方向对比');
const cellWidth = Number(opt('cell', 700));

const cells = pairs.map((pair) => {
  const index = pair.indexOf('=');
  const file = resolve(pair.slice(index + 1));
  // setContent 走 about:blank，file:// 图片会被 Chromium 拦下；内联成 data URL 更稳。
  const base64 = readFileSync(file).toString('base64');
  return { label: pair.slice(0, index), src: `data:image/png;base64,${base64}` };
});

const html = `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; padding: 28px; background: #101418; color: #e8edf3; font: 14px/1.5 'Microsoft YaHei UI', 'PingFang SC', sans-serif; }
  h1 { margin: 0 0 6px; font-size: 20px; }
  p.note { margin: 0 0 20px; color: #9aa7b6; font-size: 13px; }
  .grid { display: grid; grid-template-columns: repeat(${cols}, ${cellWidth}px); gap: 20px; }
  figure { margin: 0; }
  figcaption { padding: 8px 2px; font-weight: 600; }
  img { display: block; width: ${cellWidth}px; border-radius: 10px; border: 1px solid #2b3440; }
</style>
<h1>${title}</h1>
<p class="note">同一页面 · 同一视口 1440×1000 · 同一主题 · 同一种子数据；仅视觉变量不同。真实渲染截图，未做修饰。</p>
<div class="grid">
${cells.map((cell) => `<figure><figcaption>${cell.label}</figcaption><img src="${cell.src}"></figure>`).join('\n')}
</div>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: cols * cellWidth + (cols - 1) * 20 + 56, height: 900 } });
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForFunction(() => [...document.images].every((img) => img.complete && img.naturalWidth > 0));
  mkdirSync(dirname(out), { recursive: true });
  await page.screenshot({ path: out, fullPage: true });
  console.log(JSON.stringify({ out, cells: cells.map((cell) => cell.label) }, null, 2));
} finally {
  await browser.close();
}
