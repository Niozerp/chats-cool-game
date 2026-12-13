import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { assetPipelinePlugin } from './scripts/viteAssetPlugin.mjs';

const base = process.env.VITE_BASE ?? '/chats-cool-game/';

export default defineConfig({
  base,
  plugins: [
    assetPipelinePlugin(),
    VitePWA({
      strategies: 'generateSW',
      registerType: 'prompt',
      manifest: {
        name: 'Orbit Eats',
        short_name: 'Orbit Eats',
        description: 'Hot food. Small planet. Too many zombies.',
        theme_color: '#0e1626',
        background_color: '#0e1626',
        display: 'standalone',
        orientation: 'landscape',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest,woff2}'],
        // Precache Tier 0 app shell (root html/icons + top-level assets/*.{js,css,woff2}),
        // never kit GLBs, og-card.png share art, or asset-index.json.
        globIgnores: ['assets/*/*', 'assets/*/*/**', 'assets/asset-index.json', 'og-card.png'],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.endsWith('/assets/asset-index.json'),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'asset-index',
              networkTimeoutSeconds: 3,
            },
          },
          {
            urlPattern: ({ url }) =>
              /\.(?:glb|gltf|png|webp|ktx2|ogg|mp3|wav)$/i.test(url.pathname) &&
              url.pathname.includes('/assets/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'game-assets-v1',
              expiration: {
                maxEntries: 350,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  build: {
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'vendor-three';
        },
      },
    },
  },
  test: {
    isolate: false,
  },
});
