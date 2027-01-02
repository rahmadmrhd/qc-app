import { buildInfo } from '@server/core/build-info';
import { httpStatusOf, type RouteTable, toErrorBody } from '@server/core/router';
import { readBuildId } from '@server/http/build-id';
import { openApiResponse } from '@server/http/openapi';
import { problemResponse, toProblem } from '@server/http/problem';
import { registerRest, restNotFound } from '@server/http/rest';
import {
  type AppBindings,
  csrfGuard,
  errorEnvelope,
  isRestPath,
  newRequestId,
  securityHeaders,
} from '@server/http/security';
import { isServerPath, serveStatic } from '@server/http/static';
import { authApp } from '@server/modules/auth/routes';
import { countryLockPublicApp } from '@server/modules/countrylock/public-routes';
import { publicDashboardApp } from '@server/modules/dashboard/public-routes';
import { desktopApp } from '@server/modules/desktop/routes';
import { notificationStreamApp } from '@server/modules/notification/stream-routes';
import { ocrComputerStreamApp, ocrPhoneStreamApp } from '@server/modules/ocrlink/stream-routes';
import { publicSerialApp } from '@server/modules/serial/public-routes';
import { publicQcResultApp } from '@server/modules/serial/qc-public-routes';
import { getRoutes } from '@server/routes';
import { API_ROUTES } from '@shared/api';
import { announcedApis, apiVersionsInUse, MIN_CLIENT, restBase } from '@shared/api-versions';
import { BUILD_ID_HEADER } from '@shared/build-id';
import { Hono } from 'hono/tiny';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

/**
 * Aplikasi Hono: `/api/*` (REST `/api/v1`), `/auth/*`, lalu berkas statis web dengan fallback SPA. `Env` (koneksi
 * dan rahasia) datang lewat `c.env`; `createServer` (server.ts) menyusunnya dari konfigurasi.
 */
export function createApp(routes: RouteTable): Hono<AppBindings> {
  const app = new Hono<AppBindings>();

  app.use('*', securityHeaders);
  app.use('/api/*', csrfGuard);
  // Id build web di setiap respons REST: klien yang bundelnya lain langsung tahu ada versi baru (shared/build-id.ts).
  app.use('/api/v1/*', async (c, next) => {
    await next();
    const id = readBuildId(c.env.staticDir);
    if (id === null) return;
    try {
      c.res.headers.set(BUILD_ID_HEADER, id);
    } catch {
      // Header respons tak dapat diubah (mis. respons hasil fetch): lewati, klien menerimanya di respons berikutnya.
    }
  });
  app.use('/auth/*', csrfGuard);

  // `version`/`build` ditambahkan (rilis semver) dan `apis` (versi API per kelompok, dibaca klien untuk memilih id berversi):
  // pemeriksa kesehatan hanya memakai status 2xx, jadi penambahan field aman.
  app.get('/api/ping', (c) =>
    c.json({ ok: true, ...buildInfo(c.env), apis: announcedApis(), minClient: { ...MIN_CLIENT } }),
  );
  // REST (`/api/v<n>`): satu tabel `shared/api.ts` untuk klien, server, dan OpenAPI; semua id terdaftar, satu sub-aplikasi
  // per versi yang dipakai id tabel (hari ini hanya v1; id berversi `<id>@<n>` dipasang di `/api/v<n>`).
  // Aliran SSE (notifikasi, dan dua aliran sambungan OCR): rute `/api/v1` di luar `API_ROUTES` (respons berumur
  // panjang, bukan JSON tunggal); dipasang SEBELUM `rest` v1 agar tak tertelan kernel.
  app.route('/api/v1/notifications/stream', notificationStreamApp);
  app.route('/api/v1/ocr-link/computer-stream', ocrComputerStreamApp);
  app.route('/api/v1/ocr-link/phone-stream', ocrPhoneStreamApp);
  for (const version of apiVersionsInUse(Object.keys(API_ROUTES))) {
    const rest = new Hono<AppBindings>();
    registerRest(rest, routes, version);
    app.route(restBase(version), rest);
  }
  app.get('/api/openapi.json', (c) => openApiResponse(c.env, c.req.raw, routes));
  // Halaman publik laporan rusak (tautan bertanda tangan, tanpa sesi): di luar `API_ROUTES` dan OpenAPI; dipasang SEBELUM
  // catch-all statis di bawah.
  app.route('/api/public', publicSerialApp);
  // Halaman publik hasil Form QC (token acak, tanpa sesi): aturan sama; sub-aplikasi sendiri agar pembatas dan token terpisah.
  app.route('/api/public', publicQcResultApp);
  // Halaman publik dashboard (tautan bertanda tangan, tanpa sesi): aturan sama dengan di atas, di luar `API_ROUTES`.
  app.route('/api/public', publicDashboardApp);
  // Data awal klien = `GET /api/v1/me` (id `auth.me`, tabel REST).
  app.route('/auth', authApp);
  // Manifest UI bertanda tangan untuk pembaruan UI aplikasi desktop (publik, tanpa sesi).
  // Bundel Country Lock untuk desktop (manifest + berkas menurut sha256; token bersama katalog, tanpa sesi): dipasang
  // SEBELUM `/api/desktop` agar jelas terpisah dari rute di sana.
  app.route('/api/desktop/countrylock', countryLockPublicApp);
  app.route('/api/desktop', desktopApp);
  // Kabel lama (`POST /sync`, amplop {v,method,token,payload}) dihapus (keputusan pemilik 2026-11-06); modul sinkron
  // REST `/api/v1/sync/*` pun dihapus (2026-11-08). Jawabannya 404 problem+json untuk semua metode di `/sync` dan turunannya.
  app.all('/sync', () => restNotFound());
  app.all('/sync/*', () => restNotFound());

  // Berkas statis web (`bun run build` -> `server/dist`) dengan fallback SPA; rute server yang tak dikenal = 404.
  app.get('*', (c) => {
    const path = new URL(c.req.url).pathname;
    // Jalur server dicek lebih dulu: `/api/*` yang tak dikenal (mis. `/api/v2/x`) tak perlu menyentuh `c.env`.
    const staticDir = isServerPath(path) ? undefined : c.env.staticDir;
    const response = staticDir === undefined ? null : serveStatic(staticDir, c.req.method, path);
    return response ?? c.notFound();
  });
  // Galat tak tertangani di rute (mis. konfigurasi kurang): jalur non-REST memakai amplop `{ ok:false, error }`, galat internal disamarkan.
  app.onError((error, c) => {
    if (isRestPath(c.req.path)) return problemResponse(toProblem(error, newRequestId()));
    const body = toErrorBody(error, newRequestId());
    return c.json({ ok: false, error: body }, httpStatusOf(body.code) as ContentfulStatusCode);
  });
  app.notFound((c) =>
    isRestPath(c.req.path)
      ? restNotFound()
      : c.json(errorEnvelope('NOT_FOUND', 'Rute tidak ditemukan'), 404),
  );
  return app;
}

export const app = createApp(getRoutes());
