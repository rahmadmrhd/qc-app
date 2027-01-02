import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { flattenNavItems, NAV_GROUPS } from '@/app/navigation';
import type { PageWidth } from '@/app/route-meta';
import { routeTree } from '@/routeTree.gen';
import { expectNoViolations } from '../../../scripts/guard-hints';

// Penjaga meta rute. Tiap rute daun di bawah `/_app` WAJIB dicantumkan di `ROUTE_KINDS` dengan jenis halamannya, supaya
// rute baru harus memutuskan: lebar konten (`pageWidth`), `crumb`, dan butir menu. Pesan gagal menyebut berkas dan baris
// yang perlu diubah; penjelasan lengkap ada di docs/dev/guards.md#route-meta.

interface RouteNode {
  options: {
    id: string;
    staticData?: { crumb?: unknown; pageWidth?: PageWidth; locationAware?: boolean };
  };
  children?: unknown;
}

/** Rute daun di bawah layout `/_app` (layout itu sendiri tidak dihitung). `children` berupa array atau objek. */
function appLeaves(): RouteNode[] {
  const leaves: RouteNode[] = [];
  const visit = (node: RouteNode, underApp: boolean) => {
    const kids = node.children;
    const list: RouteNode[] = Array.isArray(kids)
      ? (kids as RouteNode[])
      : kids && typeof kids === 'object'
        ? (Object.values(kids) as RouteNode[])
        : [];
    if (list.length === 0) {
      if (underApp) leaves.push(node);
      return;
    }
    for (const child of list) visit(child, underApp || node.options.id === '/_app');
  };
  visit(routeTree as unknown as RouteNode, false);
  return leaves;
}

/** Path tanpa garis miring akhir (rute index punya id berakhiran `/`). */
const norm = (route: string) =>
  route.length > 1 && route.endsWith('/') ? route.slice(0, -1) : route;

/** Path rute (tanpa awalan layout `/_app`), tanpa garis miring akhir. */
const pathOf = (leaf: RouteNode) => norm(leaf.options.id.replace(/^\/_app/, ''));

/** Rute yang wajib punya `crumb`: form baru/ubah dan rute detail `$param`. */
const needsCrumb = (route: string) => {
  const last = route.split('/').filter(Boolean).at(-1) ?? '';
  return last === 'new' || last === 'edit' || last.startsWith('$');
};

/**
 * Jenis halaman (`pageWidth` hanya batas lebar konten View dan form yang dipusatkan oleh `PageContent`):
 * - `index`: halaman daftar (`ListPage`, juga `KanbanBoard` di /handover dan kisi widget di /dashboard); selalu selebar
 *   `<main>` dan TIDAK menyatakan `pageWidth`.
 * - `view`: halaman View (`ViewPage`); konten terpusat selebar bawaan, panel samping di tepi kanan; tanpa `pageWidth`.
 * - `form-narrow`: form sempit (`FormPage`), `pageWidth: 'narrow'`.
 * - `form-default`: form lebar bawaan (form QR dan preset QR); tanpa `pageWidth`.
 * - `form-full`: form dengan tabel draft, selebar `<main>`, `pageWidth: 'full'`.
 * - `other`: Beranda, informasi, pesan status, alihan; konten terpusat selebar bawaan, tanpa `pageWidth`.
 */
type PageKind = 'index' | 'view' | 'form-narrow' | 'form-default' | 'form-full' | 'other';

// Satu baris per rute daun (urutan bebas; kunci ganda ditolak TypeScript dan Biome). Generator `bun run qc make:module`
// dan `make:page` menyisipkan baris baru tepat di bawah baris pembuka tabel ini, jadi JANGAN mengubah baris
// `const ROUTE_KINDS: Record<string, PageKind> = {`.
const ROUTE_KINDS: Record<string, PageKind> = {
  '/access/audit': 'index',
  '/access/business-units': 'index',
  '/access/business-units/$businessUnitId': 'view',
  '/access/locations': 'index',
  '/access/locations/$locationId': 'view',
  '/access/push': 'index',
  '/access/roles': 'index',
  '/access/roles/$roleId': 'view',
  '/access/users': 'index',
  '/access/users/$userId': 'view',
  '/countrylock/bundles': 'index',
  '/countrylock/bundles/$number': 'view',
  '/countrylock/files': 'index',
  '/countrylock/files/$fileId': 'view',
  '/countrylock/firmware': 'index',
  '/countrylock/import': 'form-narrow',
  '/countrylock/profiles': 'index',
  '/countrylock/profiles/$brandId': 'view',
  '/countrylock/profiles/$brandId/edit': 'form-narrow',
  '/countrylock/profiles/new': 'form-narrow',
  '/countrylock/settings': 'form-narrow',
  '/customer': 'index',
  '/customer/$customerId': 'view',
  '/dashboard': 'index',
  '/dashboard/laporan': 'index',
  '/dashboard/laporan/$reportId': 'view',
  '/dashboard/laporan/$reportId/edit': 'form-narrow',
  '/dashboard/laporan/new': 'form-narrow',
  '/dashboard/tautan': 'index',
  '/dashboard/tautan/$shareId': 'view',
  '/handover': 'index',
  '/handover/$handoverId': 'view',
  '/handover/$handoverId/edit': 'form-narrow',
  '/handover/new': 'form-narrow',
  '/item': 'index',
  '/item/$itemId': 'view',
  '/item/$itemId/edit': 'form-narrow',
  '/item/brands': 'index',
  '/item/brands/$brandId': 'view',
  '/item/new': 'form-narrow',
  '/ocr-scan': 'index',
  '/postel': 'index',
  '/postel/$postelId': 'view',
  '/postel/$postelId/edit': 'form-narrow',
  '/postel/new': 'form-narrow',
  '/qcform': 'index',
  '/qcform/$formId': 'view',
  '/qcform/$formId/edit': 'form-default',
  '/qcform/new': 'form-default',
  '/qrcode': 'index',
  '/qrcode/$designId': 'view',
  '/qrcode/$designId/edit': 'form-default',
  '/qrcode/default': 'index',
  '/qrcode/default/$presetId': 'view',
  '/qrcode/default/$presetId/edit': 'form-default',
  '/qrcode/default/new': 'form-default',
  '/qrcode/new': 'form-default',
  '/serial': 'index',
  '/serial/$serialId': 'view',
  '/serial/barang-masuk': 'index',
  '/serial/barang-masuk/$entryId': 'view',
  '/serial/barang-masuk/import': 'form-default',
  '/serial/gudang': 'form-full',
  '/serial/gudang/riwayat': 'index',
  '/serial/gudang/riwayat/$dispatchId': 'view',
  '/serial/gudang/riwayat/so/$orderId': 'view',
  '/serial/import': 'form-default',
  '/serial/new': 'form-full',
  '/serial/report': 'form-default',
  '/serial/reports': 'index',
  '/serial/reports/$caseId': 'view',
  '/serial/settings': 'form-narrow',
  '/sticker': 'index',
  '/sticker/$stickerId': 'view',
  '/sticker/entry': 'form-narrow',
  '/sticker/library': 'index',
  '/sticker/opname': 'form-narrow',
  '/sticker/settings': 'form-narrow',
  '/sticker/types': 'index',
  '/sticker/types/$typeId': 'view',
  '/desktop': 'other',
  '/forbidden': 'other',
  '/sticker/stock': 'other',
  '/': 'other',
};

const kindOf = (route: string): PageKind | undefined => ROUTE_KINDS[route];
const routesOfKind = (kind: PageKind) =>
  Object.entries(ROUTE_KINDS)
    .filter(([, value]) => value === kind)
    .map(([key]) => key);

const REPO_ROOT = path.resolve(__dirname, '../../..');
const SELF = 'web/src/app/route-meta-coverage.test.ts';

/** Nomor baris (mulai 1) kemunculan pertama `needle` (teks atau RegExp); 1 bila tidak ditemukan. */
function lineOf(source: string, needle: string | RegExp): number {
  const index = typeof needle === 'string' ? source.indexOf(needle) : source.search(needle);
  return index === -1 ? 1 : source.slice(0, index).split('\n').length;
}

const selfSource = readFileSync(path.join(REPO_ROOT, SELF), 'utf8');
const tableLine = lineOf(selfSource, /^const ROUTE_KINDS/m);
const locationAwareLine = lineOf(selfSource, /^const LOCATION_AWARE/m);

/** `berkas:baris` rute (baris `createFileRoute`); bila berkasnya tak ditemukan, perkiraan jalurnya. */
function locate(route: string): string {
  const base = `web/src/routes/_app${route === '/' ? '' : route}`;
  const candidates =
    route === '/' ? ['web/src/routes/_app/index.tsx'] : [`${base}.tsx`, `${base}/index.tsx`];
  for (const candidate of candidates) {
    const abs = path.join(REPO_ROOT, candidate);
    if (existsSync(abs))
      return `${candidate}:${lineOf(readFileSync(abs, 'utf8'), 'createFileRoute(')}`;
  }
  return `${candidates[0]} (berkas rute tidak ditemukan)`;
}

/** Menggagalkan tes (bila ada pelanggaran) dengan pesan standar penjaga. */
function guard(summary: string, violations: readonly string[], fix: readonly string[]): void {
  expectNoViolations(violations, { summary, fix, id: 'route-meta' });
}

/** Jenis yang paling mungkin untuk rute baru, dipakai sebagai contoh baris di pesan galat. */
function suggestKind(route: string): PageKind {
  const last = route.split('/').filter(Boolean).at(-1) ?? '';
  if (last === 'new' || last === 'edit') return 'form-narrow';
  if (last.startsWith('$')) return 'view';
  return 'index';
}

const navTargets = new Set(flattenNavItems(NAV_GROUPS).map((item) => norm(item.to as string)));

test('setiap rute daun di /_app tercantum di ROUTE_KINDS (tepat satu jenis halaman)', () => {
  const leaves = appLeaves();
  const paths = leaves.map((leaf) => pathOf(leaf));
  const counts = new Map<string, number>();
  for (const route of paths) counts.set(route, (counts.get(route) ?? 0) + 1);
  const duplicated = [...counts].filter(([, count]) => count > 1).map(([route]) => route);
  guard(
    'Pohon rute memuat path ganda (dua berkas rute menghasilkan path yang sama)',
    duplicated.map((route) => `${locate(route)}  ${route}`),
    [
      'hapus atau ganti nama salah satu berkas rute, lalu bangkitkan ulang pohon rute (bun run scripts/cli/gen/route-tree.ts).',
    ],
  );

  const missing = paths.filter((route) => kindOf(route) === undefined).sort();
  const known = new Set(paths);
  const stale = Object.keys(ROUTE_KINDS)
    .filter((route) => !known.has(route))
    .sort();
  const fix: string[] = [];
  if (missing.length > 0) {
    fix.push(
      `tambahkan baris berikut ke tabel ROUTE_KINDS di ${SELF}:${tableLine} (ganti jenisnya bila perlu: index, view, form-narrow, form-default, form-full, atau other):`,
      ...missing.map((route) => `  '${route}': '${suggestKind(route)}',`),
      "Jenis menentukan aturan lain di berkas ini: form-narrow/form-full wajib staticData.pageWidth ('narrow'/'full'); index, view, form-default, dan other tidak boleh menyatakan pageWidth.",
      'Rute index yang menjadi tujuan butir menu: tambahkan butirnya di NAV_GROUPS (web/src/app/navigation.ts) dan jangan beri crumb; rute lain (new, edit, $param, halaman yang bukan menu) wajib staticData.crumb.',
      'Bila berkas rute baru dibuat tetapi tidak muncul di sini, pohon rute belum dibangkitkan: jalankan bun run scripts/cli/gen/route-tree.ts (atau ulangi tes ini; plugin Vite juga membangkitkannya) dan commit web/src/routeTree.gen.ts (docs/dev/guards.md#route-tree).',
    );
  }
  if (stale.length > 0) {
    fix.push(
      `hapus baris yang bukan rute dari ROUTE_KINDS (${SELF}:${tableLine}) bila rutenya sudah dihapus atau diganti nama. Bila rutenya baru dibuat, bangkitkan ulang pohon rute (bun run scripts/cli/gen/route-tree.ts) dan periksa penulisan path (rute index tanpa garis miring akhir, parameter ditulis '$nama').`,
    );
  }
  guard(
    'Tabel ROUTE_KINDS tidak sinkron dengan rute daun di /_app',
    [
      ...missing.map((route) => `${locate(route)}  rute '${route}' belum ada di ROUTE_KINDS`),
      ...stale.map(
        (route) =>
          `${SELF}:${tableLine}  '${route}' ada di ROUTE_KINDS tetapi bukan rute daun di /_app`,
      ),
    ],
    fix,
  );
});

test('pageWidth: hanya form yang menyatakannya (narrow/full); index, View, dan lainnya memakai bawaan', () => {
  const violations: string[] = [];
  for (const leaf of appLeaves()) {
    const route = pathOf(leaf);
    const kind = kindOf(route);
    // Rute yang belum ada di ROUTE_KINDS sudah dilaporkan tes pertama.
    if (kind === undefined) continue;
    const width = leaf.options.staticData?.pageWidth;
    const expected: PageWidth | undefined =
      kind === 'form-narrow' ? 'narrow' : kind === 'form-full' ? 'full' : undefined;
    if (width !== expected) {
      violations.push(
        `${locate(route)}  rute '${route}' berjenis '${kind}': pageWidth ${expected === undefined ? 'tidak boleh dinyatakan' : `harus '${expected}'`} (sekarang ${width === undefined ? 'tidak ada' : `'${width}'`})`,
      );
    }
  }
  guard('Lebar halaman (staticData.pageWidth) tidak sesuai jenis halaman', violations, [
    "ubah staticData.pageWidth di berkas rute: form sempit = pageWidth: 'narrow', form dengan tabel draft = 'full', jenis lain = hapus pageWidth.",
    `Atau, bila jenis halamannya yang salah, ubah barisnya di ROUTE_KINDS (${SELF}:${tableLine}).`,
  ]);
});

test('halaman index tidak menyatakan pageWidth (selalu selebar <main>)', () => {
  const leaves = new Map(appLeaves().map((leaf) => [pathOf(leaf), leaf]));
  const violations = routesOfKind('index')
    .filter((route) => leaves.get(route)?.options.staticData?.pageWidth !== undefined)
    .map((route) => `${locate(route)}  halaman index '${route}' menyatakan pageWidth`);
  guard('Halaman index (daftar/grid/kanban) selalu selebar <main>', violations, [
    'hapus staticData.pageWidth dari rute itu. pageWidth hanya batas lebar konten View dan form (PageContent).',
  ]);
});

test('form new/edit dan rute detail $param punya crumb', () => {
  const violations = appLeaves()
    .map((leaf) => ({ route: pathOf(leaf), crumb: leaf.options.staticData?.crumb }))
    .filter(({ route, crumb }) => needsCrumb(route) && crumb === undefined)
    .map(
      ({ route }) =>
        `${locate(route)}  rute '${route}' (new/edit/$param) tidak punya staticData.crumb`,
    );
  guard('Rute form dan detail wajib punya crumb (breadcrumb dan judul header ponsel)', violations, [
    "tambahkan staticData: { crumb: 'Tambah' } (teks tetap) atau crumb berbentuk fungsi yang membaca nama record dari cache query (contoh: web/src/routes/_app/customer/$customerId.tsx).",
  ]);
});

test('rute daun yang bukan tujuan butir nav punya crumb; tujuan nav tidak', () => {
  const missingCrumb: string[] = [];
  const extraCrumb: string[] = [];
  for (const leaf of appLeaves()) {
    const route = pathOf(leaf);
    const crumb = leaf.options.staticData?.crumb;
    if (navTargets.has(route)) {
      if (crumb !== undefined) {
        extraCrumb.push(
          `${locate(route)}  rute '${route}' adalah tujuan butir menu tetapi punya crumb`,
        );
      }
    } else if (crumb === undefined) {
      missingCrumb.push(
        `${locate(route)}  rute '${route}' bukan tujuan butir menu dan tidak punya crumb`,
      );
    }
  }
  guard('Rute yang bukan tujuan butir menu wajib punya crumb', missingCrumb, [
    "pilih salah satu: (a) rute ini halaman menu: tambahkan butir di NAV_GROUPS (web/src/app/navigation.ts) dengan to: '<path rute>' (tanpa crumb); atau (b) bukan halaman menu: tambahkan staticData: { crumb: 'Judul' }.",
  ]);
  guard('Rute tujuan butir menu tidak boleh punya crumb (judulnya dari butir menu)', extraCrumb, [
    'hapus staticData.crumb dari rute itu, atau hapus butir menunya dari NAV_GROUPS bila halamannya memang bukan halaman menu.',
  ]);
});

/** Halaman bergantung lokasi aktif (baris lokasi di header ponsel, butir 42c); rute baru wajib memutuskan. */
const LOCATION_AWARE = [
  '/handover',
  '/handover/$handoverId',
  '/handover/$handoverId/edit',
  '/handover/new',
  '/serial/new',
  '/serial/report',
  '/sticker',
  '/sticker/$stickerId',
  '/sticker/entry',
  '/sticker/opname',
];

test('locationAware sesuai himpunan (hanya halaman yang membaca lokasi aktif)', () => {
  const missingFlag: string[] = [];
  const extraFlag: string[] = [];
  for (const leaf of appLeaves()) {
    const route = pathOf(leaf);
    const flag = leaf.options.staticData?.locationAware;
    if (LOCATION_AWARE.includes(route)) {
      if (flag !== true)
        missingFlag.push(
          `${locate(route)}  rute '${route}' ada di LOCATION_AWARE tetapi tidak menyatakan locationAware: true`,
        );
    } else if (flag !== undefined) {
      extraFlag.push(
        `${locate(route)}  rute '${route}' menyatakan locationAware tetapi tidak ada di LOCATION_AWARE`,
      );
    }
  }
  const violations = [...missingFlag, ...extraFlag];
  guard('Penanda locationAware tidak sinkron dengan daftar LOCATION_AWARE', violations, [
    `halaman yang membaca lokasi aktif: tambahkan path rutenya ke LOCATION_AWARE (${SELF}:${locationAwareLine}) DAN pasang staticData.locationAware: true di berkas rutenya; halaman lain: hapus locationAware dari rutenya.`,
  ]);
});

test('ROUTE_KINDS tidak memuat kunci ganda', () => {
  const block = /^const ROUTE_KINDS[^\n]*\n([\s\S]*?)^\};/m.exec(selfSource)?.[1] ?? '';
  const keys = [...block.matchAll(/^\s*'([^']+)':/gm)].map((match) => match[1] as string);
  expect(new Set(keys).size, 'blok ROUTE_KINDS tidak terbaca dari sumber berkas ini').toBe(
    Object.keys(ROUTE_KINDS).length,
  );
  guard(
    'Rute tercantum lebih dari sekali di ROUTE_KINDS (baris terakhir diam-diam menang)',
    keys
      .filter((key, index) => keys.indexOf(key) !== index)
      .map((key) => `${SELF}:${tableLine}  '${key}' tercantum lebih dari sekali`),
    ['sisakan satu baris per rute di tabel ROUTE_KINDS.'],
  );
});
