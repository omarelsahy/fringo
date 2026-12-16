import fs from 'node:fs'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { devScenarioApiPlugin } from './vite-dev-scenario-plugin'

export default defineConfig(({ mode }) => ({
  // `vite build --mode demo`: static, backend-free preview (see src/demo/).
  base: mode === 'demo' ? './' : '/',
  plugins: [
    react(),
    tailwindcss(),
    mode === 'development' ? devScenarioApiPlugin() : null,
    mode === 'demo'
      ? {
          name: 'fringo-demo-pglite-bundle',
          resolveId: (id: string) => (id === 'virtual:pglite-fs-bundle' ? '\0pglite-fs-bundle' : null),
          load: (id: string) =>
            id === '\0pglite-fs-bundle'
              ? `export default ${JSON.stringify(
                  fs.readFileSync(path.resolve(__dirname, 'node_modules/@electric-sql/pglite/dist/pglite.data')).toString('base64'),
                )}`
              : null,
        }
      : null,
    mode === 'demo'
      ? {
          name: 'fringo-demo-html',
          transformIndexHtml: (html: string) =>
            html
              .replace(', viewport-fit=cover', '')
              .replace(
                '<title>Fringo</title>',
                '<title>Fringo demo</title>\n    <meta name="claude:search" content="A playable demo of Fringo, a hidden-event party game where friends secretly write actions for each other and race to complete bingo-style boards. Switch between made-up players, mark squares, vote on actions and try the host tools. Dark indigo mobile app with a yellow demo bar." />',
              ),
        }
      : null,
    mode === 'demo' ? null : VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'Fringo',
        short_name: 'Fringo',
        description: 'Hidden-event social game for friends',
        theme_color: '#6366f1',
        background_color: '#0f172a',
        display: 'standalone',
        start_url: '/',
        icons: [
          {
            src: '/favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/.*\.supabase\.co\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'supabase-api',
              networkTimeoutSeconds: 10,
            },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: [
      ...(mode === 'demo'
        ? [{ find: /^@\/lib\/supabase$/, replacement: path.resolve(__dirname, './src/demo/supabase.ts') }]
        : []),
      { find: '@', replacement: path.resolve(__dirname, './src') },
    ],
  },
  optimizeDeps: {
    exclude: ['@electric-sql/pglite'],
  },
  server: {
    port: 5173,
    strictPort: true,
    cors: true,
  },
}))
