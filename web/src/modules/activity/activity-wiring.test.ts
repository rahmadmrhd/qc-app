import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ACTIVITY_KINDS } from '@shared/audit';
import { expect, test } from 'vitest';
import { expectNoViolations, findLines, type GuardHint } from '../../../../scripts/guard-hints';

/**
 * Penjaga pemasangan log aktivitas. Dua lapis:
 *  1. `VIEWS` memasangkan tiap View beraudit dengan `kind`-nya. Pasangan ini sengaja ditulis tangan: pindaian sumber
 *     tidak dapat mengetahui bahwa dua View tertukar `kind`.
 *  2. Pindaian seluruh `web/src/modules`: berkas yang merender `<ViewMeta` (panel samping halaman View) wajib tercantum
 *     di `VIEWS` atau `WITHOUT_ACTIVITY_LOG`, jadi View baru tidak bisa lolos tanpa keputusan.
 * Penjelasan: docs/dev/guards.md#activity-wiring.
 */

/** View pemakai `ViewMeta` dan `kind` log aktivitasnya: satu baris per jenis di `ACTIVITY_KINDS`. */
const VIEWS: readonly [file: string, kind: string][] = [
  ['access/components/business-unit-detail-view.tsx', 'businessUnit'],
  ['access/components/location-view.tsx', 'location'],
  ['access/components/role-view.tsx', 'role'],
  ['access/components/user-view.tsx', 'user'],
  ['brand/components/brand-detail-view.tsx', 'brand'],
  ['customer/components/customer-view.tsx', 'customer'],
  ['dashboard/components/report-view.tsx', 'dashboardReport'],
  ['dashboard/components/share-detail-view.tsx', 'dashboardShare'],
  ['handover/components/handover-detail-view.tsx', 'handover'],
  ['item/components/item-detail-view.tsx', 'item'],
  ['postel/components/postel-view.tsx', 'postel'],
  ['qcform/components/qc-form-view.tsx', 'qcForm'],
  ['qrcode/components/qr-design-view.tsx', 'qrDesign'],
  ['qrcode/components/qr-preset-view.tsx', 'qrPreset'],
  ['sticker/components/sticker-type-view.tsx', 'stickerType'],
  ['sticker/components/sticker-view.tsx', 'sticker'],
  ['serialwh/components/order-detail-page.tsx', 'warehouseOrder'],
  ['serialwh/components/dispatch-detail-page.tsx', 'warehouseReady'],
  ['arrival/components/arrival-detail-view.tsx', 'arrival'],
];

/**
 * View pemakai `ViewMeta` yang SENGAJA tanpa `ActivityLog` karena riwayatnya berasal dari sumber lain.
 * Tambahkan entri hanya bila Viewnya memang punya riwayat sendiri (beserta alasannya); View model berstatus audit
 * tidak boleh masuk daftar ini.
 */
const WITHOUT_ACTIVITY_LOG: Readonly<Record<string, string>> = {
  'serial/components/serial-detail-page.tsx':
    'Serial memakai `SerialActivityLog` dari `serials.history`, bukan `activity.list`',
  'serial/components/case-detail-page.tsx':
    'Laporan Serial memakai linimasa `serials.history` ber-caseId',
  'countrylock-admin/components/bundle-view.tsx':
    'Country Lock belum punya ActivityKind; bundel diterbitkan sebagai nomor baru, bukan diubah',
  'countrylock-admin/components/file-editor-page.tsx':
    'Berkas Country Lock memakai panel riwayat revisi sendiri (`HistoryPanel`)',
};

const MODULES_DIR = path.resolve(__dirname, '..');
const SELF = 'web/src/modules/activity/activity-wiring.test.ts';
const ACTIVITY_LOG_IMPORT = "from '@/modules/activity/components/activity-log'";

const HINT: GuardHint = {
  summary: 'Pemasangan log aktivitas (ActivityLog) di halaman View tidak sesuai',
  fix: [
    'pasang di panel samping (aside) tepat di bawah <ViewMeta>: <ActivityLog kind="<jenis>" id={record.id} createdAt={record.createdAt} />, dengan impor ActivityLog dari @/modules/activity/components/activity-log',
    `catat View baru di VIEWS (${SELF}) beserta kind-nya; jenis baru harus ada di ACTIVITY_KINDS, PREFIX_KINDS/ACTION_KINDS (shared/audit.ts) dan punya gerbang baca di server (server/src/modules/activity)`,
    `bila View memang punya riwayat sendiri (bukan audit), catat di WITHOUT_ACTIVITY_LOG (${SELF}) beserta alasannya`,
  ],
  id: 'activity-wiring',
};

/** Semua komponen di `web/src/modules` (tanpa tes): jalur relatif bergaris miring maju -> isi. */
const SOURCES: ReadonlyMap<string, string> = new Map(
  (readdirSync(MODULES_DIR, { recursive: true }) as string[])
    .map((entry) => entry.split(path.sep).join('/'))
    .filter((entry) => entry.endsWith('.tsx') && !entry.endsWith('.test.tsx'))
    .sort()
    .map((file) => [file, readFileSync(path.join(MODULES_DIR, file), 'utf8')]),
);

/** `berkas:baris` kemunculan pertama `pattern` (baris 1 bila tidak ada). */
function at(file: string, pattern: RegExp): string {
  return `web/src/modules/${file}:${findLines(SOURCES.get(file) ?? '', pattern)[0]?.line ?? 1}`;
}

test('tiap View di VIEWS memasang ActivityLog dengan kind dan id yang tepat', () => {
  const violations: string[] = [];
  for (const [file, kind] of VIEWS) {
    const source = SOURCES.get(file);
    if (source === undefined) {
      violations.push(`${SELF}: '${file}' ada di VIEWS tetapi berkasnya tidak ada`);
      continue;
    }
    if (!source.includes(`<ActivityLog kind="${kind}" id={`)) {
      violations.push(
        `${at(file, /<ActivityLog\b|<ViewMeta\b/)}  tidak merender <ActivityLog kind="${kind}" id={...}>`,
      );
    }
    if (!source.includes(ACTIVITY_LOG_IMPORT)) {
      violations.push(`${at(file, /<ActivityLog\b/)}  tidak mengimpor ActivityLog`);
    }
  }
  expectNoViolations(violations, HINT);
});

test('semua jenis ActivityKind dilayani tepat satu baris VIEWS', () => {
  const listed = VIEWS.map(([, kind]) => kind);
  const known: readonly string[] = ACTIVITY_KINDS;
  expectNoViolations(
    [
      ...known
        .filter((kind) => !listed.includes(kind))
        .map((kind) => `shared/audit.ts: jenis '${kind}' belum punya baris di VIEWS (${SELF})`),
      ...listed
        .filter((kind) => !known.includes(kind))
        .map((kind) => `${SELF}: kind '${kind}' tidak ada di ACTIVITY_KINDS (shared/audit.ts)`),
      ...listed
        .filter((kind, index) => listed.indexOf(kind) !== index)
        .map((kind) => `${SELF}: kind '${kind}' tercantum lebih dari sekali di VIEWS`),
    ],
    HINT,
  );
});

test('tiap berkas yang merender ViewMeta tercantum di VIEWS atau WITHOUT_ACTIVITY_LOG', () => {
  const listed = new Set(VIEWS.map(([file]) => file));
  const violations = [...SOURCES]
    .filter(([, source]) => /<ViewMeta\b/.test(source))
    .map(([file]) => file)
    .filter((file) => !listed.has(file) && !(file in WITHOUT_ACTIVITY_LOG))
    .map((file) => `${at(file, /<ViewMeta\b/)}  View baru dengan <ViewMeta> belum dicatat`);
  expectNoViolations(violations, HINT);
});

test('setiap ActivityLog yang dirender memakai kind literal yang dikenal dan menyertakan id', () => {
  const known: readonly string[] = ACTIVITY_KINDS;
  const violations: string[] = [];
  for (const [file, source] of SOURCES) {
    for (const { line } of findLines(source, /<ActivityLog\b/)) {
      const tag = source.split('\n').slice(line - 1, line + 7);
      const text = tag.join('\n').split('/>')[0] ?? '';
      const kind = /\bkind="(\w+)"/.exec(text)?.[1];
      const where = `web/src/modules/${file}:${line}`;
      if (kind === undefined) violations.push(`${where}  <ActivityLog> tanpa kind="..." literal`);
      else if (!known.includes(kind)) violations.push(`${where}  kind "${kind}" tidak dikenal`);
      if (!/\bid=\{/.test(text)) violations.push(`${where}  <ActivityLog> tanpa id={...}`);
    }
  }
  expectNoViolations(violations, HINT);
});

test('entri WITHOUT_ACTIVITY_LOG tidak basi (berkas ada, memakai ViewMeta, tanpa ActivityLog)', () => {
  const stale: string[] = [];
  for (const file of Object.keys(WITHOUT_ACTIVITY_LOG)) {
    const source = SOURCES.get(file);
    if (source === undefined) stale.push(`${SELF}: '${file}' tidak ditemukan di web/src/modules`);
    else if (!/<ViewMeta\b/.test(source))
      stale.push(`${SELF}: '${file}' tidak lagi merender <ViewMeta>`);
    else if (/<ActivityLog\b/.test(source))
      stale.push(`${SELF}: '${file}' kini merender <ActivityLog>`);
  }
  expectNoViolations(stale, {
    summary: 'Entri WITHOUT_ACTIVITY_LOG sudah tidak berlaku',
    fix: `hapus entri itu dari WITHOUT_ACTIVITY_LOG di ${SELF} (bila View-nya kini beraudit, catat di VIEWS)`,
    id: 'activity-wiring',
  });
});

test('log aktivitas tidak masuk whitelist query-persist', () => {
  const source = readFileSync(path.join(MODULES_DIR, '../app/query-persist.ts'), 'utf8');
  expect(
    findLines(source, /'activity\b/).map(({ line }) => `web/src/app/query-persist.ts:${line}`),
    'Cara memperbaiki: keluarkan kunci activity dari whitelist query-persist (log memuat data audit).\nRincian: docs/dev/guards.md#activity-wiring',
  ).toEqual([]);
});
