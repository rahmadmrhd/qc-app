import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  APP_DB_VARS,
  DbConfigError,
  dbMissingLabel,
  resolveDatabaseUrl,
} from '@server/core/db-config';
import { isValidEmail } from '@server/core/email';
import { isDriveId } from '@server/core/google/settings';
import type { SmtpSettings } from '@server/core/mail';
import { DEFAULT_TRUSTED_PROXY, parseTrustedProxy, type TrustedProxy } from '@server/http/proxy';
import { isValidVapidKeys } from '@server/modules/notification/web-push';

/** Konfigurasi proses server, dibaca dari variabel lingkungan (Bun memuat `server/.env` saat dijalankan dari `server/`). */
export interface Config {
  /**
   * `mysql://pengguna:kata-sandi@host:port/skema`: `DATABASE_URL` apa adanya, atau disusun dari `DB_HOST`, `DB_PORT`,
   * `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD` (`core/db-config.ts`).
   */
  databaseUrl: string;
  /** Jumlah koneksi maksimum pool MariaDB (VPS bersama: `max_connections` 40). */
  dbPoolSize: number;
  sessionSecret: string;
  oauthClientId: string;
  oauthClientSecret: string;
  /** Jalur berkas kunci service account Google (JSON); '' = belum dikonfigurasi (wajib di produksi). Isi kunci TIDAK pernah dari env. */
  googleSaKeyFile: string;
  /** Folder induk Drive; '' = belum dikonfigurasi (wajib di produksi). */
  googleRootFolderId: string;
  /** Spreadsheet data tunggal (ekspor/impor Sheets). */
  googleSpreadsheetId: string;
  /** Folder fungsi di Drive (opsional; kosong = dibuat di bawah induk dan dicatat di tabel settings). */
  attachmentsFolderId: string;
  qrFolderId: string;
  qrDocFolderId: string;
  backupFolderId: string;
  /** Folder rilis aplikasi desktop (installer, manifest, tanda tangan); kosong = rute pembaruan desktop 404. */
  desktopReleasesFolderId: string;
  /** Folder tambahan di luar induk yang diizinkan klien Google. */
  allowedFolderIds: string[];
  /** Folder lokal (volume yang dapat ditulis) untuk dump cadangan; bawaan: `/var/backups/qc` di produksi, folder sementara OS di dev. */
  backupLocalDir: string;
  /** Folder sementara foto bukti QC Serial Number (volume yang dapat ditulis); bawaan `/var/lib/qc/proofs` di produksi, `./data/proofs` di dev. */
  proofStagingDir: string;
  /** Akar penyimpanan berkas lokal (`FILES_DIR`); bawaan `/app/files` di produksi (bind mount), `./data/files` di dev. */
  filesDir: string;
  /** Driver untuk unggahan BARU (`FILES_STORAGE_DEFAULT`): `drive` (bawaan) atau `local`. Berkas lama tetap dibaca menurut kolom `files.storage`. */
  filesStorageDefault: 'drive' | 'local';
  /** Ambang peringatan sisa ruang disk `FILES_DIR`, persen (`FILES_DISK_ALERT_PERCENT`, 1-90, bawaan 15). */
  filesDiskAlertPercent: number;
  /** Batas total ukuran berkas sementara foto bukti (byte, `PROOF_STAGING_MAX_BYTES`, bawaan 2 GiB); unggahan baru ditolak bila penuh. */
  proofStagingMaxBytes: number;
  /** Sakelar cadangan terjadwal (`BACKUP_ENABLED`): kosong/`true` = hidup di produksi dengan Google terkonfigurasi, `false` = mati (mis. staging). CLI pemulihan tidak bergantung padanya. */
  backupEnabled: boolean;
  /** `RESTORE_DATABASE_URL`: pengguna DB berhak terbatas (`qc_restore`) untuk uji pemulihan cadangan otomatis; kosong/tak valid = verifikasi cadangan mati (tidak menggagalkan start). */
  restoreDatabaseUrl: string;
  /** SMTP untuk email peringatan; `null` = belum dikonfigurasi/tidak dapat dipakai (peringatan dilewati dan dicatat). */
  smtp: SmtpSettings | null;
  /** Penerima peringatan (`ALERT_TO`, dipisah koma; entri yang bukan alamat email dibuang). */
  alertTo: string[];
  /** Kunci VAPID Web Push; `null` = tidak diisi/tidak valid (push dinonaktifkan, aplikasi tetap berjalan). */
  vapid: VapidSettings | null;
  /**
   * Token bersama pembaca katalog Tipe offline desktop (`DESKTOP_CATALOG_TOKEN`, minimal 32 karakter). Kosong atau
   * terlalu pendek = rute katalog dinonaktifkan (404 seragam); tidak pernah menggagalkan start (seperti VAPID).
   */
  desktopCatalogToken: string;
  /** Ambang peringatan pemakaian kuota Drive, persen (`QUOTA_ALERT_PERCENT`, bawaan 80). */
  quotaAlertPercent: number;
  adminEmail: string;
  /** Origin publik aplikasi: dasar redirect OAuth dan atribut `Secure` cookie (BUKAN header Host). Wajib https di produksi. */
  appOrigin: string | undefined;
  /** `NODE_ENV=production`. */
  production: boolean;
  /** Hanya pengembangan lokal: email untuk `/auth/dev-login`. Jangan diisi di produksi. */
  devLoginEmail: string | undefined;
  /** Alamat yang didengarkan. Bawaan loopback (di belakang nginx); di dalam kontainer isi `0.0.0.0`. */
  host: string;
  port: number;
  /** Daftar CIDR peer yang `CF-Connecting-IP`-nya dipercaya (`TRUSTED_PROXY`; bawaan loopback). */
  trustedProxy: TrustedProxy;
  /** Teks `TRUSTED_PROXY` yang berlaku (untuk log awal; `trustedProxy` memuat bilangan besar yang tak dapat di-JSON-kan). */
  trustedProxyText: string;
  /** Direktori berkas statis web (hasil `bun run build`). */
  staticDir: string;
  /**
   * SHA commit yang dibangun menjadi image ini (`GIT_SHA`, diisi build-arg Dockerfile; dilaporkan `/api/ping`). Bukan
   * rahasia. Kosong atau bukan 7-40 heksa huruf kecil = `unknown` (pengembangan lokal, tes).
   */
  buildSha: string;
}

/** Bentuk SHA commit yang diterima untuk `GIT_SHA` (singkat 7 sampai penuh 40). */
const BUILD_SHA_PATTERN = /^[0-9a-f]{7,40}$/;

export const DEFAULT_PORT = 8788;
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_DB_POOL_SIZE = 8;
export const DEFAULT_SMTP_PORT = 587;

/** Kunci VAPID (RFC 8292) untuk Web Push: publik 65 byte dan privat 32 byte (base64url), `subject` = `mailto:` atau URL https. */
export interface VapidSettings {
  publicKey: string;
  privateKey: string;
  subject: string;
}
export const DEFAULT_QUOTA_ALERT_PERCENT = 80;
export const PRODUCTION_BACKUP_DIR = '/var/backups/qc';
export const PRODUCTION_PROOF_DIR = '/var/lib/qc/proofs';
export const PRODUCTION_FILES_DIR = '/app/files';
export const DEFAULT_FILES_DISK_ALERT_PERCENT = 15;
export const DEFAULT_PROOF_STAGING_MAX_BYTES = 2 * 1024 ** 3;
const SESSION_SECRET_MIN_LENGTH = 16;
export const CATALOG_TOKEN_MIN_LENGTH = 32;

/** Galat konfigurasi: memuat NAMA variabel yang bermasalah saja, tidak pernah nilainya. */
export class ConfigError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`Konfigurasi tidak valid: ${problems.join('; ')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

// Koneksi DB (DATABASE_URL atau DB_HOST dkk) diperiksa terpisah lewat `resolveDatabaseUrl`, bukan lewat daftar ini.
const REQUIRED = [
  'SESSION_SECRET',
  'OAUTH_CLIENT_ID',
  'OAUTH_CLIENT_SECRET',
  'ADMIN_EMAIL',
] as const;

function integerIn(raw: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return value >= min && value <= max ? value : null;
}

function hasProtocol(raw: string, protocols: string[]): boolean {
  try {
    return protocols.includes(new URL(raw).protocol);
  } catch {
    return false;
  }
}

/** True bila `origin` adalah origin http lokal (localhost atau 127.0.0.1, port bebas); selain itu false. */
export function isLocalOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return (
      url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
    );
  } catch {
    return false;
  }
}

/**
 * Membaca dan memvalidasi konfigurasi. Melempar `ConfigError` yang menyebut SEMUA variabel wajib yang hilang
 * dan semua nilai yang tidak valid sekaligus (tanpa membocorkan nilai apa pun).
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const problems: string[] = [];
  const get = (name: string): string => env[name]?.trim() ?? '';

  // Konfigurasi DB: satu URL ATAU lima variabel terpisah. Belum diisi sama sekali = "variabel wajib" (satu problem
  // bersama variabel wajib lain); campuran, tak lengkap, atau tak sah = problem tersendiri yang hanya memuat nama variabel.
  let databaseUrl: string | undefined;
  let databaseMissing = false;
  try {
    databaseUrl = resolveDatabaseUrl(env);
    databaseMissing = databaseUrl === undefined;
  } catch (error) {
    if (!(error instanceof DbConfigError)) throw error;
    problems.push(error.message);
  }
  const missing: string[] = [
    ...(databaseMissing ? [dbMissingLabel(APP_DB_VARS)] : []),
    ...REQUIRED.filter((name) => get(name) === ''),
  ];
  if (missing.length > 0) problems.unshift(`variabel wajib belum diisi: ${missing.join(', ')}`);
  const sessionSecret = get('SESSION_SECRET');
  if (sessionSecret !== '' && sessionSecret.length < SESSION_SECRET_MIN_LENGTH) {
    problems.push(`SESSION_SECRET minimal ${SESSION_SECRET_MIN_LENGTH} karakter`);
  }
  // Id Drive masuk ke jalur URL API Google: hanya pola id yang sah (huruf, angka, _ dan -); nilai tak pernah dicantumkan.
  const googleIds = [
    'GOOGLE_ROOT_FOLDER_ID',
    'GOOGLE_SPREADSHEET_ID',
    'ATTACHMENTS_FOLDER_ID',
    'QR_FOLDER_ID',
    'QR_DOC_FOLDER_ID',
    'BACKUP_FOLDER_ID',
    'DESKTOP_RELEASES_FOLDER_ID',
  ] as const;
  for (const name of googleIds) {
    if (get(name) !== '' && !isDriveId(get(name))) {
      problems.push(
        `${name} bukan id Google Drive yang valid (huruf, angka, _ dan -; 10-100 karakter)`,
      );
    }
  }
  const allowedFolderIds = get('ALLOWED_FOLDER_IDS')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');
  if (allowedFolderIds.some((id) => !isDriveId(id))) {
    problems.push('ALLOWED_FOLDER_IDS harus daftar id Google Drive yang valid, dipisah koma');
  }
  const appOrigin = get('APP_ORIGIN');
  if (appOrigin !== '' && !hasProtocol(appOrigin, ['http:', 'https:'])) {
    problems.push('APP_ORIGIN harus berupa origin http(s), mis. https://qc.example.com');
  }

  const production = get('NODE_ENV') === 'production';
  if (production) {
    const missingGoogle = ['GOOGLE_SA_KEY_FILE', 'GOOGLE_ROOT_FOLDER_ID'].filter(
      (name) => get(name) === '',
    );
    if (missingGoogle.length > 0) {
      problems.push(
        `variabel Google wajib diisi bila NODE_ENV=production: ${missingGoogle.join(', ')}`,
      );
    }
    if (appOrigin === '') {
      problems.push('APP_ORIGIN wajib diisi bila NODE_ENV=production');
    } else if (!appOrigin.startsWith('https://')) {
      problems.push('APP_ORIGIN harus https bila NODE_ENV=production');
    }
  }
  // Login dev tanpa OAuth hanya untuk mesin pengembang: tidak di produksi dan hanya bila origin aplikasi lokal.
  if (get('DEV_LOGIN_EMAIL') !== '' && (production || !isLocalOrigin(appOrigin))) {
    problems.push(
      'DEV_LOGIN_EMAIL hanya untuk pengembangan lokal: kosongkan di produksi dan syaratkan APP_ORIGIN http://localhost atau http://127.0.0.1',
    );
  }

  const portRaw = get('PORT');
  const port = portRaw === '' ? DEFAULT_PORT : integerIn(portRaw, 1, 65535);
  if (port === null) problems.push('PORT harus bilangan bulat 1-65535');

  const poolRaw = get('DB_POOL_SIZE');
  const dbPoolSize = poolRaw === '' ? DEFAULT_DB_POOL_SIZE : integerIn(poolRaw, 1, 30);
  if (dbPoolSize === null) problems.push('DB_POOL_SIZE harus bilangan bulat 1-30');

  const quotaRaw = get('QUOTA_ALERT_PERCENT');
  const quotaAlertPercent =
    quotaRaw === '' ? DEFAULT_QUOTA_ALERT_PERCENT : integerIn(quotaRaw, 1, 99);
  if (quotaAlertPercent === null) problems.push('QUOTA_ALERT_PERCENT harus bilangan bulat 1-99');

  const proofMaxRaw = get('PROOF_STAGING_MAX_BYTES');
  const proofStagingMaxBytes =
    proofMaxRaw === ''
      ? DEFAULT_PROOF_STAGING_MAX_BYTES
      : integerIn(proofMaxRaw, 1_048_576, 2 ** 40);
  if (proofStagingMaxBytes === null) {
    problems.push('PROOF_STAGING_MAX_BYTES harus bilangan bulat 1048576 (1 MiB) sampai 2^40');
  }

  const filesStorageRaw = get('FILES_STORAGE_DEFAULT').toLowerCase();
  if (!['', 'drive', 'local'].includes(filesStorageRaw)) {
    problems.push('FILES_STORAGE_DEFAULT harus drive atau local (kosong = drive)');
  }
  const filesAlertRaw = get('FILES_DISK_ALERT_PERCENT');
  const filesDiskAlertPercent =
    filesAlertRaw === '' ? DEFAULT_FILES_DISK_ALERT_PERCENT : integerIn(filesAlertRaw, 1, 90);
  if (filesDiskAlertPercent === null) {
    problems.push('FILES_DISK_ALERT_PERCENT harus bilangan bulat 1-90');
  }

  const backupEnabledRaw = get('BACKUP_ENABLED').toLowerCase();
  if (!['', 'true', 'false'].includes(backupEnabledRaw)) {
    problems.push('BACKUP_ENABLED harus true atau false (kosong = true)');
  }

  // SMTP/ALERT_TO TIDAK pernah menggagalkan start: berkas .env di VPS dapat berisi penanda ISI_OLEH_PEMILIK. Nilai yang
  // tak dapat dipakai = peringatan dinonaktifkan (dicatat saat dibutuhkan), bukan galat konfigurasi. `smtp` tidak lagi
  // bergantung pada ALERT_TO (ringkasan stok stiker memakai penerima dari Konfigurasi Stiker); peringatan cadangan tetap
  // menuntut ALERT_TO (`checkBackupAlerts`).
  const alertTo = get('ALERT_TO')
    .split(',')
    .map((address) => address.trim())
    .filter((address) => isValidEmail(address));
  const smtpPort =
    get('SMTP_PORT') === '' ? DEFAULT_SMTP_PORT : integerIn(get('SMTP_PORT'), 1, 65535);
  const smtpFrom = get('SMTP_FROM') || get('SMTP_USER');
  const smtp: SmtpSettings | null =
    get('SMTP_HOST') !== '' && smtpPort !== null && smtpFrom !== ''
      ? {
          host: get('SMTP_HOST'),
          port: smtpPort,
          secure: ['true', '1', 'yes'].includes(get('SMTP_SECURE').toLowerCase()),
          user: get('SMTP_USER'),
          pass: get('SMTP_PASS'),
          from: smtpFrom,
        }
      : null;

  // VAPID (push) TIDAK pernah menggagalkan start (seperti SMTP): kosong, penanda ISI_OLEH_PEMILIK, atau kunci tak valid =
  // push dinonaktifkan. Rahasia hanya dibaca dari env, tak pernah dicatat. `subject` bawaan = APP_ORIGIN bila https.
  const vapidSubject = get('VAPID_SUBJECT') || (appOrigin.startsWith('https://') ? appOrigin : '');
  const vapid: VapidSettings | null =
    isValidVapidKeys(get('VAPID_PUBLIC_KEY'), get('VAPID_PRIVATE_KEY')) &&
    /^(mailto:[^\s]+|https:\/\/[^\s]+)$/.test(vapidSubject)
      ? {
          publicKey: get('VAPID_PUBLIC_KEY'),
          privateKey: get('VAPID_PRIVATE_KEY'),
          subject: vapidSubject,
        }
      : null;

  const trustedProxyText = get('TRUSTED_PROXY') || DEFAULT_TRUSTED_PROXY;
  const trustedProxy = parseTrustedProxy(trustedProxyText);
  if (trustedProxy === null) {
    problems.push(
      'TRUSTED_PROXY harus daftar CIDR IPv4/IPv6 yang valid, dipisah koma, tiap entri berprefiks dan tanpa bit tuan rumah di luar prefiks',
    );
  }

  if (
    problems.length > 0 ||
    databaseUrl === undefined ||
    port === null ||
    dbPoolSize === null ||
    trustedProxy === null ||
    quotaAlertPercent === null ||
    proofStagingMaxBytes === null ||
    filesDiskAlertPercent === null
  ) {
    throw new ConfigError(problems);
  }
  const staticDir = get('STATIC_DIR');
  return {
    databaseUrl,
    dbPoolSize,
    sessionSecret,
    oauthClientId: get('OAUTH_CLIENT_ID'),
    oauthClientSecret: get('OAUTH_CLIENT_SECRET'),
    googleSaKeyFile: get('GOOGLE_SA_KEY_FILE'),
    googleRootFolderId: get('GOOGLE_ROOT_FOLDER_ID'),
    googleSpreadsheetId: get('GOOGLE_SPREADSHEET_ID'),
    attachmentsFolderId: get('ATTACHMENTS_FOLDER_ID'),
    qrFolderId: get('QR_FOLDER_ID'),
    qrDocFolderId: get('QR_DOC_FOLDER_ID'),
    backupFolderId: get('BACKUP_FOLDER_ID'),
    desktopReleasesFolderId: get('DESKTOP_RELEASES_FOLDER_ID'),
    allowedFolderIds,
    backupLocalDir:
      get('BACKUP_LOCAL_DIR') ||
      (production ? PRODUCTION_BACKUP_DIR : join(tmpdir(), 'qc-backups')),
    proofStagingDir:
      get('PROOF_STAGING_DIR') || (production ? PRODUCTION_PROOF_DIR : resolve('./data/proofs')),
    proofStagingMaxBytes,
    filesDir: get('FILES_DIR') || (production ? PRODUCTION_FILES_DIR : resolve('./data/files')),
    filesStorageDefault: filesStorageRaw === 'local' ? 'local' : 'drive',
    filesDiskAlertPercent,
    backupEnabled: backupEnabledRaw !== 'false',
    restoreDatabaseUrl: get('RESTORE_DATABASE_URL'),
    smtp,
    alertTo,
    vapid,
    desktopCatalogToken:
      get('DESKTOP_CATALOG_TOKEN').length >= CATALOG_TOKEN_MIN_LENGTH
        ? get('DESKTOP_CATALOG_TOKEN')
        : '',
    quotaAlertPercent,
    adminEmail: get('ADMIN_EMAIL'),
    appOrigin: appOrigin === '' ? undefined : appOrigin,
    production,
    devLoginEmail: get('DEV_LOGIN_EMAIL') === '' ? undefined : get('DEV_LOGIN_EMAIL'),
    host: get('HOST') || DEFAULT_HOST,
    port,
    trustedProxy,
    trustedProxyText,
    staticDir: staticDir === '' ? resolve(import.meta.dir, '../dist') : resolve(staticDir),
    buildSha: BUILD_SHA_PATTERN.test(get('GIT_SHA')) ? get('GIT_SHA') : 'unknown',
  };
}
