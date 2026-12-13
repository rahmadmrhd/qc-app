// Tes generator make:migration dan make:changelog. Hasilnya harus lolos aturan repo: nama migrasi (migrator), penanda
// contract (scripts/migration-contract.ts), dan validasi fragmen changelog (scripts/changelog.ts).
import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadMigrations, MIGRATION_FILE_PATTERN } from '../../server/src/core/migrate';
import { migrationNameProblem } from '../../server/src/core/migration-names';
import { removeTempDirSync } from '../../server/test-support/safe-rm';
import { FRAGMENT_NAME_PATTERN, parseFragment } from '../changelog';
import { requiredComponents } from '../changelog-check';
import { hasContractMarker, isDestructive } from '../migration-contract';
import makeChangelog, { slugFromMessage, wibDateStamp } from './commands/make-changelog';
import makeMigration, { CONTRACT_TEMPLATE, EXPAND_TEMPLATE } from './commands/make-migration';
import { realFs } from './lib/files';
import { at, memoryFs, testContext } from './lib/testing';
import { UsageError } from './lib/types';

const MIGRATIONS = 'server/migrations';

function newFiles(fs: ReturnType<typeof memoryFs>): Array<[string, string]> {
  return [...fs.files.entries()];
}

describe('make:migration', () => {
  const run = async (argv: string[], files: Record<string, string> = {}, now?: string) => {
    const fs = memoryFs(files);
    const t = testContext(makeMigration, argv, {
      fs,
      ...(now !== undefined ? { now: () => new Date(now) } : {}),
    });
    const code = await makeMigration.run(t.ctx);
    return { ...t, fs, code };
  };

  test('membuat YYYYMMDDHHMMSS_nama_snake.sql dengan waktu UTC dari jam yang disuntik', async () => {
    const { fs, code, stdout } = await run(['tambahKolomCatatan']);
    expect(code).toBe(0);
    const [[path, content]] = newFiles(fs) as [[string, string]];
    expect(path).toBe(at(`${MIGRATIONS}/20261203141530_tambah_kolom_catatan.sql`));
    expect(content).toBe(EXPAND_TEMPLATE);
    expect(stdout()).toContain('20261203141530_tambah_kolom_catatan.sql');
  });

  test('nama berkas lolos migrator, nama bukan penanda contract, dan templat bukan destruktif', async () => {
    const { fs } = await run(['tambah_x']);
    const [[path, content]] = newFiles(fs) as [[string, string]];
    const name = path.split('/').pop() as string;
    expect(MIGRATION_FILE_PATTERN.test(name)).toBe(true);
    expect(migrationNameProblem(name)).toBeNull();
    expect(hasContractMarker(content)).toBe(false);
    expect(isDestructive(content)).toBe(false);
    expect(content.endsWith('\n')).toBe(true);
    expect(content).not.toContain('\r');
  });

  test('templat expand: komentar hanya di baris sendiri dan ada satu pernyataan SQL penampung', () => {
    const statements = EXPAND_TEMPLATE.split('\n').filter(
      (line) => line.trim() !== '' && !line.startsWith('--'),
    );
    expect(statements).toEqual(['SELECT 1;']);
  });

  test('stempel yang sudah dipakai berkas lain dinaikkan satu detik sampai unik', async () => {
    const { fs } = await run(['x'], {
      [at(`${MIGRATIONS}/20261203141530_a.sql`)]: 'SELECT 1;',
      [at(`${MIGRATIONS}/20261203141531_b.sql`)]: 'SELECT 1;',
      [at(`${MIGRATIONS}/0050_lama.sql`)]: 'SELECT 1;',
    });
    expect(fs.files.has(at(`${MIGRATIONS}/20261203141532_x.sql`))).toBe(true);
  });

  test('stempel naik melewati batas menit/jam dengan benar', async () => {
    const { fs } = await run(
      ['x'],
      { [at(`${MIGRATIONS}/20261203235959_a.sql`)]: 'SELECT 1;' },
      '2026-12-03T23:59:59Z',
    );
    expect(fs.files.has(at(`${MIGRATIONS}/20261204000000_x.sql`))).toBe(true);
  });

  test('milidetik dibuang dari stempel', async () => {
    const { fs } = await run(['x'], {}, '2026-12-03T14:15:30.999Z');
    expect(fs.files.has(at(`${MIGRATIONS}/20261203141530_x.sql`))).toBe(true);
  });

  test('--contract: baris pertama persis "-- qc:contract", kerangka belum destruktif (pagar disengaja)', async () => {
    const { fs, stdout } = await run(['buang_x', '--contract']);
    const [[, content]] = newFiles(fs) as [[string, string]];
    expect(content).toBe(CONTRACT_TEMPLATE);
    expect(content.split('\n')[0]).toBe('-- qc:contract');
    expect(hasContractMarker(content)).toBe(true);
    // Penanda tanpa pernyataan destruktif = gagal di scripts/migration-contract.test.ts sampai developer mengisinya.
    expect(isDestructive(content)).toBe(false);
    // Setelah diisi, lolos dua arah (berpenanda DAN destruktif).
    const filled = content.replace(
      'SELECT 1;',
      'ALTER TABLE items DROP COLUMN IF EXISTS kolom_lama;',
    );
    expect(hasContractMarker(filled)).toBe(true);
    expect(isDestructive(filled)).toBe(true);
    expect(stdout()).toContain('scripts/migration-contract.test.ts gagal');
    expect(stdout()).toContain('rollback ke image lama tidak aman');
  });

  test('--dry-run tidak menulis apa pun', async () => {
    const { fs, stdout, code } = await run(['x', '--dry-run']);
    expect(code).toBe(0);
    expect(fs.writes).toEqual([]);
    expect(stdout()).toContain('akan dibuat');
  });

  test('nama tidak sah ditolak (jalur berbahaya, kosong, terlalu panjang)', async () => {
    for (const bad of ['../x', 'a/b', 'a b', '', 'a'.repeat(81)]) {
      await expect(run([bad]), JSON.stringify(bad)).rejects.toThrow(UsageError);
    }
    const t = testContext(makeMigration, []);
    await expect(Promise.resolve().then(() => makeMigration.run(t.ctx))).rejects.toThrow(
      'wajib diisi',
    );
    const extra = testContext(makeMigration, ['a', 'b']);
    await expect(Promise.resolve().then(() => makeMigration.run(extra.ctx))).rejects.toThrow(
      'berlebih',
    );
  });

  test('memperingatkan bila ada migrasi bertanda waktu lebih baru, atau nama yang sama', async () => {
    const { stdout } = await run(['x'], {
      [at(`${MIGRATIONS}/20270101000000_x.sql`)]: 'SELECT 1;',
    });
    expect(stdout()).toContain('bertanda waktu lebih baru');
    expect(stdout()).toContain('Sudah ada migrasi lain bernama "x"');
  });

  test('mengingatkan langkah lanjutan (RESET_TABLES, soft delete, changelog)', async () => {
    const { stdout } = await run(['x']);
    expect(stdout()).toContain('RESET_TABLES');
    expect(stdout()).not.toContain('EXPECTED_TABLES');
    expect(stdout()).toContain('SOFT_DELETE_TABLES');
    expect(stdout()).toContain('make:changelog server');
  });

  test('integrasi (disk sementara): migrator memuat hasilnya setelah migrasi lama, tanpa dilewati diam-diam', async () => {
    const root = mkdtempSync(join(tmpdir(), 'qc-cli-mig-'));
    try {
      const dir = join(root, 'server', 'migrations');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, '0001_baseline.sql'), 'SELECT 1;\n');
      writeFileSync(join(dir, '0051_terakhir.sql'), 'SELECT 1;\n');
      const t = testContext(makeMigration, ['tambah_kolom'], { fs: realFs(), root });
      expect(await makeMigration.run(t.ctx)).toBe(0);
      const files = readdirSync(dir).sort();
      expect(files).toHaveLength(3);
      const loaded = (await loadMigrations(dir)).map((migration) => migration.name);
      expect(loaded).toEqual(files);
      expect(loaded[2]).toBe('20261203141530_tambah_kolom.sql');
      const text = readFileSync(join(dir, '20261203141530_tambah_kolom.sql'), 'utf8');
      expect(text).toBe(EXPAND_TEMPLATE);
    } finally {
      removeTempDirSync(root);
    }
  });
});

describe('make:changelog', () => {
  const run = async (argv: string[], files: Record<string, string> = {}, now?: string) => {
    const fs = memoryFs(files);
    const t = testContext(makeChangelog, argv, {
      fs,
      ...(now !== undefined ? { now: () => new Date(now) } : {}),
    });
    const code = await makeChangelog.run(t.ctx);
    return { ...t, fs, code };
  };

  test('menulis fragmen server yang lolos parseFragment', async () => {
    const { fs, code } = await run(['server', '-m', 'feat(item): tambah filter merk']);
    expect(code).toBe(0);
    const [[path, content]] = newFiles(fs) as [[string, string]];
    expect(path).toBe(at('server/changelog.d/20261203-tambah-filter-merk.md'));
    expect(content).toBe('feat(item): tambah filter merk\n');
    const name = path.split('/').pop() as string;
    expect(FRAGMENT_NAME_PATTERN.test(name)).toBe(true);
    expect(parseFragment(name, content).entries).toEqual([
      { kind: 'ditambah', area: 'item', text: 'tambah filter merk' },
    ]);
  });

  test('both menulis server dan desktop dengan isi yang sama', async () => {
    const { fs } = await run(['both', '-m', 'fix(serial): perbaiki stok', '-m', 'chore: rapikan']);
    expect([...fs.files.keys()].sort()).toEqual([
      at('desktop/changelog.d/20261203-perbaiki-stok.md'),
      at('server/changelog.d/20261203-perbaiki-stok.md'),
    ]);
    expect(fs.files.get(at('server/changelog.d/20261203-perbaiki-stok.md'))).toBe(
      'fix(serial): perbaiki stok\nchore: rapikan\n',
    );
  });

  test('tanggal fragmen memakai WIB (lewat tengah malam WIB = hari berikutnya)', async () => {
    expect(wibDateStamp(new Date('2026-12-03T18:00:00Z'))).toBe('20261204');
    expect(wibDateStamp(new Date('2026-12-03T16:59:59Z'))).toBe('20261203');
    const { fs } = await run(['server', '-m', 'docs: x'], {}, '2026-12-03T18:00:00Z');
    expect(fs.files.has(at('server/changelog.d/20261204-x.md'))).toBe(true);
  });

  test('--slug dipakai apa adanya; slug tidak sah ditolak', async () => {
    const { fs } = await run(['desktop', '-m', 'feat: apa saja', '--slug', 'nama-khusus']);
    expect(fs.files.has(at('desktop/changelog.d/20261203-nama-khusus.md'))).toBe(true);
    await expect(run(['server', '-m', 'feat: a', '--slug', 'Nama Khusus'])).rejects.toThrow(
      UsageError,
    );
    await expect(run(['server', '-m', 'feat: a', '--slug', '../x'])).rejects.toThrow('tidak sah');
  });

  test('menolak menimpa: tidak menulis apa pun bila SALAH SATU berkas sudah ada', async () => {
    const existing = at('desktop/changelog.d/20261203-x.md');
    const fs = memoryFs({ [existing]: 'feat: lama\n' });
    const t = testContext(makeChangelog, ['both', '-m', 'feat: x'], { fs });
    await expect(Promise.resolve().then(() => makeChangelog.run(t.ctx))).rejects.toThrow(
      'sudah ada',
    );
    expect(fs.files.has(at('server/changelog.d/20261203-x.md'))).toBe(false);
    expect(fs.files.get(existing)).toBe('feat: lama\n');
  });

  test('isi tidak sah ditolak sebelum menulis (tipe, format, panjang)', async () => {
    for (const bad of [
      'feature: x',
      'bukan format',
      'feat:tanpa-spasi',
      `feat: ${'a'.repeat(201)}`,
    ]) {
      const fs = memoryFs();
      const t = testContext(makeChangelog, ['server', '-m', bad, '--slug', 'x'], { fs });
      await expect(
        Promise.resolve().then(() => makeChangelog.run(t.ctx)),
        bad,
      ).rejects.toThrow(UsageError);
      expect(fs.writes).toEqual([]);
    }
  });

  test('-m wajib, komponen wajib valid, satu -m satu baris', async () => {
    await expect(run(['server'])).rejects.toThrow('-m wajib');
    await expect(run(['web', '-m', 'feat: x'])).rejects.toThrow('Komponen harus');
    await expect(run([])).rejects.toThrow('Komponen harus');
    await expect(run(['server', '-m', 'feat: a\nfix: b'])).rejects.toThrow('satu baris');
    await expect(run(['server', 'lagi', '-m', 'feat: x'])).rejects.toThrow('berlebih');
  });

  test('slug tidak dapat diturunkan (semua karakter non-ASCII) = wajib --slug', async () => {
    await expect(run(['server', '-m', 'feat: 日本語'])).rejects.toThrow('--slug');
  });

  test('petunjuk komponen mengikuti keputusan pemilik dan jujur soal batas gerbang CI', async () => {
    const { stdout } = await run(['server', '-m', 'feat: x']);
    const text = stdout();
    expect(text).toMatch(/web\/, shared\/, dan countrylock\/ butuh fragmen server DAN desktop/);
    expect(text).not.toContain('web/ hanya server');
    expect(text).toMatch(
      /scripts\/changelog-check\.ts[^\n]*hanya menuntut fragmen server untuk web\//,
    );
    // Kalimat terakhir itu harus tetap benar: bila gerbangnya berubah, petunjuk ikut diperbarui.
    expect(requiredComponents(['web/src/x.ts'])).toEqual(['server']);
    expect(requiredComponents(['shared/x.ts'])).toEqual(['server', 'desktop']);
    expect(requiredComponents(['countrylock/src/x.ts'])).toEqual(['server', 'desktop']);
  });

  test('--dry-run tidak menulis', async () => {
    const { fs, stdout } = await run(['both', '-m', 'feat: x', '--dry-run']);
    expect(fs.writes).toEqual([]);
    expect(stdout()).toContain('akan dibuat: server/changelog.d/20261203-x.md');
  });

  test('slugFromMessage: awalan dibuang, aksen dilipat, dipotong di batas kata', () => {
    expect(slugFromMessage('feat(item): Tambah Filter Merk!')).toBe('tambah-filter-merk');
    expect(slugFromMessage('fix: café déjà vu')).toBe('cafe-deja-vu');
    expect(slugFromMessage('docs: ---')).toBe('');
    const long = slugFromMessage(
      'feat: perbaiki perhitungan stok untuk semua lokasi gudang yang aktif sekarang juga',
    );
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(long.endsWith('-')).toBe(false);
  });
});
