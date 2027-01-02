import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';
import { BUILD_ID_FILE } from '../shared/build-id.ts';
import { ocrAssetsPlugin, ortWasmEntryPath } from './ocr-assets-plugin.ts';
import { devProxy } from './src/app/dev-proxy.ts';
import { pwaOptions } from './src/app/pwa/pwa-config.ts';

const fromHere = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

const SERVER_DEV_URL = process.env.SERVER_DEV_URL ?? 'http://localhost:8788';

// Id unik per build (shared/build-id.ts): ditanam di bundel dan ditulis ke `build-id.txt` untuk server.
const BUILD_ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.slice(0, 32);

export default defineConfig({
  define: { __QC_BUILD_ID__: JSON.stringify(BUILD_ID) },
  plugins: [
    {
      name: 'qc-build-id',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: BUILD_ID_FILE, source: BUILD_ID });
      },
    },
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    VitePWA(pwaOptions),
    ocrAssetsPlugin(),
  ],
  worker: {
    format: 'es',
  },
  resolve: {
    alias: [
      { find: '@shared', replacement: fromHere('../shared') },
      { find: '@countrylock', replacement: fromHere('../countrylock/src') },
      { find: '@', replacement: fromHere('./src') },
      // Pakai build WASM-eksternal (14,8 MB, bukan JSEP 29,5 MB) dan hindari `.wasm` duplikat di `assets/`.
      { find: /^onnxruntime-web$/, replacement: ortWasmEntryPath() },
    ],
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
    rollupOptions: {
      output: {
        // Nama tetap untuk potongan `pdf-lib` (bawaannya `es-*`) dan `@revolist/*` (bawaannya nama internal Stencil),
        // agar dapat dikecualikan dari pra-cache di `pwa-config.ts`.
        chunkFileNames: (chunk) => {
          if (chunk.moduleIds.some((id) => id.includes('/node_modules/pdf-lib/'))) {
            return 'assets/pdf-lib-[hash].js';
          }
          if (
            chunk.name !== 'import-grid' &&
            chunk.moduleIds.some((id) => id.includes('/node_modules/@revolist/'))
          ) {
            return 'assets/revogrid-[name]-[hash].js';
          }
          return 'assets/[name]-[hash].js';
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // Tes interaksi (userEvent + jsdom) bisa melewati 5 dtk saat seluruh suite berjalan paralel.
    testTimeout: 15_000,
  },
});
