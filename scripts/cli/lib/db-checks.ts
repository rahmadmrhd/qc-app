// Pemeriksaan MariaDB yang dipakai `doctor` dan `db:provision`. Fungsi murni (baris hasil kueri -> hasil pemeriksaan)
// supaya teruji tanpa basis data; hanya `probeTestUser` yang bicara ke DbSession.
import { classifyDbError, type DbFailure, type DbSession } from './db';
import { LOCAL_DB } from './local-db';

export type CheckStatus = 'ok' | 'warn' | 'fail' | 'skip';

export interface Check {
  status: CheckStatus;
  title: string;
  detail?: string;
  /** Langkah perbaikan, satu per baris. */
  fix?: string[];
}

export interface MariaVersion {
  mariadb: boolean;
  major: number;
  minor: number;
}

/** Mengurai `SELECT VERSION()`: `11.8.2-MariaDB`, `5.5.5-10.6.12-MariaDB-...` (awalan kompatibilitas dibuang), `8.0.35`. */
export function parseMariaVersion(version: string): MariaVersion {
  const cleaned = version.replace(/^5\.5\.5-/, '');
  const match = /^(\d+)\.(\d+)/.exec(cleaned);
  return {
    mariadb: /mariadb/i.test(version),
    major: match ? Number(match[1]) : 0,
    minor: match ? Number(match[2]) : 0,
  };
}

const QC_CNF_FIX_DOCKER =
  'Docker: pengaturan ini juga dipasang sebagai flag di deploy/compose.dev.yml; kontainer yang dibuat dari berkas lama perlu dibuat ulang: `bun run qc db:up` (tambahkan --port bila bukan 3307; data tetap). Pastikan juga server/.env menunjuk port kontainer itu.';
const QC_CNF_FIX_NATIVE =
  'Tanpa Docker: salin deploy/mariadb/qc.cnf ke folder konfigurasi MariaDB (conf.d / my.ini), lalu restart layanan MariaDB.';

export function checkServerVersion(version: string): Check {
  const parsed = parseMariaVersion(version);
  const title = `Versi server: ${version}`;
  if (!parsed.mariadb) {
    return {
      status: 'fail',
      title,
      detail: 'Server ini bukan MariaDB. Proyek memakai MariaDB 11.8 (bukan MySQL).',
      fix: ['Pasang MariaDB 11.8, atau pakai Docker: `bun run qc db:up`.'],
    };
  }
  if (parsed.major < 11) {
    return {
      status: 'fail',
      title,
      detail: 'MariaDB di bawah 11. Proyek memakai MariaDB 11.8.',
      fix: ['Pasang MariaDB 11.8, atau pakai Docker: `bun run qc db:up`.'],
    };
  }
  if (parsed.major === 11 && parsed.minor !== 8) {
    return {
      status: 'warn',
      title,
      detail: 'Proyek dikembangkan dan diuji di MariaDB 11.8; versi lain 11.x biasanya jalan.',
    };
  }
  return { status: 'ok', title };
}

export interface ServerVariables {
  version?: string;
  collation_server?: string;
  charset_server?: string;
  sql_mode?: string;
  max_connections?: number | string;
}

/** Kolasi server, charset, `sql_mode`, dan `max_connections` dibandingkan dengan deploy/mariadb/qc.cnf. */
export function checkServerVariables(vars: ServerVariables): Check[] {
  const checks: Check[] = [];
  const collation = vars.collation_server ?? '';
  checks.push(
    collation === LOCAL_DB.collation
      ? { status: 'ok', title: `Kolasi server ${collation}` }
      : {
          status: 'fail',
          title: `Kolasi server ${collation || '(tidak terbaca)'}, seharusnya ${LOCAL_DB.collation}`,
          detail:
            'Tes membuat skema sementara qc_test_* tanpa kolasi eksplisit, jadi kolasi server menentukan perilaku tes. Biasanya qc.cnf tidak terpakai.',
          fix: [QC_CNF_FIX_DOCKER, QC_CNF_FIX_NATIVE],
        },
  );
  const charset = vars.charset_server ?? '';
  if (charset !== 'utf8mb4') {
    checks.push({
      status: 'fail',
      title: `Charset server ${charset || '(tidak terbaca)'}, seharusnya utf8mb4`,
      fix: [QC_CNF_FIX_DOCKER, QC_CNF_FIX_NATIVE],
    });
  }
  const modes = (vars.sql_mode ?? '').split(',').map((mode) => mode.trim().toUpperCase());
  if (modes.includes('NO_BACKSLASH_ESCAPES')) {
    checks.push({
      status: 'fail',
      title: 'sql_mode memuat NO_BACKSLASH_ESCAPES',
      detail:
        'Mode ini membuat escaping nilai di sisi klien (mysql2) salah dan membuka injeksi SQL. Tidak boleh aktif (lihat deploy/mariadb/qc.cnf).',
      fix: ['Hapus NO_BACKSLASH_ESCAPES dari sql_mode server (pakai deploy/mariadb/qc.cnf).'],
    });
  } else if (!modes.includes('STRICT_TRANS_TABLES')) {
    checks.push({
      status: 'fail',
      title: `sql_mode tidak memuat STRICT_TRANS_TABLES (${vars.sql_mode || 'kosong'})`,
      detail:
        'Produksi memakai mode ketat; tanpa itu data yang salah diam-diam dipotong saat tes lokal.',
      fix: [QC_CNF_FIX_DOCKER, QC_CNF_FIX_NATIVE],
    });
  } else {
    checks.push({
      status: 'ok',
      title: 'sql_mode ketat (STRICT_TRANS_TABLES), tanpa NO_BACKSLASH_ESCAPES',
    });
  }
  const maxConnections = Number(vars.max_connections);
  if (Number.isFinite(maxConnections) && maxConnections < 40) {
    checks.push({
      status: 'warn',
      title: `max_connections ${maxConnections} (qc.cnf: 40)`,
      detail:
        'Tes server memakai beberapa proses paralel; batas yang kecil bisa membuat tes kehabisan koneksi.',
    });
  }
  return checks;
}

export function checkSchemaCollation(schema: string, collation: string | undefined): Check {
  if (collation === undefined) {
    return {
      status: 'fail',
      title: `Skema ${schema} tidak ditemukan`,
      fix: ['Docker: `bun run qc db:up`. Tanpa Docker: `bun run qc db:provision`.'],
    };
  }
  if (collation === LOCAL_DB.collation)
    return { status: 'ok', title: `Skema ${schema} berkolasi ${collation}` };
  return {
    status: 'fail',
    title: `Skema ${schema} berkolasi ${collation}, seharusnya ${LOCAL_DB.collation}`,
    detail: 'Skema dibuat tanpa kolasi yang benar, jadi tabel hasil migrasi ikut salah.',
    fix: [
      `Buat ulang skemanya: DROP DATABASE ${schema}; CREATE DATABASE ${schema} CHARACTER SET utf8mb4 COLLATE ${LOCAL_DB.collation}; (atau \`bun run qc db:reset --yes\` untuk Docker).`,
    ],
  };
}

export interface BindVariables {
  bind_address?: string | null;
  skip_networking?: number | string | boolean | null;
}

/** `@@bind_address` dan `@@skip_networking`; `undefined` bila tidak terbaca. */
export async function readBindAddress(session: DbSession): Promise<BindVariables | undefined> {
  try {
    const [row] = await session.query<BindVariables>(
      'SELECT @@bind_address AS bind_address, @@skip_networking AS skip_networking',
    );
    return row;
  } catch {
    return undefined;
  }
}

const LOOPBACK_BIND = /^(127(\.\d{1,3}){3}|::1|localhost)$/i;
const BIND_FIX =
  'Pasang bind-address=127.0.0.1 di bagian [mysqld] (Windows: my.ini; Linux: my.cnf atau conf.d), lalu restart layanan MariaDB.';
const BIND_DETAIL =
  "Akun qc_dev dan qc_test ber-host '%' dan kata sandinya tertulis di repositori: komputer lain di jaringan yang sama dapat login bila firewall mengizinkan. Abaikan bila MariaDB ini ada di kontainer atau VM yang port-nya hanya dibuka ke 127.0.0.1.";

/** Apakah server hanya mendengarkan di loopback. Tidak pernah "gagal": hanya OK atau peringatan. */
export function checkBindAddress(vars: BindVariables | undefined): Check {
  if (vars === undefined) {
    return {
      status: 'warn',
      title: 'Tidak dapat memastikan alamat dengar MariaDB (@@bind_address tidak terbaca)',
      detail: BIND_DETAIL,
      fix: [BIND_FIX],
    };
  }
  if (['1', 'true', 'on'].includes(String(vars.skip_networking).toLowerCase())) {
    return { status: 'ok', title: 'MariaDB tidak mendengarkan lewat jaringan (skip_networking)' };
  }
  const bind = (vars.bind_address ?? '').trim();
  const addresses = bind.split(',').map((address) => address.trim());
  if (addresses.every((address) => LOOPBACK_BIND.test(address))) {
    return { status: 'ok', title: `MariaDB hanya mendengarkan di loopback (bind_address ${bind})` };
  }
  return {
    status: 'warn',
    title: `MariaDB mendengarkan di luar loopback (bind_address ${bind || 'kosong = semua antarmuka'})`,
    detail: BIND_DETAIL,
    fix: [BIND_FIX],
  };
}

export type ProbeResult = { ok: true; collation: string } | { ok: false; failure: DbFailure };

/**
 * Menguji hak `qc_test`: membuat skema `qc_test_doctor_probe`, membaca kolasinya, lalu menghapusnya. Sisa percobaan
 * sebelumnya dibersihkan lebih dulu dan skema selalu dihapus lagi di `finally`. `session` harus login sebagai akun tes
 * TANPA skema terpilih.
 */
export async function probeTestUser(session: DbSession): Promise<ProbeResult> {
  const schema = LOCAL_DB.probeSchema;
  try {
    await session.exec(`DROP DATABASE IF EXISTS \`${schema}\``);
    await session.exec(`CREATE DATABASE \`${schema}\``);
    const rows = await session.query<{ collation: string }>(
      'SELECT DEFAULT_COLLATION_NAME AS collation FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?',
      [schema],
    );
    return { ok: true, collation: rows[0]?.collation ?? '' };
  } catch (error) {
    return { ok: false, failure: classifyDbError(error) };
  } finally {
    await session.exec(`DROP DATABASE IF EXISTS \`${schema}\``).catch(() => undefined);
  }
}

export function checkTestUserProbe(result: ProbeResult): Check {
  if (!result.ok) {
    return {
      status: 'fail',
      title: `Akun tes tidak bisa membuat skema ${LOCAL_DB.probeSchema}: ${result.failure.message}`,
      fix: [
        'Akun qc_test harus berhak atas skema berpola qc_test_% (lihat deploy/mariadb/local-init.sql).',
        'Docker: `bun run qc db:reset --yes`. Tanpa Docker: `bun run qc db:provision`.',
      ],
    };
  }
  if (result.collation !== LOCAL_DB.collation) {
    return {
      status: 'fail',
      title: `Skema tes baru berkolasi ${result.collation || '(tidak terbaca)'}, seharusnya ${LOCAL_DB.collation}`,
      detail: 'Kolasi server tidak sesuai qc.cnf; tes akan berperilaku beda dari produksi.',
      fix: [QC_CNF_FIX_DOCKER, QC_CNF_FIX_NATIVE],
    };
  }
  return { status: 'ok', title: 'Akun tes boleh membuat dan menghapus skema qc_test_*' };
}

/** Mencetak daftar pemeriksaan sebagai laporan; mengembalikan jumlah per status. */
export function printChecks(
  out: { line(text?: string): void },
  checks: readonly Check[],
): Record<CheckStatus, number> {
  const counts: Record<CheckStatus, number> = { ok: 0, warn: 0, fail: 0, skip: 0 };
  const labels: Record<CheckStatus, string> = {
    ok: '[OK]        ',
    warn: '[PERINGATAN]',
    fail: '[GAGAL]     ',
    skip: '[LEWAT]     ',
  };
  for (const check of checks) {
    counts[check.status]++;
    out.line(`  ${labels[check.status]} ${check.title}`);
    if (check.detail !== undefined) out.line(`               ${check.detail}`);
    for (const fix of check.fix ?? []) out.line(`               -> ${fix}`);
  }
  return counts;
}
