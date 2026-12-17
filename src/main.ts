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
    // 首页恒为今日训练；/classic 保留重定向，兼容旧链接与深链参数。
    { path: '/', component: () => import('./pages/Dashboard.vue') },
    { path: '/classic', redirect: (to) => ({ path: '/', query: to.query }) },
    // 星澪 AI 教练作为二级页：保留对话、引导复盘与只读卡片，不再占首页与底部导航。
    { path: '/coach', component: AgentHome },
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
    // 旧对话页已并入星澪教练页，保留 query 重定向让深链接继续可用。
    { path: '/companion', redirect: (to) => ({ path: '/coach', query: to.query }) },
    { path: '/settings', component: () => import('./pages/Settings.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});
router.beforeEach((to) => {
  const legacy: Record<string, { path: string; view: string }> = {
    '/knowledge:diagnosis': { path: '/statistics', view: 'diagnosis' },
    '/knowledge:training': { path: '/', view: 'plan' },
    '/knowledge:transfers': { path: '/', view: 'transfers' },
    '/statistics:upsolve': { path: '/contests', view: 'upsolve' },
    '/statistics:health': { path: '/settings', view: 'sync' },
  };
  const target = legacy[to.path + ':' + to.query.view];
  if (target) return { path: target.path, query: { ...to.query, view: target.view }, replace: true };
});
createApp(App).use(router).mount('#app');
if (import.meta.env.VITE_BROWSER && 'serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(import.meta.env.BASE_URL + 'sw.js', { scope: import.meta.env.BASE_URL })
      .catch(() => {});
  });
}
