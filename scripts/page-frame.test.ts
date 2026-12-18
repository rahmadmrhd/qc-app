import { expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { expectNoViolations } from './guard-hints';
import { stripComments } from './strip-comments';

// Aturan redesain (spek 2026-11-20 §6.4): setiap halaman memakai kerangka kit (`ListPage`, `ViewPage`, `FormPage`,
// atau `KanbanBoard`), bukan kerangka sendiri. Tes ini memeriksa tiap berkas rute di `web/src/routes`: kerangka harus
// terpakai di berkas rute itu atau di komponen yang DIRENDERNYA (nama impor yang muncul sebagai tag JSX di rute, sampai
// dua tingkat impor), atau rute itu tercantum di `ROUTE_EXCEPTIONS` beserta alasannya. Sekadar mengimpor modul yang
// memuat kerangka (mis. helper, tipe, atau hook) tidak dihitung. Entri pengecualian yang basi (berkasnya hilang atau kini memakai kerangka)
// menggagalkan tes, jadi daftar ini tak bisa membusuk. Halaman lama yang belum bermigrasi TIDAK boleh disembunyikan
// di sini: migrasikan.

const ROOT = join(import.meta.dir, '..');
const SRC = join(ROOT, 'web/src');
const ROUTES = join(SRC, 'routes');
const FRAME_TAG = /<(ListPage|ViewPage|FormPage|KanbanBoard)\b/;
/** Berkas tata letak/akar router: bukan halaman. */
const LAYOUT_FILES = new Set(['__root.tsx', '_app.tsx']);

/** Rute (relatif terhadap `web/src/routes`, pemisah `/`) yang sah tanpa kerangka kit, beserta alasannya. */
const ROUTE_EXCEPTIONS: Record<string, string> = {
  '_app/index.tsx':
    'Beranda: sapaan, info panduan, dan peluncur ponsel (`Launcher`) di dalam `PageContent`; bukan halaman data CRUD.',
  '_app/dashboard/index.tsx':
    'Dashboard pemantauan: halaman agregat (kartu widget per grup), bukan daftar/form; memakai `HeadroomFrame` dan `HeadroomBar` seperti Beranda untuk bar filter global.',
  '_app/forbidden.tsx':
    'Pesan status 403 (`StatusMessage`) di dalam `PageContent`; tanpa data atau aksi.',
  '_app/desktop.tsx':
    'Aplikasi Desktop (hanya peramban): halaman informasi daftar unduhan dari fase versi API; judul sendiri di dalam `PageContent` (konten terpusat berbatas lebar), bukan halaman data CRUD.',
  '_app/sticker/stock.tsx':
    'Hanya pengalihan ke /sticker (Stok Stiker digabung ke halaman Stiker); tidak merender halaman.',
  'country-lock.tsx':
    'Country Lock (aplikasi desktop): di dalam `AppShell` bila pengguna masuk (breadcrumb + `PageContent`); jalur belum masuk memakai pembungkus ringan sendiri. Isinya panel perangkat/inject (jembatan desktop), bukan CRUD.',
  'dashboard-publik.$token.tsx':
    'Halaman publik dashboard (tautan bertanda tangan): di luar layout `_app` dan cangkang, tanpa sesi dan tanpa navigasi; memakai `PublicDashboardPage` sendiri.',
  'hasil-qc.$token.tsx':
    'Halaman publik hasil Form QC Serial Number (tautan bertoken): di luar layout `_app` dan cangkang, tanpa sesi.',
  'laporan.$token.tsx':
    'Halaman publik laporan rusak Serial Number: di luar layout `_app` dan cangkang, tanpa sesi.',
  'login.tsx': 'Halaman masuk: di luar layout `_app` dan cangkang, tanpa sesi.',
};

/**
 * DOKUMENTASI, bukan penjaga: bagian halaman (bukan berkas rute) yang sah memakai tata letak sendiri di dalam kerangka
 * kit. Yang ditegakkan hanya berkasnya masih ada dan alasannya terisi; daftar rute di atas yang menjadi penjaga.
 */
const COMPONENT_EXCEPTIONS: Record<string, string> = {
  'modules/serial/components/staging-table.tsx':
    'Tabel draft Catat Serial (bisa disunting inline, dari draf lokal): bukan `DataTable` daftar server.',
  'modules/serial/components/staging-cards.tsx':
    'Kartu draft Catat Serial di ponsel (< 768 px): padanan tabel draft di atas.',
  'modules/serial/components/timeline.tsx':
    'Riwayat/linimasa Serial dalam tab View: kartu kejadian, bukan daftar CRUD.',
  'modules/serial/components/timeline-section.tsx':
    'Bagian linimasa dalam View Serial (dropdown jenis riwayat): bagian halaman, bukan halaman.',
  'modules/qrcode/components/logo-library-field.tsx':
    'Pustaka logo di halaman Default QR: field pilih/unggah gambar (`FilePicker`, `FileDropZone`), bukan daftar CRUD.',
};

function walk(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, found);
    else found.push(path);
  }
  return found;
}

const posix = (path: string, base: string) => relative(base, path).split(sep).join('/');

function routeFiles(): string[] {
  return walk(ROUTES).filter((file) => {
    const name = file.split(sep).pop() ?? '';
    return (
      file.endsWith('.tsx') &&
      !/\.test\.tsx$/.test(file) &&
      !name.startsWith('-') &&
      !LAYOUT_FILES.has(name)
    );
  });
}

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = join(SRC, spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else return null;
  for (const candidate of [`${base}.tsx`, join(base, 'index.tsx')]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** Impor satu modul: spesifier dan nama lokal yang dibawanya (`{ A, B as C }`, bawaan, atau `* as ns`). */
interface ImportRef {
  spec: string;
  names: string[];
}

/** Semua impor `import ... from '...'` di sumber (tanpa komentar), beserta nama lokalnya. */
function importsOf(source: string): ImportRef[] {
  const found: ImportRef[] = [];
  for (const match of source.matchAll(/import\s+(?:type\s+)?([^;'"]*?)\s*from\s*'([^']+)'/g)) {
    const clause = match[1] ?? '';
    const names: string[] = [];
    const named = /\{([^}]*)\}/.exec(clause);
    for (const part of named?.[1]?.split(',') ?? []) {
      const trimmed = part.trim().replace(/^type\s+/, '');
      if (trimmed === '') continue;
      const alias = / as ([A-Za-z0-9_$]+)$/.exec(trimmed);
      names.push(alias?.[1] ?? trimmed);
    }
    const rest = clause
      .replace(/\{[^}]*\}/, '')
      .trim()
      .replace(/,\s*$/, '');
    const namespace = /\* as ([A-Za-z0-9_$]+)/.exec(rest);
    if (namespace?.[1]) names.push(namespace[1]);
    else if (/^[A-Za-z0-9_$]+$/.test(rest)) names.push(rest);
    found.push({ spec: match[2] ?? '', names });
  }
  return found;
}

/** Escape penuh karakter spesial regex (sama dengan `escapeRegExp` di `server/src/modules/backup/verify.ts`). */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Benar bila `name` dirender sebagai tag JSX di `source` (`<Nama`, juga `<ns.Nama`). */
function rendersJsx(source: string, name: string): boolean {
  return new RegExp(`<${escapeRegExp(name)}\\b`).test(source);
}

/**
 * Kerangka yang dirender: tag kerangka di sumber sendiri, atau di modul yang diimpor SEKALIGUS dirender sebagai JSX
 * (rekursif sampai `depth` tingkat). `read` dan `resolve` disuntik agar dapat diuji tanpa berkas.
 */
function findFrame(
  source: string,
  file: string,
  deps: {
    read: (path: string) => string;
    resolve: (from: string, spec: string) => string | null;
  },
  depth = 2,
): string | null {
  const own = FRAME_TAG.exec(source);
  if (own) return own[1] ?? null;
  if (depth <= 0) return null;
  for (const ref of importsOf(source)) {
    if (!ref.names.some((name) => rendersJsx(source, name))) continue;
    const target = deps.resolve(file, ref.spec);
    if (!target || target.includes(`${sep}components${sep}ui${sep}`)) continue;
    const found = findFrame(stripComments(deps.read(target)), target, deps, depth - 1);
    if (found) return `${found} (${posix(target, SRC)})`;
  }
  return null;
}

const FILE_DEPS = {
  read: (path: string) => readFileSync(path, 'utf8'),
  resolve: resolveImport,
};

/** Kerangka yang dirender di berkas rute atau komponen yang dirender lewat impornya; `null` bila tidak ada. */
function frameOf(file: string): string | null {
  const source = stripComments(readFileSync(file, 'utf8'));
  const found = findFrame(source, file, FILE_DEPS);
  return found === null ? null : found.includes('(') ? found : `${found} (berkas rute)`;
}

test('setiap rute halaman memakai kerangka kit atau tercantum sebagai pengecualian beralasan', () => {
  const violations: string[] = [];
  for (const file of routeFiles()) {
    const key = posix(file, ROUTES);
    if (key in ROUTE_EXCEPTIONS) continue;
    if (frameOf(file) === null)
      violations.push(`web/src/routes/${key}: tidak merender kerangka kit`);
  }
  expectNoViolations(violations, {
    summary: 'Rute halaman tanpa kerangka kit',
    fix: [
      'render kerangka dari web/src/components/page/: ListPage (daftar, list-page.tsx), ViewPage (detail, view-page.tsx), FormPage (form, form-page.tsx), atau KanbanBoard (papan); langsung di berkas rute atau di komponen yang DIRENDER rute itu (cukup mengimpor tidak dihitung, kedalaman maksimal dua impor)',
      'form dalam dialog memakai FormDialogShell (web/src/components/form-dialog-shell.tsx) di dalam halaman yang berkerangka',
      'hanya bila halaman itu memang bukan halaman data CRUD (informasi, publik, pengalihan), tambahkan ke ROUTE_EXCEPTIONS di scripts/page-frame.test.ts beserta alasannya (keputusan pemilik)',
    ],
    id: 'page-frame',
  });
});

test('pengecualian rute tidak basi: berkasnya ada dan memang tanpa kerangka kit', () => {
  const stale: string[] = [];
  for (const [key, reason] of Object.entries(ROUTE_EXCEPTIONS)) {
    const file = join(ROUTES, key);
    if (!existsSync(file)) stale.push(`${key}: berkas tidak ada`);
    else if (frameOf(file) !== null) stale.push(`${key}: kini memakai ${frameOf(file)}`);
    if (reason.trim() === '') stale.push(`${key}: alasan kosong`);
  }
  expectNoViolations(stale, {
    summary: 'Pengecualian rute di ROUTE_EXCEPTIONS basi',
    fix: 'hapus entri itu dari ROUTE_EXCEPTIONS di scripts/page-frame.test.ts (berkasnya sudah hilang atau kini memakai kerangka kit); entri harus beralasan (alasan tidak boleh kosong)',
    id: 'page-frame',
  });
});

test('pengecualian komponen tidak basi: berkasnya ada dan beralasan', () => {
  const stale: string[] = [];
  for (const [key, reason] of Object.entries(COMPONENT_EXCEPTIONS)) {
    if (!existsSync(join(SRC, key))) stale.push(`${key}: berkas tidak ada`);
    if (reason.trim() === '') stale.push(`${key}: alasan kosong`);
  }
  expectNoViolations(stale, {
    summary: 'Pengecualian komponen di COMPONENT_EXCEPTIONS basi',
    fix: 'hapus atau perbarui jalurnya di COMPONENT_EXCEPTIONS (scripts/page-frame.test.ts) dan isi alasannya',
    id: 'page-frame',
  });
});

test('FormHeader (form lama) sudah dihapus dan tak ada pemakainya', () => {
  const problems: string[] = [];
  if (existsSync(join(SRC, 'components/form-header.tsx'))) {
    problems.push('web/src/components/form-header.tsx: masih ada');
  }
  for (const file of walk(SRC)) {
    if (!/\.tsx?$/.test(file)) continue;
    const source = readFileSync(file, 'utf8');
    const at = source.search(/\b(?:FormHeader|form-header)\b/);
    if (at !== -1) {
      const line = source.slice(0, at).split('\n').length;
      problems.push(`web/src/${posix(file, SRC)}:${line}: memakai FormHeader`);
    }
  }
  expectNoViolations(problems, {
    summary: 'FormHeader (form lama) dipakai lagi',
    fix: 'ganti dengan FormPage (halaman form, web/src/components/page/form-page.tsx) atau FormDialogShell (form dialog, web/src/components/form-dialog-shell.tsx); form-header.tsx sudah dihapus dan tidak boleh dibuat ulang',
    id: 'page-frame',
  });
});

test('pendeteksi kerangka: hanya yang dirender dihitung, bukan sekadar diimpor', () => {
  const files: Record<string, string> = {
    '/x/framed.tsx': 'export const Framed = () => <FormPage formId="f" title="T">x</FormPage>;',
    '/x/middle.tsx': "import { Framed } from './framed';\nexport const Middle = () => <Framed />;",
    '/x/helper.tsx': 'export const helper = 1;\nexport const Other = () => <ListPage title="t" />;',
  };
  const deps = {
    read: (path: string) => files[path] ?? '',
    resolve: (_from: string, spec: string) => `/x/${spec.replace('./', '')}.tsx`,
  };
  // Kerangka di sumber sendiri.
  expect(findFrame('const a = <ViewPage title="t" />;', '/x/route.tsx', deps)).toBe('ViewPage');
  // Dirender lewat impor satu dan dua tingkat.
  expect(
    findFrame("import { Framed } from './framed';\nconst a = <Framed />;", '/x/route.tsx', deps),
  ).toContain('FormPage');
  expect(
    findFrame("import { Middle } from './middle';\nconst a = <Middle />;", '/x/route.tsx', deps),
  ).toContain('FormPage');
  // Impor modul berkerangka yang tidak dirender (helper, tipe, nilai) tidak dihitung: rute dengan tata letak sendiri
  // yang hanya memakai helper dari berkas berkerangka harus terdeteksi.
  expect(
    findFrame(
      'import { helper } from \'./helper\';\nconst a = <div className="p-4">{helper}</div>;',
      '/x/route.tsx',
      deps,
    ),
  ).toBeNull();
  // Impor beralias dan namespace dikenali sebagai nama yang dirender.
  expect(
    findFrame(
      "import { Framed as Page } from './framed';\nconst a = <Page />;",
      '/x/route.tsx',
      deps,
    ),
  ).toContain('FormPage');
  expect(
    findFrame("import * as ui from './framed';\nconst a = <ui.Framed />;", '/x/route.tsx', deps),
  ).toContain('FormPage');
  // Batas kedalaman: rantai terlalu panjang dihentikan, bukan berputar.
  expect(
    findFrame("import { Middle } from './middle';\nconst a = <Middle />;", '/x/route.tsx', deps, 1),
  ).toBeNull();
});

test('rute Catat dan Lapor Rusak Serial Number memakai FormPage (tanpa pengecualian)', () => {
  const problems: string[] = [];
  for (const key of ['_app/serial/new.tsx', '_app/serial/report.tsx']) {
    if (key in ROUTE_EXCEPTIONS) problems.push(`${key}: tercantum di ROUTE_EXCEPTIONS`);
    if (!frameOf(join(ROUTES, key))?.includes('FormPage')) {
      problems.push(`web/src/routes/${key}: tidak merender FormPage`);
    }
  }
  expectNoViolations(problems, {
    summary: 'Halaman Catat/Lapor Rusak Serial Number harus memakai FormPage',
    fix: 'render FormPage (web/src/components/page/form-page.tsx) di rute itu atau di komponen yang dirender, dan jangan memasukkannya ke ROUTE_EXCEPTIONS (keputusan pemilik 2026-11-21)',
    id: 'page-frame',
  });
});
