import type { VitePWAOptions } from 'vite-plugin-pwa';
import { THEME_COLORS } from '../../modules/theme/theme.ts';
import { SERVER_PATH_DENYLIST } from './server-paths.ts';

// Impor relatif berekstensi (bukan alias `@/`): berkas ini juga dimuat `vite.config.ts` oleh pemuat konfigurasi Vite.
export { SERVER_PATH_DENYLIST };

/**
 * Ambang ukuran berkas yang ikut pra-cache (byte, tidak terkompres). Berkas di atasnya (potongan berat seperti
 * halaman QR dengan `pdf-lib`) tidak dipra-cache dan dicache saat pertama dipakai (`CacheFirst` di bawah, FR-P9).
 * Nilai diverifikasi dengan build nyata; `scripts/verify-dist.ts` menjaga total pra-cache <= 5 MB (NFR-P2).
 */
export const PRECACHE_MAX_FILE_BYTES = 1_000_000;

/**
 * Naikkan setiap kali gambar ikon berganti: PWA yang sudah terpasang hanya memperbarui ikonnya bila alamat ikon di
 * manifest berubah, bukan bila isi berkasnya saja yang berubah.
 */
const ICON_VERSION = '?v=2';

/**
 * Konfigurasi `vite-plugin-pwa` (Workbox `generateSW`) di satu tempat.
 *
 * Titik perluasan: skrip service worker tambahan (mis. penanganan pesan atau fitur Fase 2) ditambahkan lewat
 * `workbox.importScripts` (berkas statis di `web/public/`), BUKAN dengan beralih ke `injectManifest`. Dipakai oleh
 * `push-sw.js` (handler push dan klik notifikasi Serah Terima) dan `sync-sw.js` (Background Sync antrean Serah
 * Terima, Tahap D); kedua berkas itu tidak dipra-cache (`globIgnores`) agar selalu diambil ulang saat peramban
 * memeriksa pembaruan service worker.
 *
 * Aturan keras: service worker TIDAK boleh men-cache atau menjawab `/api`, `/auth`, `/sync`, dan tidak boleh
 * menyimpan jawaban API atau isi berkas pengguna di Cache Storage (FR-P8, NFR-P3). Karena itu `runtimeCaching`
 * hanya berisi aset berhash same-origin di `/assets/`.
 */
export const pwaOptions: Partial<VitePWAOptions> = {
  strategies: 'generateSW',
  // Versi baru tidak mengambil alih halaman sebelum pengguna menyetujui (FR-P12): `skipWaiting` hanya lewat pesan.
  registerType: 'prompt',
  // Pendaftaran dikerjakan `app/pwa/update.ts` (Task 7), bukan skrip yang disisipkan plugin.
  injectRegister: false,
  manifest: {
    name: 'QC App',
    short_name: 'QC',
    lang: 'id',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    theme_color: THEME_COLORS.light,
    background_color: THEME_COLORS.light,
    icons: [
      {
        src: `/icons/icon-192.png${ICON_VERSION}`,
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: `/icons/icon-512.png${ICON_VERSION}`,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: `/icons/icon-maskable-512.png${ICON_VERSION}`,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  },
  workbox: {
    globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
    // `assets/xlsx-*.js` = pembaca spreadsheet impor Barang Masuk (~490 KB, dimuat malas): tidak dipra-cache agar
    // anggaran pra-cache tak terlampaui; tersimpan oleh `runtimeCaching` di bawah saat pertama dipakai.
    // `assets/pdf-lib-*.js` (dinamai di `vite.config.ts`) dan `assets/use-qr-export-*.js` = pembuat PDF, dimuat malas;
    // dulu satu potongan di atas 1 MB yang otomatis tidak dipra-cache, kini terpecah karena dipakai cetak PDF massal.
    globIgnores: [
      'push-sw.js',
      'sync-sw.js',
      'assets/xlsx-*.js',
      'assets/pdf-lib-*.js',
      'assets/use-qr-export-*.js',
      // Terminal Country Lock hanya berguna di desktop (aset lokal): tidak dipra-cache.
      'assets/terminal-xterm-*.js',
      // Tabel impor Serial Number (`@revolist/react-datagrid`, dimuat malas): tidak dipra-cache agar anggaran tetap aman.
      'assets/import-grid-*.js',
      'assets/import-grid-*.css',
      'assets/revogrid-*.js',
      // Worker OCR Country Lock (onnxruntime-web / ppu-paddle-ocr): tidak dipra-cache agar anggaran 5,5 MB terjaga.
      'assets/ocr.worker-*.js',
    ],
    importScripts: ['push-sw.js', 'sync-sw.js'],
    maximumFileSizeToCacheInBytes: PRECACHE_MAX_FILE_BYTES,
    navigateFallback: '/index.html',
    navigateFallbackDenylist: SERVER_PATH_DENYLIST,
    cleanupOutdatedCaches: true,
    clientsClaim: true,
    runtimeCaching: [
      {
        // Potongan berhash yang tidak dipra-cache (terlalu besar, mis. halaman QR): cache saat pertama dipakai.
        // `.wasm` = cadangan pemindai kamera (zxing-wasm, ~400 KB gzip; hanya dimuat bila peramban tak punya
        // `BarcodeDetector`): tidak dipra-cache, tetapi tersimpan setelah pemakaian pertama agar kamera tetap jalan offline.
        urlPattern: ({ url, sameOrigin }) =>
          sameOrigin &&
          url.pathname.startsWith('/assets/') &&
          /\.(?:js|css|wasm)$/.test(url.pathname),
        handler: 'CacheFirst',
        options: {
          cacheName: 'qc-assets',
          // Grid impor Serial menambah ~18 potongan kecil; 30 membuat potongan lain tergusur.
          expiration: { maxEntries: 60 },
          cacheableResponse: { statuses: [200] },
        },
      },
    ],
  },
  devOptions: { enabled: false },
  // Potongan di atas PRECACHE_MAX_FILE_BYTES memang sengaja tidak dipra-cache (FR-P9): cukup peringatan di log build,
  // bukan galat (bawaan plugin 2.x melempar galat).
  showMaximumFileSizeToCacheInBytesWarning: true,
};
