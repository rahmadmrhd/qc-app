import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';
import { devProxy } from './src/app/dev-proxy.ts';
import { pwaOptions } from './src/app/pwa/pwa-config.ts';

const fromHere = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

const SERVER_DEV_URL = process.env.SERVER_DEV_URL ?? 'http://localhost:8788';

export default defineConfig({
  plugins: [
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    VitePWA(pwaOptions),
  ],
  resolve: {
    alias: {
      '@shared': fromHere('../shared'),
      '@countrylock': fromHere('../countrylock/src'),
      '@': fromHere('./src'),
    },
  },
  server: {
    port: 3000,
    fs: { allow: ['..'] },
    // Backend lokal: `bun run dev:server` (server Bun di :8788; MariaDB dev lokal lewat `bun run qc db:up` /
    // `db:provision`, atau terowongan SSH pemilik). Cookie sesi tetap same-origin (:3000). `devProxy` meneruskan
    // alamat peminta asli agar `--host` tidak membuka dev-login ke jaringan lokal.
    proxy: devProxy(SERVER_DEV_URL),
  },
  build: {
    // Berkas statis yang dilayani server Bun (STATIC_DIR, bawaan server/dist) dengan fallback SPA.
    outDir: '../server/dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1_000,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // Tes interaksi (userEvent + jsdom) bisa melewati 5 dtk saat seluruh suite berjalan paralel.
    testTimeout: 15_000,
  },
});
