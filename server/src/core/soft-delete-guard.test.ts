// biome-ignore-all lint/suspicious/noTemplateCurlyInString: sumber SQL sintetis memuat `${...}` sebagai teks
// Tes penjaga soft delete (rancangan `docs/superpowers/specs/2026-11-20-soft-delete-design.md` §4.2 dan §5 butir 15):
// setiap `FROM`/`JOIN` ke tabel ber-soft-delete di literal SQL server harus menyaring record terhapus (`deleted_at`,
// `liveWhere`/`deletedWhere`), atau tercantum di `SOFT_DELETE_PENDING` (pekerjaan fase berikutnya) /
// `SOFT_DELETE_EXEMPT` (sah tanpa penyaring). Entri yang tak lagi cocok = "entri basi". Pesan galat memuat langkah
// perbaikan dan tautan ke docs/dev/guards.md#soft-delete; perintah bantunya: `bun run qc guard:soft-delete`.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { SOFT_DELETE_EXEMPT, SOFT_DELETE_PENDING } from './soft-delete-pending';
import {
  analyzeRegistry,
  buildScanContext,
  parseRefKey,
  type RegistryAnalysis,
  type StaleEntry,
  scanDetails,
  scanSource,
} from './soft-delete-scan';

const ROOT = join(import.meta.dir, '..', '..', '..');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === 'node_modules' || name === 'test-support') continue;
      out.push(...sourceFiles(path));
    } else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) out.push(path);
  }
  return out.sort();
}

const relPath = (file: string) => relative(ROOT, file).split('\\').join('/');

describe('pemindai (kasus sintetis)', () => {
  const bad = (source: string) => scanSource(source).filter((ref) => !ref.ok);
  const stripHash = (key: string) => key.replace(/#.*/, '');

  test('FROM tanpa penyaring dilaporkan; dengan liveWhere() tidak', () => {
    expect(bad('const q = "SELECT * FROM items WHERE id = ?"').map((r) => r.table)).toEqual([
      'items',
    ]);
    expect(bad('const q = `SELECT * FROM items WHERE ${liveWhere()}`')).toEqual([]);
    expect(bad("const q = 'SELECT * FROM items WHERE deleted_at = \\'\\''")).toEqual([]);
    expect(bad("const q = `SELECT * FROM items i WHERE ${liveWhere('i')}`")).toEqual([]);
    expect(bad('const q = `SELECT * FROM items WHERE ${deletedWhere()}`')).toEqual([]);
  });

  test('fragmen FROM tersusun dihitung sebagai kemunculan kedua tabel', () => {
    const tables = bad(
      "export const HANDOVER_FROM = 'handovers h LEFT JOIN customers c ON c.id = h.customer_id';",
    ).map((r) => r.table);
    expect(tables).toEqual(['handovers', 'customers']);
  });

  test('penyaringan dinilai per alias: h.deleted_at tidak meloloskan c', () => {
    const refs = bad(
      "const q = `SELECT 1 FROM handovers h JOIN customers c ON c.id = h.customer_id WHERE h.deleted_at = ''`;",
    );
    expect(refs.map((r) => r.table)).toEqual(['customers']);
  });

  test('deleted_at tak berkualifikasi tidak meloloskan literal multi-tabel', () => {
    const refs = bad(
      "const q = `SELECT 1 FROM handovers h JOIN customers c ON c.id = h.customer_id WHERE deleted_at = ''`;",
    );
    expect(refs.map((r) => r.table)).toEqual(['handovers', 'customers']);
  });

  test('tabel anak tanpa induk dilaporkan; dengan JOIN induk tersaring lolos', () => {
    expect(
      bad('const q = "FROM serial_events e WHERE e.serial_id = ?"').map((r) => r.table),
    ).toEqual(['serial_events']);
    expect(
      bad(
        'const q = "FROM serial_events e JOIN serials s ON s.id = e.serial_id AND s.deleted_at = \'\'"',
      ),
    ).toEqual([]);
    // induk ada tetapi tidak tersaring: induk dan anak sama-sama dilaporkan
    expect(
      bad('const q = "FROM serial_events e JOIN serials s ON s.id = e.serial_id"').map(
        (r) => r.table,
      ),
    ).toEqual(['serial_events', 'serials']);
  });

  test('notifications lolos bila induk yang ikut di-JOIN tersaring', () => {
    expect(
      bad(
        'const q = "FROM notifications n JOIN handovers h ON h.id = n.handover_id WHERE h.deleted_at = \'\'"',
      ),
    ).toEqual([]);
  });

  test('regex literal di dalam ${} (kutip atau kurung di dalamnya) tidak merusak sinkronisasi literal berikutnya', () => {
    // Tanpa penanganan regex di dalam `${}`, kutip pada `/'/g` membuka string palsu dan literal SELECT di bawahnya tak terlihat.
    const source = [
      "const a = `x ${v.replace(/'/g, \"''\")}`;",
      "const b = `y ${v.replace(/[}]/g, '')}`;",
      "q('SELECT 1 FROM serials s WHERE s.id = ?');",
    ].join('\n');
    expect(bad(source).map((ref) => ref.table)).toEqual(['serials']);
  });

  test('anak multi-induk: SEMUA induk yang ikut di-JOIN harus tersaring', () => {
    const both =
      'q("FROM notifications n JOIN handovers h ON h.id = n.handover_id JOIN serials s ON s.id = n.serial_id WHERE h.deleted_at = \'\'")';
    expect(
      scanSource(both)
        .filter((r) => !r.ok)
        .map((r) => r.table),
    ).toEqual(['notifications', 'serials']);
    const ok =
      "q(\"FROM notifications n JOIN handovers h ON h.id = n.handover_id JOIN serials s ON s.id = n.serial_id WHERE h.deleted_at = '' AND s.deleted_at = ''\")";
    expect(scanSource(ok).every((r) => r.ok)).toBe(true);
  });

  test('UPDATE, DELETE, dan EXISTS di luar cakupan; komentar dan teks bukan SQL diabaikan', () => {
    expect(bad('const q = "UPDATE items SET a = 1 WHERE id IN (SELECT id FROM items)"')).toEqual(
      [],
    );
    expect(bad('const q = "DELETE FROM items WHERE id = ?"')).toEqual([]);
    expect(
      bad(
        'const q = "SELECT 1 FROM brands b WHERE b.deleted_at = \'\' AND EXISTS (SELECT 1 FROM items i)"',
      ),
    ).toEqual([]);
    expect(bad('// FROM items WHERE x\nconst a = 1;')).toEqual([]);
    expect(bad("const m = 'dari items ke brands';")).toEqual([]);
  });

  test('nomor urut menghitung semua kemunculan tabel di berkas; kunci memuat sidik literal', () => {
    const refs = scanSource(
      "a(`FROM items WHERE ${liveWhere()}`);\nb('SELECT 1 FROM items WHERE id = ?');",
    );
    expect(refs.map((r) => [r.ok, r.line, stripHash(r.key)])).toEqual([
      [true, 1, 'items@1'],
      [false, 2, 'items@2'],
    ]);
    expect(refs[1]?.key).toMatch(/^items@2#[0-9a-f]{8}$/);
    // mengubah isi kueri mengubah sidik
    const edited = scanSource("b('SELECT 2 FROM items WHERE id = ?');");
    expect(edited[0]?.key.split('#')[1]).not.toBe(refs[1]?.key.split('#')[1]);
  });

  test('menyisipkan kueri baru tak menggeser entri lama hingga lolos (sidik berbeda)', () => {
    const old = scanSource("b('SELECT 1 FROM items WHERE id = ?');")[0]?.key;
    const after = scanSource(
      "a('SELECT 9 FROM items WHERE x = ?');\nb(`SELECT 1 FROM items i WHERE ${liveWhere('i')}`);",
    );
    expect(after.map((r) => r.key)).not.toContain(old);
  });

  test('literal template dengan interpolasi bersarang dibaca utuh', () => {
    const refs = scanSource(
      "const q = `SELECT ${ids.map((x) => `'${x}'`).join(',')} FROM items WHERE id = ?`;",
    );
    expect(refs.map((r) => [r.table, r.ok])).toEqual([['items', false]]);
  });

  const FRAGMENT = "const H_FROM = 'handovers h LEFT JOIN customers c ON c.id = h.customer_id';\n";

  test('fragmen + pemakai tanpa penyaring: tiap kueri pemakai dilaporkan, fragmen sendiri tak dihitung', () => {
    const refs = scanSource(`${FRAGMENT}q('SELECT 1 FROM \${H_FROM} WHERE h.id = ?');`);
    expect(refs).toHaveLength(2);
    expect(refs.filter((r) => !r.ok).map((r) => r.table)).toEqual(['handovers', 'customers']);
  });

  test('fragmen + pemakai dengan liveWhere per alias: lolos', () => {
    const refs = scanSource(
      `${FRAGMENT}q(\`SELECT 1 FROM \${H_FROM} WHERE \${liveWhere('h')} AND \${liveWhere('c')}\`);`,
    );
    expect(refs).toHaveLength(2);
    expect(refs.every((r) => r.ok)).toBe(true);
  });

  test('konstanta diimpor dari berkas lain diperluas lewat konteks bersama', () => {
    const a = "export const H_FROM = 'handovers h JOIN customers c ON c.id = h.customer_id';";
    const b = "import { H_FROM } from './a';\nq('SELECT 1 FROM ${H_FROM} WHERE h.id = ?');";
    const context = buildScanContext([a, b]);
    expect(scanSource(b, context).filter((r) => !r.ok)).toHaveLength(2);
    expect(scanSource(a, context)).toEqual([]);
  });

  test('konstanta berkas lain yang TIDAK diimpor tidak diperluas, juga bila namanya sama dengan variabel lokal (N3)', () => {
    const a = 'export const where = "s.deleted_at = \'\'";';
    const b = 'function f(where) { return q(`SELECT 1 FROM serials s WHERE ${where}`); }';
    const context = buildScanContext([a, b]);
    // tanpa impor: `${where}` tak diperluas menjadi penyaring palsu
    expect(scanSource(b, context).map((r) => [r.table, r.ok])).toEqual([['serials', false]]);
    // const lokal berindentasi tak menjadi konstanta tingkat-modul
    const c = 'function g() {\n  const base = "a.deleted_at = \'\'";\n  return 1;\n}';
    const d = 'q(`SELECT 1 FROM serials a WHERE ${base}`);';
    const ctx2 = buildScanContext([c, d]);
    expect(scanSource(d, ctx2).map((r) => r.ok)).toEqual([false]);
    // nama ganda dalam satu berkas ambigu: tak diperluas
    const e =
      "const x = 'a';\nconst x = \"serials.deleted_at = ''\";\nq(`FROM serials WHERE ${x}`);";
    expect(
      scanSource(e)
        .filter((r) => r.table === 'serials')
        .every((r) => !r.ok),
    ).toBe(true);
  });

  test('fragmen yang juga dipakai langsung tanpa ${} tetap dinilai pada deklarasinya (N2)', () => {
    const src =
      "const SEL = 'SELECT * FROM serials s';\nq1(SEL);\nq2(`${SEL} WHERE ${liveWhere('s')}`);";
    const refs = scanSource(src);
    expect(refs.filter((r) => !r.ok)).toHaveLength(1);
    expect(refs.filter((r) => r.ok)).toHaveLength(1);
    // hanya dipakai lewat ${}: deklarasi tak dihitung sendiri
    const only = "const SEL = 'SELECT * FROM serials s';\nq2(`${SEL} WHERE ${liveWhere('s')}`);";
    expect(scanSource(only).every((r) => r.ok)).toBe(true);
  });

  test('FROM/JOIN dinamis yang tak dapat diperluas selalu dilaporkan; DELETE FROM dinamis di luar cakupan', () => {
    const refs = scanSource('q(`SELECT 1 FROM ${quote(table)} WHERE ${liveWhere()}`);');
    expect(refs.map((r) => [r.table, r.ok])).toEqual([['*dinamis', false]]);
    expect(scanSource('q(`DELETE FROM ${table} WHERE id = ?`);')).toEqual([]);
  });

  test('menyebut deleted_at tanpa membandingkan (SELECT/ORDER BY) bukan penyaring', () => {
    expect(
      bad("q('SELECT i.deleted_at, i.name FROM items i WHERE i.id = ?')").map((r) => r.table),
    ).toEqual(['items']);
    expect(bad('q("SELECT 1 FROM items i WHERE i.deleted_at <> \'\'")')).toEqual([]);
  });
});

describe('analisis daftar pengecualian (kasus sintetis)', () => {
  const FILE = 'server/src/x.ts';
  const scanned = (source: string, file = FILE) => new Map([[file, scanSource(source)]]);
  const firstBadKey = (source: string) => scanSource(source).find((ref) => !ref.ok)?.key as string;
  const exemptOf = (...keys: string[]) =>
    Object.fromEntries(keys.map((key) => [`${FILE}#${key}`, 'alasan uji yang cukup panjang']));

  const Q = "b('SELECT 1 FROM items WHERE id = ?');";
  const COMPLIANT = "a(`SELECT 1 FROM items i WHERE ${liveWhere('i')}`);\n";

  test('daftar cocok dengan kode: tak ada pelanggaran dan tak ada entri basi', () => {
    const result = analyzeRegistry(scanned(Q), {
      pending: {},
      exempt: exemptOf(firstBadKey(Q)),
    });
    expect(result).toEqual({ violations: [], stale: [], problems: [] });
  });

  test('menyisipkan kueri patuh di atas entri terdaftar: entri dikenali sebagai bergeser (sidik sama)', () => {
    const oldKey = firstBadKey(Q);
    const result = analyzeRegistry(scanned(COMPLIANT + Q), {
      pending: {},
      exempt: exemptOf(oldKey),
    });
    const newKey = firstBadKey(COMPLIANT + Q);
    expect(oldKey).not.toBe(newKey);
    expect(result.violations.map((v) => v.ref.key)).toEqual([newKey]);
    expect(result.stale).toEqual([
      {
        source: 'exempt',
        file: FILE,
        key: oldKey,
        kind: 'shifted',
        to: newKey,
        candidates: [],
        safeToPrune: false,
      },
    ]);
  });

  test('entri PENDING yang bergeser juga dikenali', () => {
    const oldKey = firstBadKey(Q);
    const result = analyzeRegistry(scanned(COMPLIANT + Q), {
      pending: { [FILE]: [oldKey] },
      exempt: {},
    });
    expect(result.stale.map((s) => [s.source, s.kind])).toEqual([['pending', 'shifted']]);
  });

  test('beberapa entri dengan sidik sama dipasangkan menurut urutan nomor', () => {
    const two = "a('SELECT 1 FROM items WHERE id = ?');\nb('SELECT 1 FROM items WHERE id = ?');";
    const keys = scanSource(two).map((ref) => ref.key);
    const shifted = `${COMPLIANT}${two}`;
    const result = analyzeRegistry(scanned(shifted), { pending: {}, exempt: exemptOf(...keys) });
    const bad = scanSource(shifted)
      .filter((ref) => !ref.ok)
      .map((ref) => ref.key);
    // items@2 masih cocok; hanya items@1 yang basi, dan pasangannya satu-satunya rujukan baru (items@3)
    expect(result.stale.map((s) => [s.key, s.kind, s.to])).toEqual([[keys[0], 'shifted', bad[1]]]);
    expect(result.violations.map((v) => v.ref.key)).toEqual([bad[1] as string]);
  });

  test('jumlah entri basi dan rujukan baru tak sama: ambigu, tidak ditebak', () => {
    const print = firstBadKey(Q).split('#')[1];
    const three = `${Q}\n${Q}\n${Q}`;
    const result = analyzeRegistry(scanned(three), {
      pending: {},
      exempt: exemptOf(`items@9#${print}`),
    });
    expect(result.stale.map((s) => [s.kind, s.safeToPrune])).toEqual([['ambiguous', false]]);
    expect(result.stale[0]?.candidates).toEqual(scanSource(three).map((ref) => ref.key));
  });

  test('kueri diedit (sidik berbeda, tabel sama di berkas sama): edited dengan kandidat, tak aman dibuang', () => {
    const oldKey = firstBadKey(Q);
    const edited = "b('SELECT 2 FROM items WHERE id = ?');";
    const result = analyzeRegistry(scanned(edited), { pending: {}, exempt: exemptOf(oldKey) });
    expect(result.stale).toEqual([
      {
        source: 'exempt',
        file: FILE,
        key: oldKey,
        kind: 'edited',
        candidates: [firstBadKey(edited)],
        safeToPrune: false,
      },
    ]);
  });

  test('kueri hilang tanpa pengganti: gone, aman dibuang', () => {
    const nothing = analyzeRegistry(scanned('const a = 1;'), {
      pending: {},
      exempt: exemptOf(firstBadKey(Q)),
    });
    expect(nothing.stale.map((s) => [s.kind, s.safeToPrune])).toEqual([['gone', true]]);
  });

  test('literal yang sama kini tersaring (lewat konstanta): now-filtered, aman dibuang', () => {
    // Sidik dihitung dari teks MENTAH literal; `${F}` berubah arti tanpa mengubah sidiknya.
    const source =
      'const F = "i.deleted_at = \'\'";\nq(`SELECT 1 FROM items i WHERE ${F}`);\nq2("SELECT 1 FROM brands WHERE 1");';
    const refs = scanSource(source);
    const ok = refs.find((ref) => ref.ok && ref.table === 'items');
    expect(ok).toBeDefined();
    const result = analyzeRegistry(scanned(source), {
      pending: {},
      exempt: { [`${FILE}#${ok?.key}`]: 'alasan uji yang cukup panjang' },
    });
    expect(result.stale.map((s) => [s.kind, s.safeToPrune])).toEqual([['now-filtered', true]]);
  });

  test('berkas hilang: file-missing; kueri yang sama muncul di berkas lain: moved', () => {
    const key = firstBadKey(Q);
    const gone = analyzeRegistry(new Map(), { pending: { [FILE]: [key] }, exempt: {} });
    expect(gone.stale.map((s) => [s.kind, s.safeToPrune])).toEqual([['file-missing', true]]);
    const moved = analyzeRegistry(scanned(Q, 'server/src/y.ts'), {
      pending: { [FILE]: [key] },
      exempt: {},
    });
    expect(moved.stale).toEqual([
      {
        source: 'pending',
        file: FILE,
        key,
        kind: 'moved',
        candidates: [`server/src/y.ts#${key}`],
        safeToPrune: false,
      },
    ]);
  });

  test('kerusakan daftar dilaporkan: alasan kosong, ganda, PENDING kosong, PENDING dan EXEMPT sekaligus', () => {
    const key = firstBadKey(Q);
    const result = analyzeRegistry(scanned(Q), {
      pending: { [FILE]: [key, key], 'server/src/z.ts': [] },
      exempt: { [`${FILE}#${key}`]: '  ' },
    });
    expect(result.problems.length).toBe(4);
    expect(result.problems.join('\n')).toContain('alasan kosong');
    expect(result.problems.join('\n')).toContain('kunci ganda');
    expect(result.problems.join('\n')).toContain('tanpa entri');
    expect(result.problems.join('\n')).toContain('PENDING sekaligus EXEMPT');
  });

  test('parseRefKey memecah kunci pemindai, juga untuk tabel dinamis', () => {
    expect(parseRefKey('items@12#0a1b2c3d')).toEqual({ table: 'items', n: 12, print: '0a1b2c3d' });
    expect(parseRefKey('*dinamis@1#0a1b2c3d')?.table).toBe('*dinamis');
    expect(parseRefKey('items#abc')).toBeNull();
  });

  test('scanDetails memberi fakta penilaian: alasan, jenis join, dan induk tabel anak', () => {
    const [unfiltered] = scanDetails(
      "q('SELECT 1 FROM items i LEFT JOIN brands b ON b.id = i.brand_id');",
    );
    expect(unfiltered?.refs.map((r) => [r.table, r.alias, r.joinKind, r.reason])).toEqual([
      ['items', 'i', 'from', 'unfiltered'],
      ['brands', 'b', 'left', 'unfiltered'],
    ]);
    const [child] = scanDetails("q('SELECT 1 FROM serial_events e WHERE e.serial_id = ?');");
    expect(child?.refs[0]?.reason).toBe('child-no-parent');
    expect(child?.refs[0]?.parents).toEqual([
      { table: 'serials', present: false, filtered: false },
    ]);
    const [dynamic] = scanDetails('q(`SELECT 1 FROM ${quote(t)}`);');
    expect(dynamic?.refs[0]?.reason).toBe('dynamic');
    const [okRef] = scanDetails("q(`SELECT 1 FROM items i WHERE ${liveWhere('i')}`);");
    expect(okRef?.qualified).toEqual(['i']);
    expect(okRef?.refs[0]?.reason).toBe('filtered');
  });
});

const GUARD_DOC = 'Rincian: docs/dev/guards.md#soft-delete';
const LIST_LIMIT = 25;

function listed(lines: string[]): string {
  const shown = lines.slice(0, LIST_LIMIT);
  if (lines.length > LIST_LIMIT) shown.push(`  ... dan ${lines.length - LIST_LIMIT} lainnya`);
  return shown.join('\n');
}

function violationMessage(analysis: RegistryAnalysis): string {
  const shiftedTo = new Map(
    analysis.stale
      .filter((entry) => entry.kind === 'shifted' && entry.to !== undefined)
      .map((entry) => [`${entry.file}#${entry.to}`, entry.key] as const),
  );
  const lines = analysis.violations.map(({ file, ref }) => {
    const from = ref.alias === ref.table ? ref.table : `${ref.table} (alias ${ref.alias})`;
    const hint = shiftedTo.get(`${file}#${ref.key}`);
    return `  ${file}:${ref.line}  FROM ${from} tanpa penyaring, kunci "${ref.key}"${
      hint ? `\n    (entri lama "${hint}" kemungkinan bergeser ke sini: sidik sama)` : ''
    }`;
  });
  return [
    `Ada ${analysis.violations.length} FROM/JOIN ke tabel ber-soft-delete yang tidak menyaring record terhapus dan belum terdaftar:`,
    listed(lines),
    'Cara memperbaiki (pilih satu per kueri):',
    "  1) Tambahkan ${liveWhere('<alias>')} di literal kueri itu (klausa WHERE, atau ON bila LEFT JOIN). Literal harus berupa template (backtick); penyaring yang dirakit lewat larik where.push TIDAK terlihat pemindai.",
    '  2) Bila memang sah tanpa penyaring: bun run qc guard:soft-delete --add <berkas>:<baris> --reason "alasan spesifik kueri ini".',
    '  Penjelasan per kueri: bun run qc guard:soft-delete --explain <berkas>:<baris>',
    ...(shiftedTo.size > 0
      ? ['  Entri lama hanya bergeser nomor: bun run qc guard:soft-delete --update']
      : []),
    GUARD_DOC,
  ].join('\n');
}

const STALE_LABEL: Record<StaleEntry['kind'], string> = {
  shifted: 'kemungkinan kunci bergeser',
  edited: 'isi kueri kemungkinan berubah (sidik berbeda)',
  ambiguous: 'sidik sama tetapi jumlahnya tak sama: pasangannya tak dapat ditentukan',
  moved: 'berkas hilang, kueri yang sama ada di berkas lain',
  'now-filtered': 'kueri kini sudah tersaring',
  gone: 'kueri sudah tidak ada',
  'file-missing': 'berkasnya tidak ada lagi',
};

function staleMessage(analysis: RegistryAnalysis): string {
  const lines = analysis.stale.map((entry) => {
    const detail =
      entry.kind === 'shifted'
        ? `${STALE_LABEL.shifted} ${entry.key} -> ${entry.to} (sidik sama)`
        : entry.candidates.length > 0
          ? `${STALE_LABEL[entry.kind]}; kandidat: ${entry.candidates.join(', ')}`
          : STALE_LABEL[entry.kind];
    return `  [${entry.source === 'pending' ? 'PENDING' : 'EXEMPT'}] ${entry.file} ${entry.key}: ${detail}`;
  });
  return [
    `Ada ${analysis.stale.length} entri PENDING/EXEMPT yang basi (tak cocok lagi dengan kueri tak tersaring mana pun):`,
    listed(lines),
    'Cara memperbaiki:',
    '  - Bergeser nomor (sidik sama): bun run qc guard:soft-delete --update',
    '  - Kueri kini tersaring atau sudah hilang: bun run qc guard:soft-delete --prune',
    '  - Isi kueri berubah (sidik berbeda): tinjau ulang apakah alasannya masih berlaku, lalu bun run qc guard:soft-delete --update --accept <berkas>#<kunci>',
    GUARD_DOC,
  ].join('\n');
}

describe('kode server', () => {
  const files = [
    ...sourceFiles(join(ROOT, 'server', 'src')),
    ...sourceFiles(join(ROOT, 'server', 'scripts')),
  ];
  const texts = files.map((file) => [relPath(file), readFileSync(file, 'utf8')] as const);
  const context = buildScanContext(texts.map(([, text]) => text));
  const scanned = new Map(texts.map(([file, text]) => [file, scanSource(text, context)] as const));
  const analysis = analyzeRegistry(scanned, {
    pending: SOFT_DELETE_PENDING,
    exempt: SOFT_DELETE_EXEMPT,
  });

  test('setiap FROM/JOIN ke tabel ber-soft-delete menyaring, atau tercantum di PENDING/EXEMPT', () => {
    if (analysis.violations.length > 0) throw new Error(violationMessage(analysis));
  });

  test('tidak ada entri PENDING/EXEMPT yang basi', () => {
    if (analysis.stale.length > 0) throw new Error(staleMessage(analysis));
  });

  test('daftar utuh: tanpa kunci ganda, EXEMPT beralasan, tak ada kemunculan di PENDING sekaligus EXEMPT', () => {
    if (analysis.problems.length > 0) {
      throw new Error(
        [
          `Daftar soft-delete-pending.ts bermasalah (${analysis.problems.length}):`,
          listed(analysis.problems.map((problem) => `  ${problem}`)),
          'Cara memperbaiki: hapus kunci ganda atau kunci di PENDING yang juga ada di EXEMPT, beri alasan spesifik pada entri EXEMPT, hapus berkas tanpa entri dari PENDING (bun run qc guard:soft-delete --check menunjukkan hasil yang sama).',
          GUARD_DOC,
        ].join('\n'),
      );
    }
  });
});
