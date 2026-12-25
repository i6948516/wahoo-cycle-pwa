import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

function normalizeBasePath(value: string | undefined): string {
  const raw = (value ?? '/').trim();
  if (!raw || raw === '/') return '/';
  return `/${raw.replace(/^\/+|\/+$/g, '')}/`;
}

// GitHub Actions задаёт VITE_BASE_PATH как /<repo>/ для project page.
// Для репозитория <user>.github.io и для локальной сборки используется /.
const base = normalizeBasePath(process.env.VITE_BASE_PATH);

export default defineConfig({
  base,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png'],
      manifest: {
        name: 'Cycle Wahoo FIT',
        short_name: 'Wahoo FIT',
        description: 'Анализ кардио-тренировок на сайкле по CSV-файлам Wahoo',
        lang: 'ru',
        theme_color: '#0f766e',
        background_color: '#f4f7f5',
        display: 'standalone',
        orientation: 'portrait-primary',
        // start_url и scope подставляет vite-plugin-pwa из base (для GitHub Pages).
        // Пути иконок относительные — manifest лежит в корне base-пути.
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icons/maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        navigateFallback: 'index.html',
        // Никаких runtime-кэшей для Google API и LLM: офлайн-данные не поддерживаются.
        runtimeCaching: [],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
});
