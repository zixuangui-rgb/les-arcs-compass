import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import type { Plugin } from 'vite';

const fileOf = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * Writes the phone numbers into sos.html as plain links, so that they can be dialled without any script. The
 * curated data is their only source; a number or a placeholder that does not work out stops the build.
 */
function injectRescueNumbers(): Plugin {
  const source = fileOf('./src/data/les-arcs-display.json');
  const read = (): Record<string, string> => {
    const { info } = JSON.parse(readFileSync(source, 'utf8')) as { info: { pisteRescuePhone: string; emergencyPhone: string } };
    const { pisteRescuePhone: rescue, emergencyPhone: emergency } = info;
    // "+33 (0)4 79 07 85 66": country code, area, then pairs. The (0) is only dialled inside France.
    const parts = /^(\+\d+) \(0\)(\d \d\d) (\d\d \d\d \d\d)$/.exec(rescue);
    if (!parts || !/^\d{3}$/.test(emergency)) throw new Error(`Unexpected rescue numbers in ${source}`);
    const [, country, area, rest] = parts as unknown as [string, string, string, string];
    return {
      PISTE_RESCUE_TEL: `${country}${area}${rest}`.replaceAll(' ', ''),
      PISTE_RESCUE_DISPLAY_1: `${country} ${area}`,
      PISTE_RESCUE_DISPLAY_2: rest,
      PISTE_RESCUE_NATIONAL: `0${area} ${rest}`.replaceAll(' ', '&nbsp;'),
      EMERGENCY_TEL: emergency,
      EMERGENCY_DISPLAY: emergency,
    };
  };
  return {
    name: 'inject-rescue-numbers',
    transformIndexHtml: {
      order: 'pre',
      handler(html, { filename }) {
        if (!filename.endsWith('sos.html')) return html;
        const numbers = read();
        return html.replace(/%%(\w+?)%%/g, (_, key: string) => {
          const value = numbers[key];
          if (value === undefined) throw new Error(`sos.html: unknown placeholder ${key}`);
          return value;
        });
      },
    },
  };
}

export default defineConfig(({ command, isPreview }) => {
  const base = command === 'build' || isPreview ? '/les-arcs-compass/' : '/';
  return {
    base,
    plugins: [
      injectRescueNumbers(),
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
          description: 'ArcCompass · Les Arcs — 自由 3D 离线雪场地图与路线导航',
          lang: 'zh-CN',
          theme_color: '#6E95C2',
          background_color: '#F7F5F0',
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
          // The whole map has to open on the first day without a network: mjs is MapLibre's worker, geojson the map layers,
          // pbf the lettering, and png includes the terrain tiles in dem-v3.
          // txt: the licence of the font. Left out, a tap on it would be answered with index.html.
          globPatterns: ['**/*.{js,mjs,css,html,svg,png,webp,json,geojson,pbf,woff2,txt}'],
          // Offline, any page the cache does not know becomes index.html. The rescue page must stay itself.
          navigateFallbackDenylist: [/\/sos\.html(?:$|\?)/],
          // That list is matched against path and query. Chat apps add a query of their own, and sos.html?from=x would be
          // the app again. No page here depends on its query for its content, so the cache answers whatever follows the ?.
          ignoreURLParametersMatching: [/^/],
          maximumFileSizeToCacheInBytes: 10 * 1024 * 1024
        }
      })
    ],
    build: {
      // With Vite's default target the worker of MapLibre 6 stops with "e is not defined".
      target: 'es2022',
      // MapLibre with the map is one chunk of 1,023 kB (277 kB gzipped), the routing graph one of 684 kB (57 kB). Both
      // load on their own and are precached.
      chunkSizeWarningLimit: 1100,
      // sos.html is a page of its own: it has to open when the app does not.
      rollupOptions: { input: { main: fileOf('./index.html'), sos: fileOf('./sos.html') } }
    },
    resolve: {
      alias: {
        '@': fileOf('./src')
      }
    },
    test: {
      globals: true,
      environment: 'node',
      include: ['tests/**/*.test.ts']
    }
  };
});
