import { ref } from 'vue';

/**
 * 构建版本自检。
 *
 * 发布之后用户可能还停在旧壳里（Service Worker 缓存或 CDN 传播延迟），
 * 于是「改了没生效」看起来像是代码的问题。这里让页面自己知道：
 * 启动后与服务器上的 version.json 比一次，不同就提示刷新。
 *
 * 离线优先：请求失败、404、解析失败一律当作「没有新版」，不打扰用户。
 */
const CHECK_INTERVAL = 10 * 60 * 1000;
/** 缓存前缀与离线壳保持一致：刷新时要连旧缓存一起清掉。 */
const CACHE_PREFIX = 'contest-review-';

/** 当前这份代码的构建号；没有注入时视为本地开发。 */
export const currentBuildId = import.meta.env.VITE_BUILD_ID || 'dev';
/** 有新版可用：首页据此显示一条轻提示。 */
export const updateAvailable = ref(false);

let inFlight: Promise<boolean> | null = null;
let checkedAt = 0;
let known = false;

async function fetchRemoteId(): Promise<string> {
  const url = import.meta.env.BASE_URL + 'version.json';
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) return '';
  const data = (await response.json()) as { id?: unknown };
  return typeof data?.id === 'string' ? data.id : '';
}

/** 服务器上的构建号与本地不一致时，说明这份页面是旧的。 */
export async function checkForUpdate(): Promise<boolean> {
  if (!import.meta.env.VITE_BROWSER) return false;
  if (inFlight) return inFlight;
  const now = Date.now();
  if (now - checkedAt < CHECK_INTERVAL) return known;
  checkedAt = now;
  inFlight = (async () => {
    try {
      const remote = await fetchRemoteId();
      known = !!remote && remote !== currentBuildId;
    } catch {
      known = false;
    }
    return known;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/**
 * 主动向浏览器要最新的壳。
 *
 * 浏览器的「导航触发的壳更新检查」有节流：刚查过的那一次不会再查，
 * 所以用户按了强制刷新也可能还是旧壳在管。显式 update() 不受节流，
 * 这里在发现版本不一致时补上这一步，让「有新版可用」不只是一条提示。
 */
export async function requestShellUpdate(): Promise<void> {
  if (!import.meta.env.VITE_BROWSER) return;
  if (!('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration?.update();
  } catch {
    /* 更新失败不影响使用：提示条还在，用户可以手动刷新 */
  }
}

/**
 * 立刻换成最新版本：让新壳接管、清掉所有旧缓存、重新加载。
 *
 * 每一步都独立兜底：任何一步失败都继续往下走，最后一定 reload，
 * 免得用户卡在半新半旧的壳里。
 */
export async function refreshToLatest(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();
      // 先把新壳拉下来再让它接管：浏览器会节流导航触发的更新检查，
      // 这里显式 update() 一次，避免「点了刷新还是旧壳」。
      await registration?.update();
      const target = registration?.waiting ?? registration?.active ?? navigator.serviceWorker.controller;
      target?.postMessage({ type: 'SKIP_WAITING' });
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        navigator.serviceWorker.addEventListener('controllerchange', done, { once: true });
        setTimeout(done, 3000);
      });
    }
  } catch {
    /* 换壳失败也要继续清缓存重载 */
  }
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX)).map((k) => caches.delete(k)));
    }
  } catch {
    /* 同上 */
  }
  location.reload();
}

/**
 * 启动版本检查：挂载后查一次，从后台切回前台再查一次。
 *
 * 发现版本不一致时顺手向浏览器要一次新壳（update() 不受导航节流影响），
 * 这样「有新版可用」出现时，新壳往往已经在安装。
 * 返回一个停止函数，组件卸载时调用。
 */
export function startUpdateWatcher(): () => void {
  if (!import.meta.env.VITE_BROWSER) return () => {};
  let stopped = false;
  const probe = () => {
    void checkForUpdate().then((found) => {
      if (stopped || !found) return;
      updateAvailable.value = true;
      void requestShellUpdate();
    });
  };
  const timer = setTimeout(probe, 1500);
  const onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    probe();
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisible);
  };
}
