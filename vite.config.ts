import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
export default defineConfig(({ mode }) => ({
  plugins: [vue()],
  // Opt in only for restricted Windows environments where realpath raises EPERM.
  resolve: { preserveSymlinks: process.env.VITE_PRESERVE_SYMLINKS === '1' },
  base: mode === 'pages' ? process.env.PAGES_BASE_PATH || '/contest-review/' : '/',
  define: {
    'import.meta.env.VITE_STORAGE_MODE': JSON.stringify(mode === 'pages' ? 'browser' : 'server'),
    // Boolean twin of VITE_STORAGE_MODE: written as a literal at branch sites so the
    // server build can dead-code-eliminate the browser-mode dynamic imports.
    'import.meta.env.VITE_BROWSER': JSON.stringify(mode === 'pages'),
    // 构建版本号：页面拿它和服务器上的 version.json 比对，判断自己是不是旧壳。
    'import.meta.env.VITE_BUILD_ID': JSON.stringify(process.env.BUILD_ID || ''),
  },
  build: {
    outDir: mode === 'pages' ? 'dist-pages' : 'dist',
    rollupOptions: {
      output: {
        // zod 是入口块里最大的第三方依赖：单独成块，避免入口块过大。
        manualChunks(id) {
          if (/[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?zod[\\/]/.test(id))
            return 'vendor-zod';
          return undefined;
        },
      },
    },
  },
  server: { proxy: { '/api': 'http://127.0.0.1:3210' } },
}));
