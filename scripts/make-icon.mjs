import sharp from 'sharp';
import { mkdirSync, copyFileSync } from 'node:fs';

// 应用图标：纯几何「回」字标——深底圆角方形 + 品牌青色同心方框（「回」字本义外框内格）。
// sharp 画 SVG 形状（不渲染文字），避免中文字体依赖。
const teal = '#146a83';
const tealSoft = '#2f93a8';
const dark = '#111418';

const svg = (size) => {
  const s = size / 512;
  const r = 96 * s;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${r}" fill="${dark}"/>
  <rect x="96" y="96" width="320" height="320" rx="${48 * s}" fill="none" stroke="${teal}" stroke-width="${40 * s}"/>
  <rect x="192" y="192" width="128" height="128" rx="${20 * s}" fill="${tealSoft}"/>
  <circle cx="404" cy="404" r="${28 * s}" fill="${tealSoft}"/>
</svg>`;
};

mkdirSync('build', { recursive: true });
mkdirSync('public', { recursive: true });
await sharp(Buffer.from(svg(512))).png().toFile('build/icon.png');
await sharp(Buffer.from(svg(64)))
  .resize(32, 32)
  .png()
  .toFile('public/favicon.png');
// 窗口图标（BrowserWindow 用，随 electron-dist 打包）
copyFileSync('build/icon.png', 'electron-dist/icon.png');
console.log('icons written: build/icon.png (512), public/favicon.png (32), electron-dist/icon.png');
