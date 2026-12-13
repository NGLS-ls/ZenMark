import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const rootDir = import.meta.dirname;
const pkg = JSON.parse(fs.readFileSync(path.resolve(rootDir, 'package.json'), 'utf8')) as {
  version?: string;
};

export default defineConfig(() => {
  const buildTarget = process.env.BUILD_TARGET || 'web';
  const enablePwa = buildTarget !== 'electron' && buildTarget !== 'capacitor';
  const emitCapacitorSwKiller = buildTarget === 'capacitor';

  // Emit a self-destructing sw.js in Capacitor APK builds so devices upgrading from
  // older VitePWA-enabled APKs (e.g. <= v1.2.0) automatically evict legacy Workbox caches
  // and unregister the stale Service Worker without requiring users to clear app data.
  const capacitorSwCleanupPlugin = {
    name: 'mojian-capacitor-sw-cleanup',
    generateBundle(this: {
      emitFile: (file: { type: 'asset'; fileName: string; source: string }) => void;
    }) {
      if (!emitCapacitorSwKiller) return;
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: [
          '// Self-destructing Service Worker for Capacitor native upgrades (evicts legacy VitePWA caches)',
          "self.addEventListener('install', () => {",
          '  self.skipWaiting();',
          '});',
          "self.addEventListener('activate', (event) => {",
          '  event.waitUntil(',
          '    (async () => {',
          '      try {',
          '        const keys = await caches.keys();',
          '        await Promise.all(keys.map((key) => caches.delete(key)));',
          '      } catch {}',
          '      try {',
          '        await self.registration.unregister();',
          '      } catch {}',
          '      try {',
          "        const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });",
          '        for (const client of clients) {',
          '          if (typeof client.navigate === "function") {',
          '            client.navigate(client.url).catch(() => {});',
          '          }',
          '        }',
          '      } catch {}',
          '    })()',
          '  );',
          '});',
          '',
        ].join('\n'),
      });
    },
  };

  return {
    base: './',
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version || '1.0.0'),
      __DEFAULT_GITHUB_REPO__: JSON.stringify('NGLS-ls/ZenMark'),
      __ENABLE_PWA__: JSON.stringify(enablePwa),
    },
    plugins: [
      react(),
      tailwindcss(),
      ...(emitCapacitorSwKiller ? [capacitorSwCleanupPlugin] : []),
      ...(enablePwa
        ? [
            VitePWA({
              registerType: 'autoUpdate',
              includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png'],
              manifest: {
                id: './',
                name: '墨简 Markdown — 极简双端文档编辑器',
                short_name: '墨简MD',
                description:
                  '极简双端（Windows / Android）通用 Markdown 文档处理器，支持实时预览、图表绘制、云端同步与在线更新。',
                theme_color: '#fafafa',
                background_color: '#fafafa',
                display: 'standalone',
                start_url: './',
                scope: './',
                icons: [
                  {
                    src: 'pwa-192x192.png',
                    sizes: '192x192',
                    type: 'image/png',
                    purpose: 'any',
                  },
                  {
                    src: 'pwa-512x512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'any',
                  },
                  {
                    src: 'pwa-maskable-512x512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'maskable',
                  },
                ],
              },
              workbox: {
                globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
                maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
                runtimeCaching: [
                  {
                    urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
                    handler: 'CacheFirst',
                    options: {
                      cacheName: 'google-fonts-cache',
                      expiration: {
                        maxEntries: 10,
                        maxAgeSeconds: 60 * 60 * 24 * 365,
                      },
                      cacheableResponse: {
                        statuses: [0, 200],
                      },
                    },
                  },
                  {
                    urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
                    handler: 'CacheFirst',
                    options: {
                      cacheName: 'gstatic-fonts-cache',
                      expiration: {
                        maxEntries: 10,
                        maxAgeSeconds: 60 * 60 * 24 * 365,
                      },
                      cacheableResponse: {
                        statuses: [0, 200],
                      },
                    },
                  },
                ],
              },
              devOptions: {
                enabled: false,
              },
            }),
          ]
        : []),
    ],
    resolve: {
      alias: {
        '@': path.resolve(rootDir, '.'),
      },
    },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 30 },
              { name: 'vendor-tiptap', test: /node_modules[\\/](@tiptap|prosemirror-|lowlight)[\\/]/, priority: 25 },
              { name: 'vendor-firebase', test: /node_modules[\\/](firebase|@firebase)[\\/]/, priority: 20 },
              { name: 'vendor-motion', test: /node_modules[\\/](motion|framer-motion)[\\/]/, priority: 15 },
            ],
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
