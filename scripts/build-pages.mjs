import { execFileSync } from 'node:child_process';

/**
 * Pages 构建编排。
 *
 * 三件事按顺序做：算出构建版本号（页面要拿它判断自己是不是旧壳）、
 * 用同一个 base 构建、再生成离线壳与 version.json。版本号在整条链路上必须一致，
 * 否则页面会误判「有新版」或者永远不提示。
 *
 * 用法：node scripts/build-pages.mjs [--base=/] [--out=dist-pages]
 */
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const hit = args.find((a) => a.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const base = arg('base', process.env.PAGES_BASE_PATH || '/contest-review/');
const out = arg('out', 'dist-pages');

function gitShortHash() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'nogit';
  }
}
// 版本号 = 提交 + 构建时刻：同一提交的不同构建也能区分开。
const buildId = `${gitShortHash()}-${Date.now().toString(36)}`;
process.env.BUILD_ID = buildId;
process.env.PAGES_BASE_PATH = base;

const node = process.execPath;
function run(file, extra) {
  execFileSync(file, extra, { stdio: 'inherit' });
}

// 直接跑 vite 的入口：不经过 npx（Windows 上 .cmd 需要 shell，会带来转义告警）。
console.log(`Building pages build ${buildId} (base ${base})`);
run(node, ['node_modules/vite/bin/vite.js', 'build', '--mode', 'pages']);
run(node, ['scripts/build-atcoder-resources.mjs']);
run(node, ['scripts/build-offline.mjs']);
console.log('Pages build ready: ' + out + ' (build ' + buildId + ')');
