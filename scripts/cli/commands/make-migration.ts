// `bun run qc make:migration <nama>`: membuat migrasi `server/migrations/<YYYYMMDDHHMMSS>_<nama_snake>.sql` (waktu UTC,
// seperti Laravel, supaya dua orang yang membuat migrasi bersamaan tidak berebut nomor). Aturan nama ada di
// `server/src/core/migration-names.ts`; penanda contract di `scripts/migration-contract.ts`.

import { join } from 'node:path';
import {
  formatMigrationStamp,
  migrationNameProblem,
  migrationStampOf,
  newestMigrationStamp,
} from '../../../server/src/core/migration-names';
import { DRY_RUN_OPTION } from '../lib/args';
import { createPlan, printPlan } from '../lib/files';
import { parseName } from '../lib/names';
import { PATHS } from '../lib/project';
import { CliError, type Command, UsageError } from '../lib/types';

const SLUG_MAX = 80;

const HEADER_RULES = `--
-- Aturan singkat (rinci: CLAUDE.md bagian "Migrasi" dan docs/dev/database-and-migrations.md):
--  * Tulis idempoten: DDL MariaDB tidak transaksional dan tes menjalankan ulang semua migrasi.
--    Pakai CREATE TABLE IF NOT EXISTS, ALTER TABLE ... ADD COLUMN IF NOT EXISTS, CREATE INDEX IF NOT EXISTS.
--  * Kolom baru yang NOT NULL wajib punya DEFAULT (image lama masih menulis tanpa kolom itu).
--  * Tabel baru: ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin; id CHAR(26) (ULID); waktu = teks ISO UTC.
--  * Komentar hanya di baris sendiri (diawali "--"); komentar di ujung baris SQL tidak dibuang pemeriksa contract.
--  * Jangan memakai PREPARE atau SET @variabel (ditolak pemeriksa dump pemulihan).
--
-- Contoh (hapus yang tidak dipakai):
--   CREATE TABLE IF NOT EXISTS contoh (
--     id CHAR(26) NOT NULL,
--     nama VARCHAR(200) NOT NULL,
--     PRIMARY KEY (id)
--   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;
--   ALTER TABLE items ADD COLUMN IF NOT EXISTS catatan VARCHAR(200) NOT NULL DEFAULT '';
`;

const PLACEHOLDER = `
-- GANTI baris di bawah dengan pernyataan migrasi yang sebenarnya (berkas yang hanya berisi komentar ditolak MariaDB).
SELECT 1;
`;

export const EXPAND_TEMPLATE = `-- <Tulis tujuan migrasi dalam satu kalimat; sebut rujukan spek bila ada>.
-- EXPAND-ONLY, kompatibel mundur dengan image sebelumnya (hanya menambah; tidak menghapus atau mengganti nama).
${HEADER_RULES}${PLACEHOLDER}`;

export const CONTRACT_TEMPLATE = `-- qc:contract
-- <Tulis tujuan migrasi dalam satu kalimat; sebut rujukan spek bila ada>.
-- CONTRACT: menghapus atau mengganti nama skema. Baris pertama berkas ini WAJIB persis "-- qc:contract".
--
-- Syarat fase contract (CLAUDE.md bagian "Migrasi"):
--  * Hanya di rilis BERIKUTNYA setelah tidak ada image yang masih memakai skema lama (expand dulu, contract kemudian).
--  * Pengembalian otomatis image TIDAK membatalkan migrasi, dan pagar downgrade tidak pernah melewati migrasi berpenanda.
--  * Pemeriksa (scripts/migration-contract.test.ts) menuntut berkas berpenanda memuat DROP, RENAME, atau CHANGE di luar
--    komentar; selama belum diisi, tes itu GAGAL. Ini disengaja agar kerangka kosong tidak ikut ter-commit.
${HEADER_RULES}--   ALTER TABLE items DROP COLUMN IF EXISTS kolom_lama;
${PLACEHOLDER}`;

const command: Command = {
  name: 'make:migration',
  summary: 'Membuat berkas migrasi SQL berstempel waktu (YYYYMMDDHHMMSS_nama.sql, UTC).',
  usage: 'bun run qc make:migration <nama> [--contract] [--dry-run]',
  options: [
    {
      name: 'contract',
      type: 'boolean',
      description:
        'Migrasi contract (menghapus/mengganti nama skema): menulis baris pertama "-- qc:contract" dan kerangka contoh.',
    },
    DRY_RUN_OPTION,
  ],
  examples: [
    'bun run qc make:migration tambah_kolom_catatan_item',
    'bun run qc make:migration buang_kolom_lama --contract',
  ],
  run(ctx) {
    const [raw, extra] = ctx.args.positionals;
    if (extra !== undefined) throw new UsageError(`Argumen berlebih: ${extra}`);
    const name = parseName(raw, 'nama migrasi', SLUG_MAX);
    const contract = ctx.args.flag('contract');

    const dir = join(ctx.root, PATHS.migrationsDir);
    const existing = ctx.fs
      .readDir(dir)
      .filter((entry) => !entry.isDir && entry.name.endsWith('.sql'))
      .map((entry) => entry.name);
    const taken = new Set(
      existing.map(migrationStampOf).filter((stamp): stamp is string => stamp !== null),
    );

    // Stempel = jam sekarang (UTC); bila sudah dipakai berkas lain, naikkan satu detik sampai unik.
    let when = new Date(Math.floor(ctx.now().getTime() / 1000) * 1000);
    let stamp = formatMigrationStamp(when);
    while (taken.has(stamp)) {
      when = new Date(when.getTime() + 1000);
      stamp = formatMigrationStamp(when);
    }

    const fileName = `${stamp}_${name.snake}.sql`;
    const problem = migrationNameProblem(fileName);
    if (problem !== null) throw new CliError(problem);

    const newest = newestMigrationStamp(existing);
    if (newest !== null && newest > stamp) {
      ctx.out.warn(
        `Sudah ada migrasi bertanda waktu lebih baru (${newest}): jam mesinmu mungkin salah, atau ada migrasi "dari masa depan". Migrasi tetap diterapkan menurut nama, tetapi periksa jam mesin.`,
      );
    }
    if (existing.some((file) => file.replace(/^\d+_/, '') === `${name.snake}.sql`)) {
      ctx.out.warn(
        `Sudah ada migrasi lain bernama "${name.snake}"; pastikan ini memang migrasi yang berbeda.`,
      );
    }

    const plan = createPlan(ctx.fs, ctx.root, ctx.args.flag('dry-run'));
    plan.create(
      `${PATHS.migrationsDir}/${fileName}`,
      contract ? CONTRACT_TEMPLATE : EXPAND_TEMPLATE,
    );
    const result = plan.apply();
    printPlan(ctx.out, result);

    ctx.out.line();
    ctx.out.line('Yang perlu dilakukan sesudahnya:');
    ctx.out.line(
      '  1. Ganti "SELECT 1;" dengan pernyataan migrasi yang sebenarnya, dan isi komentar kepala.',
    );
    if (contract) {
      ctx.out.line(
        '  2. Isi pernyataan DROP/RENAME/CHANGE. Selama berkas berpenanda ini belum destruktif, scripts/migration-contract.test.ts gagal (disengaja).',
      );
      ctx.out.line(
        '  3. Migrasi contract hanya boleh di rilis berikutnya setelah tidak ada image yang memakai skema lama; rollback ke image lama tidak aman.',
      );
    }
    ctx.out.line(
      `  ${contract ? '4' : '2'}. Tabel baru: daftarkan di RESET_TABLES atau SEED_KEPT_TABLES (server/scripts/seed-data.ts; dijaga server/scripts/seed.test.ts). Tabel dengan soft delete: SOFT_DELETE_TABLES di server/src/core/soft-delete.ts.`,
    );
    ctx.out.line(
      `  ${contract ? '5' : '3'}. Perubahan di server/ butuh fragmen changelog: bun run qc make:changelog server -m "feat(area): ringkasan".`,
    );
    ctx.out.line(
      `  ${contract ? '6' : '4'}. Terapkan lewat bun run dev (otomatis saat server start) atau bun run db:seed; tes: bun run --cwd server test src/core/migrate.test.ts.`,
    );
    return 0;
  },
};

export default command;
