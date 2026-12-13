// Kontrak DB lokal developer. Dipakai bersama `deploy/compose.dev.yml`, `deploy/mariadb/local-init.sql`, `env:init`,
// `db:*`, dan `doctor`; `scripts/cli/local-files.test.ts` menjaga nilainya sama dengan kedua berkas itu.
// Kata sandi di sini HANYA untuk MariaDB di mesin developer sendiri, bukan rahasia (tertulis di repositori). Jalur Docker
// mem-publish port hanya ke 127.0.0.1; MariaDB yang dipasang sendiri tidak dijamin begitu (pasang bind-address=127.0.0.1;
// `db:provision` dan `doctor` memperingatkan).

export const LOCAL_DB = {
  /** Nama proyek compose; `docker compose -p`. */
  project: 'qc-local',
  service: 'db',
  container: 'qc-local-db',
  volume: 'qc-local-db-data',
  host: '127.0.0.1',
  /** Port publish Docker (variabel `QC_LOCAL_DB_PORT`). */
  dockerPort: 3307,
  /** Port bawaan MariaDB yang dipasang sendiri (tanpa Docker). */
  nativePort: 3306,
  /** Port terowongan SSH khusus pemilik (`bun run db:tunnel`). */
  tunnelPort: 33063,
  portEnv: 'QC_LOCAL_DB_PORT',
  database: 'qc_dev',
  appUser: 'qc_dev',
  appPassword: 'qc_dev_local',
  testUser: 'qc_test',
  testPassword: 'qc_test_local',
  /** Kata sandi root kontainer Docker (hanya Docker). */
  dockerRootPassword: 'qc_root_local',
  /** Skema sementara untuk menguji hak `qc_test` (cocok pola `qc\_test\_%`). */
  probeSchema: 'qc_test_doctor_probe',
  collation: 'utf8mb4_nopad_bin',
  composeFile: 'deploy/compose.dev.yml',
  initSqlFile: 'deploy/mariadb/local-init.sql',
} as const;

export type DbMode = 'docker' | 'native' | 'tunnel';

/** Port yang dipakai `env:init` dan `db:up`: opsi `--port` > `QC_LOCAL_DB_PORT` (hanya Docker) > bawaan per mode. */
export function defaultPort(
  mode: DbMode,
  options: { flag?: number | undefined; env?: string | undefined } = {},
): number {
  if (options.flag !== undefined) return options.flag;
  if (mode === 'tunnel') return LOCAL_DB.tunnelPort;
  if (mode === 'native') return LOCAL_DB.nativePort;
  const fromEnv = parsePort(options.env);
  return fromEnv ?? LOCAL_DB.dockerPort;
}

/** Bilangan bulat 1-65535 dari teks, atau `undefined` bila tak sah. */
export function parsePort(text: string | undefined): number | undefined {
  if (text === undefined || !/^\d+$/.test(text.trim())) return undefined;
  const port = Number(text.trim());
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : undefined;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export const isLoopbackHost = (host: string): boolean => LOOPBACK_HOSTS.has(host);

/** Ekor langkah yang sama untuk env:init, db:up, db:reset, dan db:provision. */
const FINAL_STEPS = [
  'bun run qc doctor   (memeriksa semuanya)',
  'bun run db:seed     (migrasi + data contoh; MENGOSONGKAN tabel data skema qc_dev)',
  'bun run dev         (login lewat "Masuk sebagai pengguna dev")',
] as const;

/** Mencetak "Langkah berikutnya": langkah penyiapan milik perintah (`setup`), lalu ekor yang seragam. */
export function printNextSteps(out: { line(text?: string): void }, setup: readonly string[]): void {
  out.line('Langkah berikutnya:');
  [...setup, ...FINAL_STEPS].forEach((step, index) => {
    out.line(`  ${index + 1}. ${step}`);
  });
}
