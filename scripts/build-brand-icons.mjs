// 从 src/brand/marks.ts 生成品牌图标资源：
//   public/brand-mark.svg   —— 矢量（页面内联与 SVG favicon 用）
//   public/favicon.png      —— 512 PNG（老浏览器兜底）
//   build/icon.png          —— 512 PNG（Electron 打包图标）
// 另在 docs/verification/brand-icons/ 产出一张预览拼图，供人工确认笔形。
//
// 用法：node scripts/build-brand-icons.mjs
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MARK_VIEWBOX = '0 0 24 24';
const MARK_STROKE = 1.5;

/** marks.ts 是 TypeScript 源，这里用最小解析读取它，避免引入编译步骤。 */
async function readMarks() {
  const source = await readFile(path.join(root, 'src/brand/marks.ts'), 'utf8');
  const pick = (name) => {
    const match = source.match(new RegExp(`${name}[^=]*=\\s*\\[([\\s\\S]*?)\\];`));
    if (!match) throw new Error(`marks.ts 里找不到 ${name}`);
    return [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  };
  const nav = source.match(/navMarks[^=]*=\s*\{([\s\S]*?)\};/);
  if (!nav) throw new Error('marks.ts 里找不到 navMarks');
  const entries = [...nav[1].matchAll(/(today|problems|me)\s*:\s*\[([\s\S]*?)\]/g)].map((m) => [
    m[1],
    [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]),
  ]);
  return { brandMark: pick('brandMark'), aiMark: pick('aiMark'), navMarks: Object.fromEntries(entries) };
}

function svg(paths, { stroke = MARK_STROKE, color = 'currentColor', size = 24 } = {}) {
  const body = paths.map((d) => `  <path d="${d}" />`).join('\n');
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_VIEWBOX}" width="${size}" height="${size}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">`,
    body,
    '</svg>',
    '',
  ].join('\n');
}

async function main() {
  const marks = await readMarks();
  const publicDir = path.join(root, 'public');
  const buildDir = path.join(root, 'build');
  const previewDir = path.join(root, 'docs/verification/brand-icons');
  await mkdir(publicDir, { recursive: true });
  await mkdir(buildDir, { recursive: true });
  await mkdir(previewDir, { recursive: true });

  const brandSvg = svg(marks.brandMark);
  await writeFile(path.join(publicDir, 'brand-mark.svg'), brandSvg, 'utf8');
  await writeFile(path.join(previewDir, 'brand-mark.svg'), brandSvg, 'utf8');
  for (const [key, paths] of Object.entries(marks.navMarks)) {
    await writeFile(path.join(previewDir, `nav-${key}.svg`), svg(paths), 'utf8');
  }
  await writeFile(path.join(previewDir, 'ai-mark.svg'), svg(marks.aiMark), 'utf8');

  let sharp = null;
  try {
    sharp = (await import('sharp')).default;
  } catch {
    console.warn('未安装 sharp：跳过 PNG 光栅化（SVG 资源已生成）');
  }
  if (sharp) {
    const raster = async (paths, size, file) => {
      const buffer = Buffer.from(svg(paths, { size }));
      await sharp(buffer, { density: 384 }).resize(size, size, { fit: 'contain' }).png().toFile(file);
    };
    await raster(marks.brandMark, 512, path.join(publicDir, 'favicon.png'));
    await raster(marks.brandMark, 512, path.join(buildDir, 'icon.png'));
    await raster(marks.brandMark, 32, path.join(previewDir, 'favicon-32.png'));
    await raster(marks.brandMark, 64, path.join(previewDir, 'favicon-64.png'));
    await raster(marks.brandMark, 20, path.join(previewDir, 'brand-20.png'));
    await raster(marks.aiMark, 14, path.join(previewDir, 'ai-14.png'));
    for (const [key, paths] of Object.entries(marks.navMarks)) {
      await raster(paths, 20, path.join(previewDir, `nav-${key}-20.png`));
    }
    console.log('已生成 PNG 资源（favicon / Electron 图标 / 预览图）');
  }

  console.log('已生成 SVG 资源：public/brand-mark.svg 与 docs/verification/brand-icons/');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
