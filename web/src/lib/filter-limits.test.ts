import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { expectNoViolations, type GuardHint, lineOf } from '../../../scripts/guard-hints';
import { stripComments } from '../../../scripts/strip-comments';
import { FILTER_LIST_MAX } from './filter-limits';

const WEB_SRC = join(__dirname, '..');
const read = (file: string) => readFileSync(join(WEB_SRC, file), 'utf8');

const HINT: GuardHint = {
  summary: 'Batas filter jamak (FILTER_LIST_MAX) tidak ditegakkan di UI',
  fix: [
    'skema search param jamak: tulis .max(FILTER_LIST_MAX) (impor dari @/lib/filter-limits), bukan angka literal; server menolak daftar lebih dari FILTER_LIST_MAX (server/src/core/validate.ts)',
    'field pilihan jamak pada filter (MultiSelect atau LinkMultiField): tambahkan maxSelected={FILTER_LIST_MAX} agar larik ke-21 tak pernah dibuang diam-diam',
    'filter jamak BARU: daftarkan berkasnya di FILTER_SCHEMA_FILES (skema search) atau FILTER_COMPONENT_FILES (komponen) di web/src/lib/filter-limits.test.ts',
  ],
  id: 'filter-limits',
};

test('FILTER_LIST_MAX sama dengan batas filter jamak di server', () => {
  const source = readFileSync(join(WEB_SRC, '../../server/src/core/validate.ts'), 'utf8');
  const match = /export const FILTER_LIST_MAX = (\d+);/.exec(source);
  expectNoViolations(
    match?.[1] === String(FILTER_LIST_MAX)
      ? []
      : [
          `web/src/lib/filter-limits.ts: FILTER_LIST_MAX = ${FILTER_LIST_MAX}, server/src/core/validate.ts = ${match?.[1] ?? '(tidak ditemukan)'}`,
        ],
    {
      summary: 'Batas filter jamak di web dan server berbeda',
      fix: 'samakan FILTER_LIST_MAX di web/src/lib/filter-limits.ts dengan server/src/core/validate.ts (ubah keduanya bersamaan)',
      id: 'filter-limits',
    },
  );
});

/** Skema search param jamak: wajib memakai konstanta, bukan angka literal. */
const FILTER_SCHEMA_FILES = [
  'modules/arrival/lib/list-filter.ts',
  'modules/dashboard/lib/search.ts',
  'modules/handover/lib/search.ts',
  'modules/item/lib/list-filter.ts',
  'modules/serial/lib/case-filter.ts',
  'modules/serial/lib/list-filter.ts',
  'routes/_app/access/audit.tsx',
  'routes/_app/sticker/index.tsx',
];

test('semua skema search param jamak memakai konstanta, bukan angka literal', () => {
  const violations: string[] = [];
  for (const file of FILTER_SCHEMA_FILES) {
    const source = read(file);
    const literal = /\.max\(20\)/.exec(source);
    if (literal) {
      violations.push(`web/src/${file}:${lineOf(source, literal.index)}: .max(20) literal`);
    }
    if (!source.includes('.max(FILTER_LIST_MAX)')) {
      violations.push(`web/src/${file}: tidak memuat .max(FILTER_LIST_MAX)`);
    }
  }
  expectNoViolations(violations, HINT);
});

/**
 * Berkas komponen filter dengan field pilihan jamak. Hitungan field TIDAK ditulis tangan: dipindai dari sumber, dan setiap
 * `<MultiSelect` / `<LinkMultiField` di berkas ini wajib membatasi pilihannya (`maxSelected`). Berkas baru yang memuat
 * filter jamak harus didaftarkan di sini.
 */
const FILTER_COMPONENT_FILES = [
  'modules/arrival/components/arrivals-filters.tsx',
  'modules/dashboard/components/global-filters.tsx',
  'modules/dashboard/components/group-section.tsx',
  'modules/dashboard/components/relation-field.tsx',
  // BU/Lokasi memakai `maxIds` (bawaan FILTER_LIST_MAX, lihat tes ScopeEditor di bawah); sisanya filter enum grup.
  'modules/dashboard/components/scope-editor.tsx',
  'modules/dashboard-public/public-filters.tsx',
  'modules/handover/components/handover-board-page.tsx',
  'modules/item/components/item-filters.tsx',
  'modules/serial/components/case-list-page.tsx',
  'modules/serial/components/serial-filters.tsx',
  'routes/_app/access/audit.tsx',
  'modules/sticker/components/stickers-page.tsx',
];

/** Ujung tag pembuka JSX yang dimulai di `from`: `>` pada kedalaman kurung kurawal 0 (bukan bagian `=>`). */
function tagEnd(source: string, from: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = from; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (depth === 0 && (c === '"' || c === "'")) quote = c;
    else if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0 && source[i - 1] !== '=') return i;
  }
  return source.length;
}

/** Tag pembuka `<MultiSelect`/`<LinkMultiField` (teks dan nomor barisnya) di `source`. */
function multiFieldTags(source: string): Array<{ name: string; tag: string; line: number }> {
  const found: Array<{ name: string; tag: string; line: number }> = [];
  for (const match of source.matchAll(/<(MultiSelect|LinkMultiField)(?=[\s/>])/g)) {
    const start = (match.index ?? 0) + match[0].length;
    found.push({
      name: match[1] as string,
      tag: source.slice(start, tagEnd(source, start)),
      line: lineOf(source, match.index ?? 0),
    });
  }
  return found;
}

/** Satu-satunya berkas yang boleh membatasi lewat `maxIds` (bawaan FILTER_LIST_MAX, dijaga tes ScopeEditor di bawah). */
const SCOPE_EDITOR = 'modules/dashboard/components/scope-editor.tsx';

/** Jumlah field pilihan jamak di `source` dan field yang tidak membatasi pilihannya. `file` relatif terhadap `web/src`. */
function maxSelectedProblems(file: string, source: string) {
  const limit =
    file === SCOPE_EDITOR
      ? /\bmaxSelected=\{(?:FILTER_LIST_MAX|maxIds)\}/
      : /\bmaxSelected=\{FILTER_LIST_MAX\}/;
  const fields = multiFieldTags(stripComments(source));
  const violations = fields
    .filter(({ tag }) => !limit.test(tag))
    .map(
      ({ name, line }) => `web/src/${file}:${line}: <${name}> tanpa maxSelected={FILTER_LIST_MAX}`,
    );
  return { count: fields.length, violations };
}

test('setiap field pilihan jamak pada filter daftar membatasi pilihan di UI (maxSelected)', () => {
  const violations: string[] = [];
  let total = 0;
  for (const file of FILTER_COMPONENT_FILES) {
    const result = maxSelectedProblems(file, read(file));
    total += result.count;
    if (result.count === 0) {
      violations.push(`web/src/${file}: tidak ada MultiSelect/LinkMultiField (daftar basi?)`);
    }
    violations.push(...result.violations);
  }
  // Penjaga pemindai sendiri: jumlah field yang terbaca tak boleh nol (tag berubah bentuk = pemindai buta).
  expect(total).toBeGreaterThan(0);
  expectNoViolations(violations, HINT);
});

test('pemindai maxSelected tidak dibutakan `/*` di dalam string', () => {
  const source = [
    '<input accept="image/*" />',
    '<MultiSelect value={v} onChange={set} />',
    '{/* komentar biasa */}',
    '// <MultiSelect /> di komentar tidak dihitung',
    '{/* <LinkMultiField /> juga tidak */}',
  ].join('\n');
  expect(maxSelectedProblems('modules/x/filters.tsx', source)).toEqual({
    count: 1,
    violations: [
      'web/src/modules/x/filters.tsx:2: <MultiSelect> tanpa maxSelected={FILTER_LIST_MAX}',
    ],
  });
});

test('maxSelected={maxIds} hanya diterima di ScopeEditor', () => {
  const source = '<LinkMultiField maxSelected={maxIds} />';
  expect(maxSelectedProblems(SCOPE_EDITOR, source).violations).toEqual([]);
  expect(
    maxSelectedProblems('modules/item/components/item-filters.tsx', source).violations,
  ).toEqual([
    'web/src/modules/item/components/item-filters.tsx:1: <LinkMultiField> tanpa maxSelected={FILTER_LIST_MAX}',
  ]);
});

test('ScopeEditor: BU/Lokasi memakai maxIds yang bawaannya FILTER_LIST_MAX; hanya form laporan melonggarkannya', () => {
  const problems: string[] = [];
  const editor = read('modules/dashboard/components/scope-editor.tsx');
  const usesMaxIds = stripComments(editor).split('maxSelected={maxIds}').length - 1;
  if (usesMaxIds !== 2) {
    problems.push(
      `modules/dashboard/components/scope-editor.tsx: maxSelected={maxIds} muncul ${usesMaxIds}x, seharusnya 2 (BU dan Lokasi)`,
    );
  }
  if (!editor.includes('maxIds = FILTER_LIST_MAX')) {
    problems.push(
      'modules/dashboard/components/scope-editor.tsx: bawaan maxIds bukan FILTER_LIST_MAX',
    );
  }
  if (
    !read('modules/dashboard/components/report-form-page.tsx').includes(
      'maxIds={REPORT_LIMITS.scopeIdsMax}',
    )
  ) {
    problems.push(
      'modules/dashboard/components/report-form-page.tsx: tidak lagi melonggarkan maxIds ke REPORT_LIMITS.scopeIdsMax',
    );
  }
  if (read('modules/dashboard/components/share-dialog.tsx').includes('maxIds')) {
    problems.push(
      'modules/dashboard/components/share-dialog.tsx: dialog Bagikan tidak boleh melonggarkan maxIds',
    );
  }
  expectNoViolations(problems, {
    summary: 'Batas BU/Lokasi pada ScopeEditor menyimpang',
    fix: [
      'ScopeEditor (web/src/modules/dashboard/components/scope-editor.tsx): BU dan Lokasi memakai maxSelected={maxIds} dengan bawaan maxIds = FILTER_LIST_MAX',
      'hanya form laporan terjadwal (report-form-page.tsx) yang melonggarkannya ke REPORT_LIMITS.scopeIdsMax; dialog Bagikan (share-dialog.tsx) tidak boleh',
    ],
    id: 'filter-limits',
  });
});
