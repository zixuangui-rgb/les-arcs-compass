import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig(({ command, isPreview }) => {
  const base = command === 'build' || isPreview ? '/les-arcs-compass/' : '/';
  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        // Nobody would see an update prompt on the mountain: a new version takes over by itself.
        registerType: 'autoUpdate',
        // globPatterns already finds the icons. Listing them again would precache them twice.
        includeManifestIcons: false,
        manifest: {
          name: 'ArcCompass · Les Arcs',
          short_name: 'ArcCompass',
          description: '看懂山，分头滑，一起回 — Les Arcs × UCPA 1600 离线雪场地图与路线参考',
          lang: 'zh-CN',
          theme_color: '#F6F2E9',
          background_color: '#F6F2E9',
          display: 'standalone',
          orientation: 'portrait',
          scope: base,
          start_url: base,
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
          ]
        },
        workbox: {
          skipWaiting: true,
          clientsClaim: true,
          globPatterns: ['**/*.{js,css,html,svg,png,json,woff2}'],
          maximumFileSizeToCacheInBytes: 8 * 1024 * 1024
        }
      })
    ],
    build: {
      // The routing graph is one 684 kB data chunk (57 kB gzipped). It loads on its own and is precached.
      chunkSizeWarningLimit: 700
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url))
      }
    },
    test: {
      globals: true,
      environment: 'node',
      include: ['tests/**/*.test.ts']
    }
  };
});
