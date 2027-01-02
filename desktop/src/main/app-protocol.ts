// Protokol `app://qc/...`: menyajikan UI web dari folder lokal (baseline terkemas atau
// `server/dist` saat pengembangan). Tanpa Electron di sini agar dapat diuji di Node: hanya
// pemetaan jalur (anti path traversal), CSP, dan penangan `Request -> Response`.

import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';
import { CATALOG_FILES_PATH } from '@countrylock/bridge-channels';
import { OCR_BASE_PATH } from '@countrylock/ocr/assets';
import { CATALOG_FILE_ID } from '@shared/desktop-catalog';
import { isProxyRoute } from './api-proxy';

export const APP_SCHEME = 'app';
export const APP_HOST = 'qc';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
/** Awalan aset model OCR terkemas (`/ocr/`): disajikan dari `ocrRoot`, tidak pernah fallback `index.html`. */
const OCR_PREFIX = `/${OCR_BASE_PATH.split('/').filter(Boolean)[0]}/`;

/** Susun CSP; `scriptHashes` = hash sha256 skrip inline resmi (mis. skrip tema di index.html). */
export function buildAppCsp(scriptHashes: readonly string[] = []): string {
  // 'wasm-unsafe-eval' hanya mengizinkan kompilasi WebAssembly (pemindai barcode cadangan memakai `zxing-wasm`; Chromium di
  // Windows tak punya BarcodeDetector bawaan). Ini BUKAN `unsafe-eval`: `eval`/`new Function` tetap diblokir.
  const scriptSrc = [
    "'self'",
    "'wasm-unsafe-eval'",
    ...scriptHashes.map((h) => `'sha256-${h}'`),
  ].join(' ');
  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    // Gaya inline dipakai React/Tailwind (atribut style); skrip inline tetap dilarang.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** CSP dasar tanpa skrip inline apa pun (tanpa `unsafe-eval`, tanpa `unsafe-inline` pada skrip; hanya `wasm-unsafe-eval`). */
export const APP_CSP = buildAppCsp();

/** Hash sha256 (base64) tiap `<script>` inline tanpa `src` pada HTML. */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
    const body = match[1] ?? '';
    if (body.trim() === '') continue;
    hashes.push(createHash('sha256').update(body, 'utf8').digest('base64'));
  }
  return hashes;
}

/** Hanya `app://qc/...` yang boleh menjadi tujuan navigasi jendela. */
export function isAppUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === `${APP_SCHEME}:` && parsed.hostname === APP_HOST;
  } catch {
    return false;
  }
}

/**
 * Memetakan `app://qc/<jalur>` ke berkas di bawah `root`. Jalur di luar `root`, host/skema lain,
 * dan jalur yang mencurigakan (`..`, `\`, `:`, NUL) menghasilkan `null`. Rute tanpa ekstensi
 * (rute SPA) dipetakan ke `index.html`.
 */
export function resolveAppFile(
  root: string,
  requestUrl: string,
  allowSpaFallback = true,
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(requestUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${APP_SCHEME}:` || parsed.hostname !== APP_HOST) return null;

  let pathname: string;
  try {
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  if (pathname.includes('\\') || pathname.includes('\0')) return null;

  const segments = pathname.split('/').filter((s) => s !== '');
  for (const segment of segments) {
    if (segment === '..' || segment === '.' || segment.includes(':')) return null;
  }

  const last = segments[segments.length - 1];
  const hasExtension = last !== undefined && extname(last) !== '';
  const rootAbs = resolve(root);
  const target =
    hasExtension || !allowSpaFallback
      ? resolve(rootAbs, ...segments)
      : resolve(rootAbs, 'index.html');

  const rel = relative(rootAbs, target);
  if (
    rel === '' ||
    rel.startsWith('..') ||
    rel.startsWith(sep) ||
    resolve(rootAbs, rel) !== target
  ) {
    return null;
  }
  return target;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

function baseHeaders(contentType: string, csp: string): Record<string, string> {
  return {
    'Content-Type': contentType,
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  };
}

/**
 * `undefined` = bukan jalur katalog; `null` = jalur katalog dengan id tak sah (selalu 404); selain itu id berkas.
 * Id harus lolos `CATALOG_FILE_ID` (tanpa titik/pemisah jalur), jadi tak ada jalur yang keluar dari folder cache.
 */
function catalogFileIdOf(requestUrl: string): string | null | undefined {
  let pathname: string;
  try {
    const parsed = new URL(requestUrl);
    if (parsed.protocol !== `${APP_SCHEME}:` || parsed.hostname !== APP_HOST) return undefined;
    pathname = parsed.pathname;
  } catch {
    return undefined;
  }
  if (!pathname.startsWith(CATALOG_FILES_PATH)) return undefined;
  const id = pathname.slice(CATALOG_FILES_PATH.length);
  return CATALOG_FILE_ID.test(id) ? id : null;
}

/** Awalan `/api` dan `/auth` bukan berkas UI: diserahkan ke proxy API (proses utama). */
function isApiPath(requestUrl: string): boolean {
  try {
    return isProxyRoute(new URL(requestUrl).pathname);
  } catch {
    return false;
  }
}

/** True bila permintaan mengarah ke aset OCR berversi di `app://qc/ocr/...`. */
function isOcrPath(requestUrl: string): boolean {
  try {
    const parsed = new URL(requestUrl);
    if (parsed.protocol !== `${APP_SCHEME}:` || parsed.hostname !== APP_HOST) return false;
    return decodeURIComponent(parsed.pathname).startsWith(OCR_PREFIX);
  } catch {
    return false;
  }
}

/**
 * Penangan `protocol.handle('app', ...)`: jalur tak sah 403, berkas tak ada 404. Jalur `/api/` dan
 * `/auth/` diserahkan ke `proxy`; tanpa proxy (mis. `--smoke-ui`, agar tak menyentuh jaringan) 404.
 */
export function createAppHandler(
  /** Akar berkas UI; fungsi dievaluasi tiap permintaan (bundel aktif dapat berganti). */
  rootOf: string | (() => string),
  proxy?: (request: Request) => Promise<Response>,
  /** Gambar katalog Tipe offline di `/catalog-files/<id>` (cache lokal); tanpa ini jalur itu 404. */
  catalogFiles?: { read(id: string): { data: Buffer; mime: string } | null },
  /** Akar aset OCR terkemas (`ui-baseline`, atau `server/dist` saat pengembangan); dipakai untuk `/ocr/*`. */
  ocrRoot?: string,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const isHead = request.method === 'HEAD';
    const catalogId = catalogFileIdOf(request.url);
    if (catalogId !== undefined) {
      const file = catalogId === null ? null : (catalogFiles?.read(catalogId) ?? null);
      if (!file) {
        return new Response(isHead ? null : 'Tidak ditemukan', {
          status: 404,
          headers: baseHeaders('text/plain', APP_CSP),
        });
      }
      const headers = {
        ...baseHeaders(file.mime, APP_CSP),
        'Content-Length': String(file.data.byteLength),
      };
      return new Response(isHead ? null : new Uint8Array(file.data), {
        status: 200,
        headers,
      });
    }
    if (isApiPath(request.url)) {
      return proxy
        ? proxy(request)
        : new Response(isHead ? null : 'Tidak ditemukan', {
            status: 404,
            headers: baseHeaders('text/plain', APP_CSP),
          });
    }
    const isOcr = isOcrPath(request.url);
    const root = isOcr
      ? (ocrRoot ?? (typeof rootOf === 'function' ? rootOf() : rootOf))
      : typeof rootOf === 'function'
        ? rootOf()
        : rootOf;
    const file = resolveAppFile(root, request.url, !isOcr);
    if (file === null) {
      return new Response(isHead ? null : 'Terlarang', {
        status: 403,
        headers: baseHeaders('text/plain', APP_CSP),
      });
    }
    const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
    if (isHead && !type.startsWith('text/html')) {
      let size: number;
      try {
        const info = await stat(file);
        if (!info.isFile()) {
          return new Response(null, {
            status: 404,
            headers: baseHeaders('text/plain', APP_CSP),
          });
        }
        size = info.size;
      } catch {
        return new Response(null, {
          status: 404,
          headers: baseHeaders('text/plain', APP_CSP),
        });
      }
      return new Response(null, {
        status: 200,
        headers: { ...baseHeaders(type, APP_CSP), 'Content-Length': String(size) },
      });
    }
    let data: Buffer;
    try {
      data = await readFile(file);
    } catch {
      return new Response(isHead ? null : 'Tidak ditemukan', {
        status: 404,
        headers: baseHeaders('text/plain', APP_CSP),
      });
    }
    const csp = type.startsWith('text/html')
      ? buildAppCsp(inlineScriptHashes(data.toString('utf8')))
      : APP_CSP;
    const headers = { ...baseHeaders(type, csp), 'Content-Length': String(data.byteLength) };
    return new Response(isHead ? null : new Uint8Array(data), { status: 200, headers });
  };
}
