// 渲染适配器的 render.command：构建 Pages 产物并起 preview 服务，就绪后保持运行。
// 用法：node .design/tools/render.mjs
// 跨 shell 安全（不依赖 && / ||），Windows PowerShell 5.1 下可直接运行。
import { spawn } from 'node:child_process';

const BASE_URL = process.env.DESIGN_BASE_URL ?? 'http://127.0.0.1:4173/contest-review/';
const READY_TIMEOUT_MS = Number(process.env.DESIGN_READY_TIMEOUT_MS ?? 120000);

async function reachable() {
  try {
    const res = await fetch(BASE_URL);
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForServer(timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await reachable()) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

function run(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', ...options });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} 退出码 ${code}`))));
  });
}

let preview;
const shutdown = () => {
  preview?.kill();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

if (await reachable()) {
  console.log(`[render] 已有服务在 ${BASE_URL}，直接复用`);
} else {
  console.log('[render] 构建 Pages 产物…');
  await run('npm', ['run', 'build:pages'], { shell: true });
  console.log('[render] 启动 preview…');
  preview = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'preview', '--mode', 'pages', '--host', '127.0.0.1', '--port', '4173'],
    { stdio: 'inherit' },
  );
}

if (!(await waitForServer(READY_TIMEOUT_MS))) {
  console.error(`[render] ${BASE_URL} 未在 ${READY_TIMEOUT_MS}ms 内就绪`);
  preview?.kill();
  process.exit(1);
}
console.log(`[render] READY ${BASE_URL}`);
