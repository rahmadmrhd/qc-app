import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import {
  OCR_ASSET_VERSION,
  OCR_BASE_PATH,
  OCR_FILES,
  OCR_RUNTIME_FILES,
} from '../countrylock/src/ocr/assets.ts';

const require = createRequire(import.meta.url);
const webDir = dirname(fileURLToPath(import.meta.url));
const modelAssetsDir = resolve(webDir, 'ocr-assets');

const MIME: Record<string, string> = {
  '.ort': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.mjs': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

export function ortDistDir(): string {
  return dirname(require.resolve('onnxruntime-web/ort-wasm-simd-threaded.wasm'));
}

export function ortWasmEntryPath(): string {
  return join(ortDistDir(), 'ort.wasm.min.mjs');
}

function ocrAssetEntries(): Array<{ fileName: string; fullPath: string }> {
  const ortDir = ortDistDir();
  return [
    ...Object.values(OCR_FILES).map((fileName) => ({
      fileName,
      fullPath: join(modelAssetsDir, fileName),
    })),
    ...Object.values(OCR_RUNTIME_FILES).map((fileName) => ({
      fileName,
      fullPath: join(ortDir, fileName),
    })),
  ];
}

/**
 * Menyajikan aset model OCR (`web/ocr-assets/`) serta berkas WASM/MJS `onnxruntime-web` di
 * `/ocr/<OCR_ASSET_VERSION>/`:
 * - Saat dev: lewat middleware Vite tanpa menyalin berkas ke `public/`.
 * - Saat build: lewat `this.emitFile` ke `ocr/<OCR_ASSET_VERSION>/` (di luar `assets/`).
 */
export function ocrAssetsPlugin(): Plugin {
  const entries = ocrAssetEntries();
  const byName = new Map(entries.map((entry) => [entry.fileName, entry.fullPath]));

  return {
    name: 'qc-ocr-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url ?? '';
        const pathname = rawUrl.split('?')[0] ?? '';
        if (!pathname.startsWith(OCR_BASE_PATH)) {
          next();
          return;
        }
        const fileName = pathname.slice(OCR_BASE_PATH.length);
        const fullPath = byName.get(fileName);
        if (!fullPath || !existsSync(fullPath)) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end('Not Found');
          return;
        }
        const contentType = MIME[extname(fileName)] ?? 'application/octet-stream';
        res.statusCode = 200;
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Content-Length', String(statSync(fullPath).size));
        res.end(readFileSync(fullPath));
      });
    },
    generateBundle() {
      for (const entry of entries) {
        if (!existsSync(entry.fullPath)) {
          this.error(`Aset OCR tidak ditemukan: ${entry.fullPath}`);
        }
        this.emitFile({
          type: 'asset',
          fileName: `ocr/${OCR_ASSET_VERSION}/${entry.fileName}`,
          source: readFileSync(entry.fullPath),
        });
      }
    },
  };
}
