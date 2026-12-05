import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import { resolveDemoMode } from './shared/demo-mode';
import { resolveSetupPage } from './shared/setup-mode';

// Only variables prefixed VITE_ are ever exposed to browser code. DATABASE_URL has no such
// prefix and therefore can never reach the client bundle.
export default defineConfig(({ command }) => {
  const demo = resolveDemoMode({
    vercelEnv: process.env.VERCEL_ENV,
    onVercel: Boolean(process.env.VERCEL),
    explicitFlag: process.env.VITE_DEMO_MODE,
    isDevServer: command === 'serve',
  });
  if (command === 'build') console.log(`Demo mode: ${demo.enabled ? 'ENABLED' : 'disabled'} (${demo.reason})`);

  return {
    plugins: [react(), tailwindcss()],
    define: {
      // Compile-time constant. When false, the bundler removes all demo code.
      __DEMO_ENABLED__: JSON.stringify(demo.enabled),
      // Compile-time constant: Preview builds show a "shared live database" warning banner.
      __PREVIEW_BUILD__: JSON.stringify(process.env.VERCEL_ENV?.trim().toLowerCase() === 'preview'),
      // Compile-time constant: the first-Admin setup page exists only in Preview/dev builds.
      __SETUP_PAGE_ENABLED__: JSON.stringify(
        resolveSetupPage({ vercelEnv: process.env.VERCEL_ENV, onVercel: Boolean(process.env.VERCEL), isDevServer: command === 'serve' }),
      ),
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
        '@shared': fileURLToPath(new URL('./shared', import.meta.url)),
      },
    },
    server: {
      port: 5173,
      // `npm run dev:api` serves /api locally (or use `vercel dev`).
      proxy: { '/api': { target: `http://localhost:${process.env.API_PORT ?? 3000}`, changeOrigin: false } },
    },
    build: { outDir: 'dist', sourcemap: false },
  };
});
