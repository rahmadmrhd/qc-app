// biome-ignore-all lint/suspicious/noTemplateCurlyInString: sumber SQL sintetis memuat `${liveWhere('i')}` sebagai teks
// Tes `qc guard:soft-delete`: penyuntingan teks daftar pengecualian harus menjaga komentar dan struktur, dan hasilnya harus
// lolos penilaian yang sama dengan tes penjaga (tes bolak-balik pada fixture: sunting -> pindai ulang -> lolos).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SOFT_DELETE_EXEMPT, SOFT_DELETE_PENDING } from '../../server/src/core/soft-delete-pending';
import { scanSource } from '../../server/src/core/soft-delete-scan';
import guard from './commands/guard-soft-delete';
import { realFs } from './lib/files';
import {
  collectSources,
  loadWorkspace,
  parseTarget,
  REGISTRY_REL,
  reasonProblem,
} from './lib/soft-delete';
import {
  applyEdits,
  parseRegistryText,
  planExemptAddition,
  planRemoval,
  quoteString,
  registryData,
} from './lib/soft-delete-registry';
import { at, fakeExec, memoryFs, TEST_ROOT, testContext } from './lib/testing';
import { CliError, UsageError } from './lib/types';

const ROOT = join(import.meta.dir, '..', '..');
const A = 'server/src/modules/a/repo.ts';
const REG = 'server/src/core/soft-delete-pending.ts';
const GOOD_REASON =
  'Penampil rujukan: nama merk tetap tampil walau merk terhapus (LEFT JOIN dari item hidup); bukan keputusan hak.';

const ITEM_Q = "export const A = 'SELECT 1 FROM items WHERE id = ?';";
const BRAND_Q = "export const B = 'SELECT b.name FROM brands b WHERE b.id = ?';";
const COMPLIANT = "export const C = `SELECT 1 FROM items i WHERE ${liveWhere('i')}`;";
const SRC = `${ITEM_Q}\n${BRAND_Q}\n`;

const badKeys = (source: string): string[] =>
  scanSource(source)
    .filter((ref) => !ref.ok)
    .map((ref) => ref.key);

function registryText(
  pending: Record<string, string[]>,
  exempt: Record<string, string>,
  header = '// Kepala berkas uji: komentar ini harus selamat.\n',
): string {
  const p = Object.entries(pending)
    .map(
      ([file, keys]) =>
        `  // kelompok ${file}\n  '${file}': [\n${keys.map((key) => `    '${key}',`).join('\n')}\n  ],`,
    )
    .join('\n');
  const e = Object.entries(exempt)
    .map(([key, reason]) => `  '${key}':\n    '${reason}',`)
    .join('\n');
  return `${header}\nexport const SOFT_DELETE_PENDING: Record<string, readonly string[]> = {\n${p}\n};\n\n/** Komentar blok EXEMPT. */\nexport const SOFT_DELETE_EXEMPT: Record<string, string> = {\n${e}\n};\n`;
}

const exemptFor = (file: string, key: string) => ({ [`${file}#${key}`]: GOOD_REASON });

function setup(sources: Record<string, string>, registry: string) {
  const files: Record<string, string> = { [at(REG)]: registry };
  for (const [file, text] of Object.entries(sources)) files[at(file)] = text;
  return memoryFs(files);
}

async function run(
  argv: string[],
  fs: ReturnType<typeof memoryFs>,
  responses: Parameters<typeof fakeExec>[0] = {},
) {
  const exec = fakeExec(responses);
  const t = testContext(guard, argv, { fs, exec });
  const code = await guard.run(t.ctx);
  return { code, out: t.stdout(), err: t.stderr(), exec, fs };
}

const registryOf = (fs: ReturnType<typeof memoryFs>) => fs.files.get(at(REG)) as string;
const dataOf = (fs: ReturnType<typeof memoryFs>) => registryData(parseRegistryText(registryOf(fs)));

describe('registri nyata', () => {
  test('teks soft-delete-pending.ts diurai sama persis dengan isi modulnya', () => {
    const text = readFileSync(join(ROOT, REGISTRY_REL), 'utf8');
    expect(registryData(parseRegistryText(text))).toEqual({
      pending: SOFT_DELETE_PENDING,
      exempt: SOFT_DELETE_EXEMPT,
    });
  });

  test('penjaga pada repositori nyata lolos (pemindai sama dengan tes server)', async () => {
    const ws = loadWorkspace(realFs(), ROOT);
    expect(ws.analysis.violations).toEqual([]);
    expect(ws.analysis.stale).toEqual([]);
    expect(ws.analysis.problems).toEqual([]);
    expect(ws.data).toEqual({ pending: SOFT_DELETE_PENDING, exempt: SOFT_DELETE_EXEMPT });
  }, 60_000);
});

describe('collectSources', () => {
  test('hanya .ts bukan tes di server/src dan server/scripts; node_modules dan test-support dilewati', () => {
    const fs = memoryFs({
      [at('server/src/a.ts')]: '',
      [at('server/src/a.test.ts')]: '',
      [at('server/src/b.js')]: '',
      [at('server/src/node_modules/x.ts')]: '',
      [at('server/src/deep/test-support/y.ts')]: '',
      [at('server/src/deep/z.ts')]: '',
      [at('server/scripts/s.ts')]: '',
      [at('server/other/o.ts')]: '',
    });
    expect(collectSources(fs, TEST_ROOT)).toEqual([
      'server/scripts/s.ts',
      'server/src/a.ts',
      'server/src/deep/z.ts',
    ]);
  });
});

describe('--check', () => {
  test('daftar cocok: lolos, kode 0', async () => {
    const [itemKey, brandKey] = badKeys(SRC) as [string, string];
    const fs = setup({ [A]: SRC }, registryText({ [A]: [itemKey] }, exemptFor(A, brandKey)));
    const { code, out } = await run([], fs);
    expect(code).toBe(0);
    expect(out).toContain('lolos');
  });

  test('pelanggaran baru: berkas:baris, alasan, perbaikan, --add, dan jangkar; kode 1', async () => {
    const fs = setup({ [A]: SRC }, registryText({ [A]: ['items@9#00000000'] }, {}));
    const { code, out } = await run(['--check'], fs);
    expect(code).toBe(1);
    expect(out).toContain(`${A}:1`);
    expect(out).toContain('FROM items');
    expect(out).toContain('tidak punya penyaring');
    expect(out).toContain("${liveWhere('b')}");
    expect(out).toContain(`--add ${A}:2 --reason`);
    expect(out).toContain('Rincian: docs/dev/guards.md#soft-delete');
    expect(out).toContain('Entri basi (1)');
  });

  test('menyisipkan kueri patuh: pelanggaran baru DAN entri basi dikenali sebagai bergeser', async () => {
    const [itemKey, brandKey] = badKeys(SRC) as [string, string];
    const fs = setup(
      { [A]: `${COMPLIANT}\n${SRC}` },
      registryText({}, { ...exemptFor(A, itemKey), ...exemptFor(A, brandKey) }),
    );
    const { code, out } = await run([], fs);
    expect(code).toBe(1);
    expect(out).toContain('nomor bergeser');
    expect(out).toContain('kunci baru: items@2#');
    expect(out).toContain('--update');
  });

  test('kerusakan daftar (alasan kosong) dilaporkan', async () => {
    const [itemKey, brandKey] = badKeys(SRC) as [string, string];
    const fs = setup(
      { [A]: SRC },
      registryText({}, { [`${A}#${itemKey}`]: ' ', ...exemptFor(A, brandKey) }),
    );
    const { code, out } = await run([], fs);
    expect(code).toBe(1);
    expect(out).toContain('alasan kosong');
  });

  test('opsi: dua mode, --accept tanpa --update, --reason tanpa --add, --dry-run sendirian ditolak', async () => {
    const fs = setup({ [A]: SRC }, registryText({}, {}));
    await expect(run(['--prune', '--update'], fs)).rejects.toBeInstanceOf(UsageError);
    await expect(run(['--accept', 'x'], fs)).rejects.toBeInstanceOf(UsageError);
    await expect(run(['--reason', 'x'], fs)).rejects.toBeInstanceOf(UsageError);
    await expect(run(['--dry-run'], fs)).rejects.toBeInstanceOf(UsageError);
    await expect(run(['sisa'], fs)).rejects.toBeInstanceOf(UsageError);
  });
});

describe('--update (geser nomor)', () => {
  test('bolak-balik: sisipkan kueri patuh, --update menggeser, pindai ulang lolos, komentar selamat', async () => {
    const [itemKey, brandKey] = badKeys(SRC) as [string, string];
    const fs = setup(
      { [A]: `${COMPLIANT}\n${SRC}` },
      registryText({ [A]: [brandKey] }, exemptFor(A, itemKey)),
    );
    const before = registryOf(fs);
    const { code, out, exec } = await run(['--update'], fs);
    expect(code).toBe(0);
    expect(out).toContain('Menggeser 1 kunci');
    const after = registryOf(fs);
    expect(after).not.toBe(before);
    expect(after).toContain('// Kepala berkas uji: komentar ini harus selamat.');
    expect(after).toContain(`// kelompok ${A}`);
    expect(after).toContain('/** Komentar blok EXEMPT. */');
    expect(dataOf(fs).exempt[`${A}#${itemKey.replace('@1', '@2')}`]).toBe(GOOD_REASON);
    expect(exec.calls.map((call) => call.argv.join(' '))).toContain(
      `bun x biome format --write ${REG}`,
    );
    // pindai ulang: kini lolos tanpa perubahan lagi
    expect((await run([], fs)).code).toBe(0);
  });

  test('pergeseran berantai (@1->@2 dan @2->@3) diterapkan serentak, tanpa saling menimpa', async () => {
    const two = `${ITEM_Q}\nexport const A2 = 'SELECT 2 FROM items WHERE id = ?';\n`;
    const [k1, k2] = badKeys(two) as [string, string];
    const fs = setup(
      { [A]: `${COMPLIANT}\n${two}` },
      registryText({ [A]: [k1] }, exemptFor(A, k2)),
    );
    const { code } = await run(['--update'], fs);
    expect(code).toBe(0);
    expect(dataOf(fs).pending[A]).toEqual([k1.replace('@1', '@2')]);
    expect(Object.keys(dataOf(fs).exempt)).toEqual([`${A}#${k2.replace('@2', '@3')}`]);
    expect((await run([], fs)).code).toBe(0);
  });

  test('--dry-run tidak menulis dan tidak memanggil Biome', async () => {
    const [itemKey, brandKey] = badKeys(SRC) as [string, string];
    const fs = setup(
      { [A]: `${COMPLIANT}\n${SRC}` },
      registryText({}, { ...exemptFor(A, itemKey), ...exemptFor(A, brandKey) }),
    );
    const before = registryOf(fs);
    const { out, exec } = await run(['--update', '--dry-run'], fs);
    expect(out).toContain('Akan menggeser');
    expect(out).toContain('--dry-run');
    expect(registryOf(fs)).toBe(before);
    expect(exec.calls).toEqual([]);
  });

  test('isi kueri berubah (sidik berbeda) TIDAK diterima otomatis; tampil lama vs baru dan petunjuk --accept', async () => {
    const [itemKey, brandKey] = badKeys(SRC) as [string, string];
    const edited = `export const A = 'SELECT 2 FROM items WHERE id = ?';\n${BRAND_Q}\n`;
    const fs = setup(
      { [A]: edited },
      registryText({}, { ...exemptFor(A, itemKey), ...exemptFor(A, brandKey) }),
    );
    const before = registryOf(fs);
    const { code, out } = await run(['--update'], fs, {
      [`git show HEAD:${A}`]: { stdout: SRC },
    });
    expect(code).toBe(0);
    expect(registryOf(fs)).toBe(before);
    expect(out).toContain('TIDAK diterima otomatis');
    expect(out).toContain('lama   : SELECT 1 FROM items');
    expect(out).toContain('baru   : SELECT 2 FROM items');
    expect(out).toContain(`--update --accept "${A}#${itemKey}"`);
  });

  test('--accept menerima satu entri yang berubah isi; yang lain tetap', async () => {
    const [itemKey, brandKey] = badKeys(SRC) as [string, string];
    const edited = `export const A = 'SELECT 2 FROM items WHERE id = ?';\n${BRAND_Q}\n`;
    const fs = setup(
      { [A]: edited },
      registryText({}, { ...exemptFor(A, itemKey), ...exemptFor(A, brandKey) }),
    );
    const newKey = badKeys(edited)[0] as string;
    const { code } = await run(['--update', '--accept', `${A}#${itemKey}`], fs);
    expect(code).toBe(0);
    expect(Object.keys(dataOf(fs).exempt).sort()).toEqual(
      [`${A}#${newKey}`, `${A}#${brandKey}`].sort(),
    );
    expect((await run([], fs)).code).toBe(0);
  });

  test('--accept: kunci tak dikenal, entri yang bukan hasil edit, dan kandidat ganda ditolak', async () => {
    const [itemKey, brandKey] = badKeys(SRC) as [string, string];
    const fs = setup(
      { [A]: SRC },
      registryText({}, { ...exemptFor(A, itemKey), ...exemptFor(A, brandKey) }),
    );
    await expect(run(['--update', '--accept', 'tidak#ada'], fs)).rejects.toBeInstanceOf(CliError);

    const gone = `${A}#items@7#00000000`;
    const fs2 = setup(
      { [A]: SRC },
      registryText(
        {},
        { ...exemptFor(A, itemKey), ...exemptFor(A, brandKey), [gone]: GOOD_REASON },
      ),
    );
    await expect(run(['--update', '--accept', gone], fs2)).rejects.toThrow(
      'bukan kueri yang diedit',
    );

    // dua kueri baru ke tabel yang sama: kandidat ganda -> wajib menyebut pasangannya
    const twoNew =
      "export const A = 'SELECT 3 FROM items WHERE id = ?';\nexport const A2 = 'SELECT 4 FROM items WHERE id = ?';\n";
    const fs3 = setup(
      { [A]: twoNew },
      registryText({}, { [`${A}#items@1#00000000`]: GOOD_REASON }),
    );
    await expect(run(['--update', '--accept', `${A}#items@1#00000000`], fs3)).rejects.toThrow(
      '2 kandidat',
    );
    const [c1] = badKeys(twoNew) as [string];
    const accepted = await run(['--update', '--accept', `${A}#items@1#00000000=${c1}`], fs3);
    expect(accepted.code).toBe(0);
    expect(Object.keys(dataOf(fs3).exempt)).toEqual([`${A}#${c1}`]);
  });
});

describe('--prune', () => {
  test('membuang entri yang aman (hilang/tersaring), mempertahankan yang butuh keputusan, array kosong dihapus utuh', async () => {
    const [itemKey, brandKey] = badKeys(SRC) as [string, string];
    const gone = 'customers@7#00000000';
    const edited = "export const A = 'SELECT 2 FROM items WHERE id = ?';\n";
    const source = `${edited}${BRAND_Q}\n`;
    // berkas b/repo.ts tidak ada: entri PENDING-nya "file-missing" dan larik-nya kosong setelah dibuang
    const fs = setup(
      { [A]: source },
      registryText(
        {
          [A]: [brandKey, 'brands@8#11111111'],
          'server/src/modules/b/repo.ts': ['brands@9#22222222'],
        },
        { ...exemptFor(A, itemKey), [`${A}#${gone}`]: GOOD_REASON },
      ),
    );
    const { code, out } = await run(['--prune'], fs);
    expect(code).toBe(0);
    const data = dataOf(fs);
    // PENDING: kunci hilang dibuang, kunci valid tetap; berkas yang larik-nya kosong dihapus seluruhnya
    expect(data.pending).toEqual({ [A]: [brandKey] });
    // EXEMPT: entri yang hilang dibuang, entri yang kemungkinan diedit (item) dipertahankan
    expect(Object.keys(data.exempt)).toEqual([`${A}#${itemKey}`]);
    expect(out).toContain('TIDAK dibuang');
    const text = registryOf(fs);
    expect(text).toContain('// Kepala berkas uji');
    expect(text).toContain('/** Komentar blok EXEMPT. */');
  });

  test('--dry-run menampilkan yang akan dibuang tanpa menulis', async () => {
    const fs = setup(
      { [A]: SRC },
      registryText(
        {},
        {
          [`${A}#items@7#00000000`]: GOOD_REASON,
          ...exemptFor(A, badKeys(SRC)[0] as string),
          ...exemptFor(A, badKeys(SRC)[1] as string),
        },
      ),
    );
    const before = registryOf(fs);
    const { out, exec } = await run(['--prune', '--dry-run'], fs);
    expect(out).toContain('Akan membuang 1');
    expect(registryOf(fs)).toBe(before);
    expect(exec.calls).toEqual([]);
  });

  test('tak ada yang aman: tidak menulis apa pun', async () => {
    const [itemKey, brandKey] = badKeys(SRC) as [string, string];
    const fs = setup(
      { [A]: SRC },
      registryText({}, { ...exemptFor(A, itemKey), ...exemptFor(A, brandKey) }),
    );
    const { out, exec } = await run(['--prune'], fs);
    expect(out).toContain('Tidak ada entri basi yang aman dibuang');
    expect(exec.calls).toEqual([]);
  });
});

describe('--add', () => {
  test('menambah entri EXEMPT beralasan; pindai ulang lolos untuk kueri itu', async () => {
    const [itemKey] = badKeys(SRC) as [string];
    const fs = setup({ [A]: SRC }, registryText({}, {}));
    const { code, out } = await run(['--add', `${A}:1`, '--reason', GOOD_REASON], fs);
    expect(code).toBe(0);
    expect(out).toContain('Menambah 1 entri EXEMPT');
    expect(dataOf(fs).exempt).toEqual({ [`${A}#${itemKey}`]: GOOD_REASON });
    expect(registryOf(fs)).toContain('// Kepala berkas uji');
    // kueri brands (baris 2) masih pelanggaran
    const after = await run([], fs);
    expect(after.code).toBe(1);
    expect(after.out).toContain(`${A}:2`);
    expect(after.out).not.toContain(`${A}:1 `);
  });

  test('alasan dengan petik dan garis miring terbalik ditulis dengan benar', async () => {
    const reason =
      "Penampil rujukan: nama merk 'tetap' tampil di jalur C:\\data walau merk terhapus";
    const fs = setup({ [A]: SRC }, registryText({}, {}));
    await run(['--add', `${A}:1`, '--reason', reason], fs);
    expect(Object.values(dataOf(fs).exempt)).toEqual([reason]);
  });

  test('alasan umum, pendek, atau contoh isian ditolak sebelum menyentuh berkas', async () => {
    const fs = setup({ [A]: SRC }, registryText({}, {}));
    const before = registryOf(fs);
    for (const bad of [
      'sah',
      'tidak perlu',
      'terlalu pendek sekali',
      '<alasan spesifik kueri ini ya>',
      '...',
    ]) {
      await expect(run(['--add', `${A}:1`, '--reason', bad], fs)).rejects.toThrow('Alasan ditolak');
    }
    await expect(run(['--add', `${A}:1`], fs)).rejects.toBeInstanceOf(UsageError);
    await expect(run(['--add', A, '--reason', GOOD_REASON], fs)).rejects.toBeInstanceOf(UsageError);
    expect(registryOf(fs)).toBe(before);
  });

  test('baris dengan beberapa tabel butuh --table; satu tabel saja yang didaftarkan', async () => {
    const join = "export const J = 'SELECT 1 FROM items i JOIN brands b ON b.id = i.brand_id';\n";
    const fs = setup({ [A]: join }, registryText({}, {}));
    await expect(run(['--add', `${A}:1`, '--reason', GOOD_REASON], fs)).rejects.toThrow('--table');
    const { code } = await run(
      ['--add', `${A}:1`, '--reason', GOOD_REASON, '--table', 'brands'],
      fs,
    );
    expect(code).toBe(0);
    const keys = Object.keys(dataOf(fs).exempt);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toContain('#brands@1#');
    await expect(
      run(['--add', `${A}:1`, '--reason', GOOD_REASON, '--table', 'serials'], fs),
    ).rejects.toThrow('Tak ada rujukan ke tabel');
  });

  test('menolak yang sudah tersaring, sudah di PENDING, sudah di EXEMPT, atau baris tanpa rujukan', async () => {
    const fs = setup(
      { [A]: `${COMPLIANT}\n${SRC}` },
      registryText(
        { [A]: [badKeys(`${COMPLIANT}\n${SRC}`)[0] as string] },
        exemptFor(A, badKeys(`${COMPLIANT}\n${SRC}`)[1] as string),
      ),
    );
    // baris 1 = kueri patuh
    await expect(run(['--add', `${A}:1`, '--reason', GOOD_REASON], fs)).rejects.toThrow(
      'Tidak ada rujukan yang perlu didaftarkan',
    );
    // baris 2 = items di PENDING
    await expect(run(['--add', `${A}:2`, '--reason', GOOD_REASON], fs)).rejects.toThrow(
      'Tidak ada rujukan yang perlu didaftarkan',
    );
    // baris 3 = brands di EXEMPT
    await expect(run(['--add', `${A}:3`, '--reason', GOOD_REASON], fs)).rejects.toThrow(
      'Tidak ada rujukan yang perlu didaftarkan',
    );
    await expect(run(['--add', `${A}:99`, '--reason', GOOD_REASON], fs)).rejects.toThrow(
      'Tak ada rujukan tabel',
    );
  });

  test('berkas yang tidak dipindai ditolak dengan saran jalur mirip', async () => {
    const fs = setup({ [A]: SRC }, registryText({}, {}));
    await expect(
      run(['--add', 'modules/a/repo.ts:1', '--reason', GOOD_REASON], fs),
    ).rejects.toThrow('tidak dipindai');
  });
});

describe('--explain', () => {
  test('menjelaskan alias yang tersaring, alasan, status, dan cuplikan perbaikan siap salin', async () => {
    const source =
      "export const Q = 'SELECT 1 FROM items i LEFT JOIN brands b ON b.id = i.brand_id WHERE i.deleted_at = \\'\\'';\n";
    const fs = setup({ [A]: source }, registryText({}, {}));
    const { code, out } = await run(['--explain', `${A}:1`], fs);
    expect(code).toBe(0);
    expect(out).toContain('alias yang tersaring di literal ini: i');
    expect(out).toContain('FROM items (alias i) [baris 1]: TERSARING');
    expect(out).toContain('LEFT JOIN brands (alias b) [baris 1]: TIDAK TERSARING');
    expect(out).toContain('BELUM terdaftar');
    expect(out).toContain("AND ${liveWhere('b')}");
    expect(out).toContain('klausa ON');
    expect(out).toContain(`--add ${A}:1 --reason`);
  });

  test('menyebut status terdaftar beserta alasannya, dan tanpa nomor baris menjelaskan semua kueri tak tersaring', async () => {
    const [itemKey, brandKey] = badKeys(SRC) as [string, string];
    const fs = setup({ [A]: SRC }, registryText({ [A]: [brandKey] }, exemptFor(A, itemKey)));
    const { out } = await run(['--explain', A], fs);
    expect(out).toContain(`terdaftar di EXEMPT: ${GOOD_REASON}`);
    expect(out).toContain('terdaftar di PENDING');
  });

  test('berkas tak dikenal dan baris tanpa rujukan memberi petunjuk', async () => {
    const fs = setup({ [A]: SRC }, registryText({}, {}));
    await expect(run(['--explain', 'server/src/nope.ts'], fs)).rejects.toThrow('tidak dipindai');
    await expect(run(['--explain', `${A}:50`], fs)).rejects.toThrow('Tak ada rujukan');
  });
});

describe('penyuntingan teks registri', () => {
  const text = `// kepala
export const SOFT_DELETE_PENDING: Record<string, readonly string[]> = {
  'a.ts': ['items@1#aaaaaaaa', 'items@2#bbbbbbbb', 'items@3#cccccccc'],
  'b.ts': [
    'brands@1#dddddddd',
  ],
};
export const SOFT_DELETE_EXEMPT: Record<string, string> = {
  'a.ts#items@1#aaaaaaaa': 'alasan satu',
  "b.ts#brands@1#dddddddd":
    "alasan dengan 'petik' di dalamnya",
};
`;

  test('format kutip tunggal dan ganda, serta escape, dibaca benar', () => {
    const parsed = parseRegistryText(text);
    expect(registryData(parsed)).toEqual({
      pending: {
        'a.ts': ['items@1#aaaaaaaa', 'items@2#bbbbbbbb', 'items@3#cccccccc'],
        'b.ts': ['brands@1#dddddddd'],
      },
      exempt: {
        'a.ts#items@1#aaaaaaaa': 'alasan satu',
        'b.ts#brands@1#dddddddd': "alasan dengan 'petik' di dalamnya",
      },
    });
    expect(
      parseRegistryText(
        "export const SOFT_DELETE_PENDING = {};\nexport const SOFT_DELETE_EXEMPT = { 'k': 'a\\'b\\\\c' };",
      ).exempt[0]?.reason.value,
    ).toBe("a'b\\c");
  });

  test('menghapus butir di larik satu baris (tengah dan terakhir) dan larik kosong dibuang seluruhnya', () => {
    const parsed = parseRegistryText(text);
    const edits = planRemoval(text, parsed, [
      { source: 'pending', file: 'a.ts', key: 'items@2#bbbbbbbb' },
      { source: 'pending', file: 'a.ts', key: 'items@3#cccccccc' },
      { source: 'pending', file: 'b.ts', key: 'brands@1#dddddddd' },
      { source: 'exempt', file: 'b.ts', key: 'brands@1#dddddddd' },
    ]);
    const next = applyEdits(text, edits);
    expect(registryData(parseRegistryText(next))).toEqual({
      pending: { 'a.ts': ['items@1#aaaaaaaa'] },
      exempt: { 'a.ts#items@1#aaaaaaaa': 'alasan satu' },
    });
    expect(next).toContain('// kepala');
    expect(next).not.toContain('b.ts');
  });

  test('menghapus semua butir satu larik = entri berkas dibuang; entri yang tidak ada = galat', () => {
    const parsed = parseRegistryText(text);
    const edits = planRemoval(text, parsed, [
      { source: 'pending', file: 'a.ts', key: 'items@1#aaaaaaaa' },
      { source: 'pending', file: 'a.ts', key: 'items@2#bbbbbbbb' },
      { source: 'pending', file: 'a.ts', key: 'items@3#cccccccc' },
    ]);
    expect(Object.keys(registryData(parseRegistryText(applyEdits(text, edits))).pending)).toEqual([
      'b.ts',
    ]);
    expect(() =>
      planRemoval(text, parsed, [{ source: 'exempt', file: 'x.ts', key: 'items@1#aaaaaaaa' }]),
    ).toThrow(CliError);
  });

  test('penambahan EXEMPT di akhir objek mempertahankan akhir baris CRLF', () => {
    const crlf = text.replaceAll('\n', '\r\n');
    const parsed = parseRegistryText(crlf);
    const next = applyEdits(crlf, [
      planExemptAddition(crlf, parsed, 'c.ts#items@1#eeeeeeee', "alasan 'c'"),
    ]);
    expect(registryData(parseRegistryText(next)).exempt['c.ts#items@1#eeeeeeee']).toBe(
      "alasan 'c'",
    );
    expect(next.replaceAll('\r\n', '')).not.toContain('\n');
  });

  test('bentuk yang tidak dikenal ditolak dengan CliError, bukan ditebak', () => {
    expect(() => parseRegistryText('export const SOFT_DELETE_PENDING = {};')).toThrow(
      'SOFT_DELETE_EXEMPT',
    );
    expect(() =>
      parseRegistryText(
        'export const SOFT_DELETE_PENDING = {};\nexport const SOFT_DELETE_EXEMPT = { a: `x` };',
      ),
    ).toThrow(CliError);
    expect(() =>
      parseRegistryText(
        "export const SOFT_DELETE_PENDING = {};\nexport const SOFT_DELETE_EXEMPT = { 'a': 'x' + 'y' };",
      ),
    ).toThrow('penyambungan');
  });

  test('quoteString meloloskan petik dan garis miring terbalik', () => {
    expect(quoteString("a'b\\c")).toBe("'a\\'b\\\\c'");
  });
});

describe('pembantu', () => {
  test('parseTarget memecah berkas:baris dan menyeragamkan jalur', () => {
    expect(parseTarget('server\\src\\a.ts:12')).toEqual({ file: 'server/src/a.ts', line: 12 });
    expect(parseTarget('./server/src/a.ts')).toEqual({ file: 'server/src/a.ts', line: null });
  });

  test('reasonProblem menolak alasan umum dan menerima alasan spesifik', () => {
    expect(reasonProblem(GOOD_REASON)).toBeNull();
    expect(reasonProblem('Sah.')).toContain('terlalu umum');
    expect(reasonProblem('terlalu pendek')).toContain('terlalu pendek');
    expect(reasonProblem('a\nb')).toContain('satu baris');
  });
});
