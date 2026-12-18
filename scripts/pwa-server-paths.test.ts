import { test } from 'bun:test';
import { isServerPath } from '@server/http/static';
import { SERVER_PATH_DENYLIST } from '../web/src/app/pwa/server-paths';
import { expectNoViolations, type GuardHint } from './guard-hints';

// Kesepakatan: rute yang dianggap milik server oleh `static.ts` HARUS sama dengan yang ditolak service worker
// (navigateFallbackDenylist), supaya navigasi `/auth/callback` dsb. tidak pernah dijawab `index.html` dari cache.
// Berkas berekstensi sengaja hanya ada di sisi service worker (server menjawab 404 untuk berkas tak ada).
const denied = (pathAndQuery: string) =>
  SERVER_PATH_DENYLIST.some((pattern) => pattern.test(pathAndQuery));

const HINT: GuardHint = {
  summary: 'Daftar rute server (static.ts) dan denylist service worker tidak sepakat',
  fix: [
    'samakan keduanya: awalan rute server di server/src/http/static.ts (isServerPath/SERVER_PREFIXES) dan SERVER_PATH_DENYLIST di web/src/app/pwa/server-paths.ts harus berubah BERSAMA',
    'rute klien bertoken yang bertitik (mis. /laporan/<token>, /dashboard-publik/<token>, /hasil-qc/<token>) dikecualikan di kedua tempat agar dijawab cangkang SPA, bukan 404 berkas',
    'jangan menambah cache service worker untuk /api, /auth, /sync, atau isi berkas',
  ],
  id: 'pwa-server-paths',
};

/** Satu baris pelanggaran bila hasil `isServerPath` (server) dan denylist service worker tidak sama dengan yang diharapkan. */
function mismatch(route: string, expected: boolean, expectedServer?: boolean): string[] {
  const out: string[] = [];
  const sw = denied(route);
  if (sw !== expected) {
    out.push(
      `${route}: denylist service worker = ${sw}, seharusnya ${expected} (web/src/app/pwa/server-paths.ts)`,
    );
  }
  if (expectedServer !== undefined) {
    const server = isServerPath(route);
    if (server !== expectedServer) {
      out.push(
        `${route}: isServerPath (server) = ${server}, seharusnya ${expectedServer} (server/src/http/static.ts)`,
      );
    }
  }
  return out;
}

test('isServerPath (server) dan denylist service worker sepakat untuk awalan rute server', () => {
  const problems: string[] = [];
  for (const pathname of [
    '/api',
    '/api/x',
    '/api/ping',
    '/api/v1/me',
    '/auth',
    '/auth/login',
    '/auth/callback',
    '/sync',
    '/sync/x',
    '/apiary',
    '/authors',
    '/syncing',
    '/handover',
    '/',
  ]) {
    problems.push(...mismatch(pathname, isServerPath(pathname)));
  }
  expectNoViolations(problems, HINT);
});

test('denylist tetap menolak rute server saat ada query string', () => {
  const problems: string[] = [];
  for (const [pathname, query] of [
    ['/auth/callback', '?code=1&state=2'],
    ['/api/ping', '?x=1'],
    ['/sync', '?x=1'],
  ] as const) {
    problems.push(...mismatch(`${pathname}${query}`, true), ...mismatch(pathname, true, true));
  }
  expectNoViolations(problems, HINT);
});

test('/laporan/<token> bertitik adalah rute klien: server dan service worker sepakat (cangkang SPA)', () => {
  const problems: string[] = [];
  for (const route of ['/laporan/v1.c1.1799999999.sig_abc-123', '/laporan/v1.a.b.c?x=1']) {
    problems.push(...mismatch(route, false));
  }
  for (const route of ['/laporanx/a.b', '/foo/bar.png', '/assets/x.js']) {
    problems.push(...mismatch(route, true));
  }
  expectNoViolations(problems, HINT);
});

test('/dashboard-publik/<token> bertitik adalah rute klien: server dan service worker sepakat (cangkang SPA)', () => {
  const problems: string[] = [];
  for (const route of [
    '/dashboard-publik/v1.01hzx3k9m2n4p5q6r7s8t9v0wa.1799999999.sig_abc-123',
    '/dashboard-publik/v1.a.b.c?x=1',
  ]) {
    problems.push(...mismatch(route, false));
  }
  for (const route of [
    '/dashboard-publikx/a.b',
    '/dashboard-publik.js',
    '/foo/dashboard-publik/a.b',
  ]) {
    problems.push(...mismatch(route, true));
  }
  expectNoViolations(problems, HINT);
});

test('/hasil-qc/<token> adalah rute klien bertoken: server dan service worker sepakat (cangkang SPA)', () => {
  const problems: string[] = [];
  for (const route of [
    '/hasil-qc/AbCdEfGhIjKlMnOpQrStUv',
    '/hasil-qc/Ab_dEfGh-jKlMnOpQrSt.v',
    '/hasil-qc/a.b?x=1',
  ]) {
    problems.push(...mismatch(route, false));
  }
  for (const route of ['/hasil-qcx/a.b', '/hasil-qc.js', '/foo/hasil-qc/a.b']) {
    problems.push(...mismatch(route, true));
  }
  expectNoViolations(problems, HINT);
});

test('titik di dalam query (mis. q=a/b.c) bukan berkas: rute klien tetap dijawab cangkang', () => {
  const problems: string[] = [];
  for (const route of ['/handover?q=a/b.c', '/item?search=x/y.z']) {
    problems.push(...mismatch(route, false));
  }
  for (const route of [
    '/sw.js',
    '/manifest.webmanifest',
    '/icons/icon-192.png',
    '/icons/a.png?v=1',
  ]) {
    problems.push(...mismatch(route, true));
  }
  expectNoViolations(problems, HINT);
});
