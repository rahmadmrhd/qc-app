// Penamaan berkas migrasi: format lama `NNNN_nama.sql` (BEKU) dan baru `YYYYMMDDHHMMSS_nama.sql` (rancangan
// docs/superpowers/specs/2026-12-03-dev-tooling-cli-design.md). Tes ini TANPA basis data: aturan nama (fungsi murni),
// pemuat migrator dengan folder sementara, urutan terapan lewat Db palsu, isi folder `server/migrations`, dan PARITAS pola
// di empat tempat (migrator, `deploy-tag-check.ts`, `deploy/deploy.sh`, `.github/workflows/deploy-tag.yml`).
import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applyMigrations,
  loadMigrations,
  MIGRATION_FILE_PATTERN,
} from '../server/src/core/migrate';
import {
  formatMigrationStamp,
  isLegacyMigrationName,
  isTimestampMigrationName,
  isValidMigrationStamp,
  MIGRATION_NAME_PATTERN,
  migrationNameProblem,
  migrationStampOf,
  newestMigrationStamp,
} from '../server/src/core/migration-names';
import { removeTempDirSync } from '../server/test-support/safe-rm';
import { checkDowngrade } from './deploy-tag-check';
import { hasContractMarker, isDestructive } from './migration-contract';

const ROOT = join(import.meta.dir, '..');
const MIGRATIONS_DIR = join(ROOT, 'server', 'migrations');

/**
 * Format lama dibekukan: daftar ini = semua migrasi `NNNN_nama.sql` yang ada saat penamaan berstempel waktu masuk
 * (termasuk `0051_country_lock_fase_1b.sql` yang sudah ada di `dev`). Migrasi BARU wajib `YYYYMMDDHHMMSS_nama.sql`
 * (`bun run qc make:migration`); cabang yang masih membuat `0052_x.sql` gagal di sini dan harus mengganti namanya.
 * JANGAN menambah entri ke daftar ini dan JANGAN mengganti nama berkas lama (nama tercatat di `schema_migrations`).
 */
const LEGACY_MIGRATIONS: readonly string[] = [
  '0001_baseline.sql',
  '0002_hapus_sync_rev.sql',
  '0003_hapus_external_id.sql',
  '0004_business_units.sql',
  '0005_stiker.sql',
  '0006_pustaka_gambar_stiker.sql',
  '0007_instruksi_stiker_item.sql',
  '0008_manual_book_4a.sql',
  '0009_postel_4b.sql',
  '0010_postel_kunci_asing.sql',
  '0011_postel_stiker_per_catatan.sql',
  '0012_serial_number.sql',
  '0013_notifikasi.sql',
  '0014_push_notifikasi.sql',
  '0015_serial_cases.sql',
  '0016_panduan_interaktif.sql',
  '0017_laporan_rusak.sql',
  '0018_client_id_serah_terima.sql',
  '0019_bukti_foto_qc.sql',
  '0020_notifikasi_serial.sql',
  '0021_indeks_notifikasi_serial.sql',
  '0022_push_perangkat_senyap.sql',
  '0023_firmware_item.sql',
  '0024_item_wajib_foto.sql',
  '0025_nomor_laporan_baru.sql',
  '0026_serial_unik_sistem.sql',
  '0027_soft_delete.sql',
  '0028_audit_target_id.sql',
  '0029_klien_id_entri_stok.sql',
  '0030_soft_delete_contract.sql',
  '0031_audit_target_id_index.sql',
  '0032_dashboard.sql',
  '0032_indeks_kinerja.sql',
  '0033_dashboard_share_visits.sql',
  '0034_serial_daftar_indeks.sql',
  '0035_dashboard_reports.sql',
  '0036_buang_indeks_serials_created_id.sql',
  '0037_dashboard_share_expiry_index.sql',
  '0038_dashboard_report_cc_bcc.sql',
  '0039_serial_created_by_index.sql',
  '0040_serial_keluar_gudang.sql',
  '0041_serial_ready_wh.sql',
  '0042_serial_wh_nomor_riwayat.sql',
  '0043_stok_ready_kardus.sql',
  '0044_wh_penjualan_tanpa_so.sql',
  '0045_indeks_kandidat_task_gudang.sql',
  '0046_country_lock_bundel.sql',
  '0047_wh_catatan.sql',
  '0048_sticker_type_all_items.sql',
  '0049_instruksi_stiker_rotasi.sql',
  '0050_instruksi_stiker_multi_bu.sql',
  '0051_country_lock_fase_1b.sql',
];

/** Stempel paling awal yang wajar untuk migrasi berformat baru (tanggal perubahan ini). */
const EARLIEST_STAMP = '20261203000000';

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'qc-migr-names-'));
}

describe('aturan nama migrasi', () => {
  test('format lama dan baru sah; nama lain ditolak', () => {
    for (const name of [
      '0001_baseline.sql',
      '0051_country_lock_fase_1b.sql',
      '20261203141530_tambah_kolom_catatan.sql',
      '20261203141530_a.sql',
    ]) {
      expect(MIGRATION_NAME_PATTERN.test(name), name).toBe(true);
      expect(migrationNameProblem(name), name).toBeNull();
    }
    for (const bad of [
      '001_a.sql', // 3 digit
      '00001_a.sql', // 5 digit
      '2026120314153_a.sql', // 13 digit
      '202612031415300_a.sql', // 15 digit
      '0001_A.sql', // huruf besar
      '20261203141530_Tambah.sql',
      '20261203141530-tambah.sql', // tanda hubung di pemisah
      '20261203141530_tambah-kolom.sql', // tanda hubung di nama
      '20261203141530_tambah.SQL',
      '20261203141530_tambah.sql;id',
      '20261203141530_.sql', // nama kosong
      '20261203141530.sql',
      'x.sql',
      '../0001_a.sql',
      '20261203141530_a.sql\n',
    ]) {
      expect(MIGRATION_NAME_PATTERN.test(bad), JSON.stringify(bad)).toBe(false);
      expect(migrationNameProblem(bad), JSON.stringify(bad)).toContain('tidak sah');
    }
  });

  test('pesan galat menyebut nama berkas dan kedua format yang boleh', () => {
    const message = migrationNameProblem('2026-12-03_a.sql') ?? '';
    expect(message).toContain('2026-12-03_a.sql');
    expect(message).toContain('NNNN_nama.sql');
    expect(message).toContain('YYYYMMDDHHMMSS_nama.sql');
  });

  test('stempel harus tanggal dan jam UTC yang nyata', () => {
    expect(isValidMigrationStamp('20261203141530')).toBe(true);
    expect(isValidMigrationStamp('20240229235959')).toBe(true); // tahun kabisat
    expect(isValidMigrationStamp('20261231235959')).toBe(true);
    for (const bad of [
      '20261303141530', // bulan 13
      '20261232141530', // tanggal 32
      '20260230141530', // 30 Februari
      '20250229141530', // 29 Februari bukan tahun kabisat
      '20261203241530', // jam 24
      '20261203146030', // menit 60
      '20261203141560', // detik 60
      '00000000000000',
      '2026120314153', // bukan 14 digit
    ]) {
      expect(isValidMigrationStamp(bad), bad).toBe(false);
    }
    const message = migrationNameProblem('20261303141530_a.sql') ?? '';
    expect(message).toContain('20261303141530_a.sql');
    expect(message).toContain('tanggal');
  });

  test('pembeda format dan pembaca stempel', () => {
    expect(isLegacyMigrationName('0001_baseline.sql')).toBe(true);
    expect(isLegacyMigrationName('20261203141530_a.sql')).toBe(false);
    expect(isTimestampMigrationName('20261203141530_a.sql')).toBe(true);
    expect(isTimestampMigrationName('0001_baseline.sql')).toBe(false);
    expect(migrationStampOf('20261203141530_a.sql')).toBe('20261203141530');
    expect(migrationStampOf('0001_baseline.sql')).toBeNull();
    expect(
      newestMigrationStamp([
        '0050_x.sql',
        '20261203141530_a.sql',
        '20270101000000_b.sql',
        '20261231000000_c.sql',
      ]),
    ).toBe('20270101000000');
    expect(newestMigrationStamp(['0050_x.sql'])).toBeNull();
  });

  test('formatMigrationStamp: UTC, 14 digit rapat, diisi nol di depan', () => {
    expect(formatMigrationStamp(new Date(Date.UTC(2026, 11, 3, 14, 15, 30)))).toBe(
      '20261203141530',
    );
    expect(formatMigrationStamp(new Date(Date.UTC(2027, 0, 5, 1, 2, 3)))).toBe('20270105010203');
    // 3 Des 2026 07:00 WIB = 00:00 UTC: stempel mengikuti UTC, bukan zona mesin.
    expect(formatMigrationStamp(new Date('2026-12-03T07:00:00+07:00'))).toBe('20261203000000');
    expect(isValidMigrationStamp(formatMigrationStamp(new Date()))).toBe(true);
  });

  test('urutan byte: semua nama lama mendahului semua nama baru, nama baru urut menurut waktu', () => {
    const names = [
      '20261204090000_b.sql',
      '0051_country_lock_fase_1b.sql',
      '20261203235959_a.sql',
      '0001_baseline.sql',
      '0032_indeks_kinerja.sql',
      '0032_dashboard.sql',
    ].sort();
    expect(names).toEqual([
      '0001_baseline.sql',
      '0032_dashboard.sql',
      '0032_indeks_kinerja.sql',
      '0051_country_lock_fase_1b.sql',
      '20261203235959_a.sql',
      '20261204090000_b.sql',
    ]);
  });
});

describe('loadMigrations (nama campuran lama + baru)', () => {
  test('MIGRATION_FILE_PATTERN yang diekspor migrator = pola bersama', () => {
    expect(MIGRATION_FILE_PATTERN).toBe(MIGRATION_NAME_PATTERN);
  });

  test('membaca keduanya, urut nama; berkas bukan .sql diabaikan', async () => {
    const dir = tempDir();
    try {
      for (const [name, sql] of [
        ['20261204090000_kedua.sql', 'SELECT 3;'],
        ['0002_b.sql', 'SELECT 2;'],
        ['20261203141530_pertama.sql', 'SELECT 3;'],
        ['0001_a.sql', 'SELECT 1;'],
        ['.gitkeep', ''],
        ['README.md', '# catatan'],
      ] as const) {
        writeFileSync(join(dir, name), sql);
      }
      expect((await loadMigrations(dir)).map((m) => m.name)).toEqual([
        '0001_a.sql',
        '0002_b.sql',
        '20261203141530_pertama.sql',
        '20261204090000_kedua.sql',
      ]);
    } finally {
      removeTempDirSync(dir);
    }
  });

  test('nama .sql yang tidak sah menolak pemuatan dengan pesan yang menyebut namanya (bukan dilewati diam-diam)', async () => {
    for (const bad of [
      '2026120314153_a.sql', // 13 digit
      '20261203141530_Tambah.sql', // huruf besar
      '20261303141530_a.sql', // bulan 13
      '20260230141530_a.sql', // 30 Februari
      '001_a.sql',
      'baseline.sql',
      '0001_a.SQL',
    ]) {
      const dir = tempDir();
      try {
        writeFileSync(join(dir, '0001_ok.sql'), 'SELECT 1;');
        writeFileSync(join(dir, bad), 'SELECT 2;');
        await expect(loadMigrations(dir), bad).rejects.toThrow(bad);
      } finally {
        removeTempDirSync(dir);
      }
    }
  });

  test('folder kosong menghasilkan daftar kosong', async () => {
    const dir = tempDir();
    try {
      mkdirSync(join(dir, 'sub'));
      expect(await loadMigrations(dir)).toEqual([]);
    } finally {
      removeTempDirSync(dir);
    }
  });
});

/** Db palsu sekecil kebutuhan `applyMigrations`: tabel `schema_migrations` dalam memori + jejak SQL yang dijalankan. */
function fakeDb(recorded: string[]) {
  const executed: string[] = [];
  const db = {
    prepare(sql: string) {
      let bound: unknown[] = [];
      const statement = {
        bind(...args: unknown[]) {
          bound = args;
          return statement;
        },
        async run() {
          if (sql.startsWith('INSERT INTO schema_migrations')) recorded.push(String(bound[0]));
          return { success: true, meta: {} };
        },
        async all() {
          return { results: recorded.map((name) => ({ name })) };
        },
      };
      return statement;
    },
    async exec(sql: string) {
      executed.push(sql);
    },
  };
  return { db: db as unknown as Parameters<typeof applyMigrations>[0], executed };
}

describe('applyMigrations: urutan dan migrasi bertanggal lebih awal yang muncul belakangan', () => {
  test('campuran lama + baru diterapkan menurut urutan nama dan tiap nama dicatat sekali', async () => {
    const recorded: string[] = [];
    const { db, executed } = fakeDb(recorded);
    const list = [
      { name: '0001_a.sql', sql: 'A' },
      { name: '0002_b.sql', sql: 'B' },
      { name: '20261203141530_c.sql', sql: 'C' },
      { name: '20261204090000_d.sql', sql: 'D' },
    ];
    expect(await applyMigrations(db, list)).toEqual(list.map((m) => m.name));
    expect(executed).toEqual(['A', 'B', 'C', 'D']);
    expect(await applyMigrations(db, list)).toEqual([]);
    expect(executed).toEqual(['A', 'B', 'C', 'D']);
  });

  test('migrasi bertanggal lebih awal yang di-merge belakangan tetap diterapkan (tidak ada yang terlewat)', async () => {
    // Lingkungan sudah menerapkan T2 (cabang B yang di-merge lebih dulu).
    const recorded = ['0001_a.sql', '20261204090000_cabang_b.sql'];
    const { db, executed } = fakeDb(recorded);
    // Cabang A dibuat lebih awal (T1 < T2) tetapi baru di-merge sekarang.
    const list = [
      { name: '0001_a.sql', sql: 'A' },
      { name: '20261203141530_cabang_a.sql', sql: 'T1' },
      { name: '20261204090000_cabang_b.sql', sql: 'T2' },
    ];
    expect(await applyMigrations(db, list)).toEqual(['20261203141530_cabang_a.sql']);
    expect(executed).toEqual(['T1']);
    expect(recorded).toContain('20261203141530_cabang_a.sql');
  });

  test('di basis data kosong urutannya menurut nama (T1 sebelum T2)', async () => {
    const { db, executed } = fakeDb([]);
    const list = [
      { name: '20261203141530_cabang_a.sql', sql: 'T1' },
      { name: '20261204090000_cabang_b.sql', sql: 'T2' },
    ];
    await applyMigrations(db, list);
    expect(executed).toEqual(['T1', 'T2']);
  });
});

describe('server/migrations: kebijakan penamaan yang ditegakkan CI', () => {
  const files = readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql'));

  test('setiap berkas .sql bernama sah (bentuk dan, untuk format baru, tanggal nyata)', () => {
    const problems = files
      .map((name) => migrationNameProblem(name))
      .filter((problem): problem is string => problem !== null);
    expect(problems).toEqual([]);
  });

  test('format lama beku: setiap NNNN_nama.sql harus termasuk daftar LEGACY (migrasi baru wajib berstempel waktu)', () => {
    const unknown = files.filter(
      (name) => isLegacyMigrationName(name) && !LEGACY_MIGRATIONS.includes(name),
    );
    expect(
      unknown,
      `Migrasi baru wajib YYYYMMDDHHMMSS_nama.sql: ganti nama (mis. dengan bun run qc make:migration). Berkas: ${unknown.join(', ')}`,
    ).toEqual([]);
  });

  test('daftar LEGACY sendiri terbentuk benar dan tanpa duplikat', () => {
    expect(LEGACY_MIGRATIONS.every((name) => isLegacyMigrationName(name))).toBe(true);
    expect(new Set(LEGACY_MIGRATIONS).size).toBe(LEGACY_MIGRATIONS.length);
    expect(LEGACY_MIGRATIONS).toEqual([...LEGACY_MIGRATIONS].sort());
    // Dua 0032 (dua cabang paralel) adalah alasan penamaan berstempel waktu; keduanya tetap sah.
    expect(LEGACY_MIGRATIONS.filter((name) => name.startsWith('0032_')).length).toBe(2);
  });

  test(`stempel format baru tidak lebih awal dari ${EARLIEST_STAMP}`, () => {
    const early = files.filter((name) => {
      const stamp = migrationStampOf(name);
      return stamp !== null && stamp < EARLIEST_STAMP;
    });
    expect(early).toEqual([]);
  });
});

describe('PARITAS pola nama migrasi di semua tempat yang memeriksanya', () => {
  // Bentuk ERE bash dari pola JS: \d -> [0-9], (?: -> (. `\.` (dot ter-escape) sudah sama di JS dan ERE bash,
  // jadi tanpa transformasi tambahan.
  const toBash = (source: string) => source.replace(/\\d/g, '[0-9]').replace(/\(\?:/g, '(');
  const EXPECTED_BASH = toBash(MIGRATION_NAME_PATTERN.source);

  /** Semua pola `=~ ^...\.sql$` di sebuah berkas (pagar nama migrasi di skrip bash). */
  const bashPatterns = (relative: string) =>
    [...readFileSync(join(ROOT, relative), 'utf8').matchAll(/=~\s+(\^\S*\\\.sql\$)/g)].map(
      (match) => match[1],
    );

  test('deploy/deploy.sh (schema_guard) memakai pola yang sama dengan migrator', () => {
    expect(bashPatterns('deploy/deploy.sh')).toEqual([EXPECTED_BASH]);
  });

  test('.github/workflows/deploy-tag.yml memakai pola yang sama dengan migrator', () => {
    expect(bashPatterns('.github/workflows/deploy-tag.yml')).toEqual([EXPECTED_BASH]);
  });

  test('bentuk bash menerima dan menolak nama yang sama dengan pola JS', () => {
    const bash = new RegExp(EXPECTED_BASH);
    for (const name of [
      '0001_a.sql',
      '20261203141530_a.sql',
      '2026120314153_a.sql',
      '202612031415300_a.sql',
      '0001_A.sql',
      '20261203141530_a.sql;id',
      'x.sql',
    ]) {
      expect(bash.test(name), name).toBe(MIGRATION_NAME_PATTERN.test(name));
    }
  });

  test('tidak ada sisa pola lama 4 digit saja di tempat-tempat itu', () => {
    for (const relative of [
      'deploy/deploy.sh',
      '.github/workflows/deploy-tag.yml',
      'scripts/deploy-tag-check.ts',
      'server/src/core/migrate.ts',
    ]) {
      expect(readFileSync(join(ROOT, relative), 'utf8'), relative).not.toMatch(
        /\^\[0-9\]\{4\}_|\^\\d\{4\}_/,
      );
    }
  });

  test('checkDowngrade (pagar CI) memakai pola yang sama: format baru sah, bentuk salah ditolak', () => {
    const OLD = '0001_baseline.sql';
    const NEW = '20261203141530_tambah_x.sql';
    const allowed = checkDowngrade({
      applied: [OLD, NEW],
      target: [OLD],
      firstLines: { [NEW]: '-- tambah x' },
      allow: true,
    });
    expect(allowed.ok).toBe(true);
    expect(allowed.skipped).toEqual([NEW]);
    for (const bad of [
      '2026120314153_a.sql',
      '202612031415300_a.sql',
      '20261203141530_A.sql',
      '20261203141530_a.sql;id',
    ]) {
      expect(
        checkDowngrade({
          applied: [OLD, bad],
          target: [OLD],
          firstLines: { [bad]: '-- biasa' },
          allow: true,
        }).ok,
        bad,
      ).toBe(false);
    }
  });
});

describe('penanda -- qc:contract pada nama berformat baru', () => {
  test('hasContractMarker dan isDestructive tidak bergantung pada nama (isi saja)', () => {
    expect(hasContractMarker('-- qc:contract\nALTER TABLE a DROP COLUMN b;\n')).toBe(true);
    expect(isDestructive('ALTER TABLE a DROP COLUMN b;')).toBe(true);
    expect(hasContractMarker('-- komentar\nALTER TABLE a ADD COLUMN IF NOT EXISTS b INT;')).toBe(
      false,
    );
  });

  test('downgrade yang melewati migrasi berformat baru berpenanda contract ditolak walau berizin', () => {
    const NEW = '20261203141530_buang_x.sql';
    const result = checkDowngrade({
      applied: ['0001_baseline.sql', NEW],
      target: ['0001_baseline.sql'],
      firstLines: { [NEW]: '-- qc:contract' },
      allow: true,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain(NEW);
  });

  test('tanpa kata izin, downgrade melewati migrasi berformat baru ditolak; tanpa baris pertama dianggap contract', () => {
    const NEW = '20261203141530_tambah_x.sql';
    const base = { applied: ['0001_baseline.sql', NEW], target: ['0001_baseline.sql'] };
    expect(checkDowngrade({ ...base, firstLines: { [NEW]: '-- biasa' }, allow: false }).ok).toBe(
      false,
    );
    expect(checkDowngrade({ ...base, firstLines: {}, allow: true }).ok).toBe(false);
  });
});
