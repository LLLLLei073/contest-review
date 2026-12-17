import { createApp } from 'vue';
import { createRouter, createWebHistory, createWebHashHistory } from 'vue-router';
import App from './App.vue';
import AgentHome from './pages/AgentHome.vue';
import './styles/tokens.css';
import './styles/layout.css';
import './styles/growth.css';
import './styles/astra.css';
import './styles/chat.css';
import { initializeAppearance } from './composables/useAppearance';
initializeAppearance();
const router = createRouter({
  // Literal branch: only one history implementation survives per build mode.
  history: import.meta.env.VITE_BROWSER ? createWebHashHistory(import.meta.env.BASE_URL) : createWebHistory(),
  scrollBehavior: (to, from, saved) => {
    if (saved) return saved;
    // Section and tool switches update the query without leaving the page.
    if (to.path === from.path) return false;
    return { top: 0 };
  },
  routes: [
    // 首页即星澪 AI 教练对话主场：对话、日历与今日安排都在这里。
    { path: '/', component: AgentHome },
    // 今日训练工作台（题单、计划、迁移）：从首页今日安排条或二级入口进入。
    { path: '/today', component: () => import('./pages/Dashboard.vue') },
    // 旧入口兼容：/classic 去今日训练，/coach 与 /companion 并入首页对话。
    { path: '/classic', redirect: (to) => ({ path: '/today', query: to.query }) },
    { path: '/coach', redirect: (to) => ({ path: '/', query: to.query }) },
    { path: '/battle', component: () => import('./pages/Battle.vue') },
    { path: '/problems', component: () => import('./pages/AgentView.vue') },
    { path: '/problems/:key', component: () => import('./pages/AgentView.vue') },
    { path: '/contests', component: () => import('./pages/AgentContests.vue') },
    // 模拟赛已并入比赛复盘分区，保留旧路径重定向。
    { path: '/simulation', redirect: { path: '/contests', query: { view: 'simulation' } } },
    { path: '/insights', component: () => import('./pages/AgentInsights.vue') },
    { path: '/statistics', component: () => import('./pages/Statistics.vue') },
    { path: '/knowledge', component: () => import('./pages/Knowledge.vue') },
    { path: '/my', component: () => import('./pages/MySpace.vue') },
    { path: '/growth', component: () => import('./pages/Growth.vue') },
    // 旧对话页已并入首页，保留 query 重定向让深链接继续可用。
    { path: '/companion', redirect: (to) => ({ path: '/', query: to.query }) },
    { path: '/settings', component: () => import('./pages/Settings.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});
router.beforeEach((to) => {
  // 旧首页的子视图参数（计划/迁移/长期计划等）全部迁到今日训练工作台。
  if (to.path === '/') {
    const view = typeof to.query.view === 'string' ? to.query.view : '';
    if (['plan', 'transfers', 'program', 'training', 'path', 'today'].includes(view)) {
      const query: Record<string, string> = {};
      for (const [key, value] of Object.entries(to.query))
        if (typeof value === 'string' && key !== 'view') query[key] = value;
      if (view === 'transfers') query.view = 'transfers';
      else if (view !== 'today') query.view = 'plan';
      return { path: '/today', query, replace: true };
    }
  }
  const legacy: Record<string, { path: string; view?: string }> = {
    '/knowledge:diagnosis': { path: '/statistics', view: 'diagnosis' },
    '/knowledge:training': { path: '/today', view: 'plan' },
    '/knowledge:transfers': { path: '/today', view: 'transfers' },
    '/statistics:upsolve': { path: '/contests', view: 'upsolve' },
    '/statistics:health': { path: '/settings', view: 'sync' },
  };
  const target = legacy[to.path + ':' + to.query.view];
  if (target) {
    const query: Record<string, string> = {};
    for (const [key, value] of Object.entries(to.query))
      if (typeof value === 'string' && key !== 'view') query[key] = value;
    if (target.view) query.view = target.view;
    return { path: target.path, query, replace: true };
  }
});
createApp(App).use(router).mount('#app');
if (import.meta.env.VITE_BROWSER && 'serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(import.meta.env.BASE_URL + 'sw.js', { scope: import.meta.env.BASE_URL })
      .catch(() => {});
  });
}
