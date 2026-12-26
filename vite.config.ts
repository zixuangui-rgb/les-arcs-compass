import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig(({ command }) => {
  const base = command === 'build' ? '/les-arcs-compass/' : '/';
  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg', 'apple-touch-icon.svg'],
        manifest: {
          name: 'ArcCompass · Les Arcs 雪境罗盘',
          short_name: 'ArcCompass',
          description: 'Les Arcs × UCPA 1600 移动端雪道罗盘、水平护航导航与混合小队协同助手',
          theme_color: '#F7F4EE',
          background_color: '#F7F4EE',
          display: 'standalone',
          orientation: 'portrait',
          scope: base,
          start_url: base,
          icons: [
            {
              src: 'favicon.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'any maskable'
            }
          ]
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,json,woff2}'],
          maximumFileSizeToCacheInBytes: 8 * 1024 * 1024
        }
      })
    ],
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
