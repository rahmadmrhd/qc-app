// Proxy `app://qc/api/*` dan `app://qc/auth/*` ke server QC (dijalankan proses utama). Renderer
// memanggil origin lokalnya sendiri (same-origin, tanpa CORS, CSP `connect-src 'self'` cukup);
// token Bearer ditambahkan DI SINI dan tak pernah dilihat renderer. Hanya jalur di `PROXY_ALLOW`
// yang diteruskan; header sensitif dari renderer dibuang, `Set-Cookie` server tidak diteruskan.

import { BUILD_ID_HEADER, isBuildId } from '@shared/build-id';
import type { TokenStore } from './auth/token-store';
import type { Settings } from './settings';

// Semua versi API (`/api/v<n>/`) diizinkan; versi yang sebenarnya dilayani server ditentukan
// server (rute tak dikenal = 404 problem+json dari server, bukan dari proksi).
export const PROXY_ALLOW: readonly RegExp[] = [
  /^\/api\/v\d+\//,
  /^\/api\/ping$/,
  /^\/auth\/logout$/,
];

/** Permintaan ke awalan ini ditangani proxy (diizinkan atau ditolak 403), bukan penyaji berkas. */
export function isProxyRoute(pathname: string): boolean {
  return /^\/(api|auth)(\/|$)/.test(pathname);
}

/** Header permintaan yang boleh diteruskan; selebihnya (Cookie, Authorization, Host, ...) dibuang. */
const FORWARD_REQUEST_HEADERS = [
  'accept',
  'accept-language',
  'content-type',
  'content-length',
  'if-match',
  'if-none-match',
  'range',
  'x-requested-with',
];

/** Header respons yang tak boleh diteruskan: kuki dan yang berkaitan dengan pengodean badan. */
const DROP_RESPONSE_HEADERS = [
  'set-cookie',
  'set-cookie2',
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
];

/**
 * Respons proxy dilayani di origin `app://qc`, yang memegang `window.qcBridge`. Bila rute server
 * pernah menjawab HTML (atau ada navigasi tingkat atas ke sana), dokumen itu akan berjalan dengan
 * hak halaman aplikasi. CSP `default-src 'none'; sandbox` melumpuhkan skrip dan menaruh dokumen di
 * origin buram; `nosniff` mencegah tipe isi ditebak. Header ini tak memengaruhi `<img>`,
 * `fetch`, dan unduhan (CSP hanya berlaku bagi dokumen dan worker), dan selalu menimpa milik server.
 */
const HARDENING_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ['Content-Security-Policy', "default-src 'none'; sandbox"],
  ['X-Content-Type-Options', 'nosniff'],
];

function hardened(response: Response): Response {
  for (const [name, value] of HARDENING_HEADERS) response.headers.set(name, value);
  return response;
}

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);

export interface ApiProxyDeps {
  settings: () => Pick<Settings, 'serverUrl'>;
  tokens: TokenStore;
  /** `net.fetch` Electron di aplikasi; `fetch` global di tes. */
  fetchImpl?: typeof fetch;
  /** Dipanggil saat sesi berakhir (401 dari server atau keluar). */
  onUnauthenticated(): void;
  /** Id build web yang disajikan server (`X-QC-Build`) pada respons upstream; tak pernah melempar ke pemanggil. */
  onServerBuild?: (id: string) => void;
}

/**
 * Di `protocol.handle` Electron, `request.signal` tak pernah aktif saat renderer abort atau memuat
 * ulang; yang dipanggil hanya `cancel` body respons. Tanpa ini sambungan SSE ke server tertinggal.
 */
function abortOnCancel(
  body: ReadableStream<Uint8Array>,
  upstream: AbortController,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel() {
      upstream.abort();
    },
  });
}

function problem(status: number, code: string, title: string, detail: string): Response {
  return new Response(
    JSON.stringify({
      type: 'about:blank',
      title,
      status,
      detail,
      code,
      requestId: 'desktop-proxy',
    }),
    {
      status,
      headers: {
        'Content-Type': 'application/problem+json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    },
  );
}

const forbidden = (detail: string): Response => problem(403, 'FORBIDDEN', 'Akses ditolak', detail);

/** Jalur aman: bukan `..`/`.`/segmen kosong (`//`), tanpa `\`, NUL, atau karakter kontrol, juga setelah didekode. */
function isCleanPath(pathname: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  for (const candidate of [pathname, decoded]) {
    if (candidate.includes('\\') || candidate.includes('//')) return false;
    for (let i = 0; i < candidate.length; i += 1) {
      const code = candidate.charCodeAt(i);
      if (code < 0x20 || code === 0x7f) return false;
    }
    const segments = candidate.split('/').slice(1);
    // Segmen terakhir boleh kosong (garis miring penutup); selebihnya tidak.
    for (let i = 0; i < segments.length; i += 1) {
      const segment = segments[i] ?? '';
      if (segment === '..' || segment === '.') return false;
      if (segment === '' && i < segments.length - 1) return false;
    }
  }
  return true;
}

export function createApiProxy(deps: ApiProxyDeps): (request: Request) => Promise<Response> {
  const doFetch = deps.fetchImpl ?? fetch;

  const handle = async (request: Request): Promise<Response> => {
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return forbidden('Alamat tidak sah');
    }
    if (url.protocol !== 'app:' || url.hostname !== 'qc') return forbidden('Asal tidak sah');

    const method = request.method.toUpperCase();
    if (!METHODS.has(method)) {
      return problem(405, 'VALIDATION', 'Metode tidak diizinkan', 'Metode tidak didukung');
    }
    if (!isCleanPath(url.pathname) || !PROXY_ALLOW.some((rule) => rule.test(url.pathname))) {
      return forbidden('Jalur tidak diizinkan');
    }

    // Keluar: hapus token lokal tanpa menghubungi server (token desktop tak punya sisi server).
    if (url.pathname === '/auth/logout') {
      deps.tokens.clear();
      deps.onUnauthenticated();
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }

    const target = `${deps.settings().serverUrl}${url.pathname}${url.search}`;
    const headers = new Headers();
    for (const name of FORWARD_REQUEST_HEADERS) {
      const value = request.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    const stored = deps.tokens.get();
    if (stored) headers.set('Authorization', `Bearer ${stored.token}`);

    const hasBody = method !== 'GET' && method !== 'HEAD' && request.body !== null;
    const abort = new AbortController();
    const init: RequestInit & { duplex?: 'half' } = {
      method,
      headers,
      redirect: 'manual',
      signal: AbortSignal.any([request.signal, abort.signal]),
    };
    if (hasBody) {
      init.body = request.body;
      init.duplex = 'half';
    }

    let upstream: Response;
    try {
      upstream = await doFetch(target, init);
    } catch {
      // Server mati/tak terjangkau (atau dibatalkan): bukan crash; pesan tanpa alamat/token.
      return problem(
        503,
        'UNAVAILABLE',
        'Layanan tidak tersedia',
        'Server QC tidak dapat dihubungi',
      );
    }

    // Hapus token hanya bila MASIH token yang dipakai permintaan ini: 401 terlambat dari token lama
    // tak boleh menghapus token hasil login ulang (atau memanggil ulang keluar yang sudah terjadi).
    if (upstream.status === 401 && stored && deps.tokens.get()?.token === stored.token) {
      deps.tokens.clear();
      deps.onUnauthenticated();
    }

    const serverBuild = upstream.headers.get(BUILD_ID_HEADER);
    if (isBuildId(serverBuild)) {
      try {
        deps.onServerBuild?.(serverBuild);
      } catch {
        // Pemantau versi tak boleh mengganggu respons API.
      }
    }
    const responseHeaders = new Headers(upstream.headers);
    for (const name of DROP_RESPONSE_HEADERS) responseHeaders.delete(name);
    return new Response(upstream.body && abortOnCancel(upstream.body, abort), {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  };

  return async (request) => hardened(await handle(request));
}
