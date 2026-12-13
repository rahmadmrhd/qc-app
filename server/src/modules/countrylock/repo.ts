import { CAS_FAIL_SQL } from '@server/core/cas';
import type { Db, DbStatement, Preparer } from '@server/core/db';
import { newId } from '@server/core/id';
import { liveWhere } from '@server/core/soft-delete';
import { CL_FOLDERS_MAX, type ClArea, pathKey, SETTINGS_PATH } from '@shared/countrylock-bundle';

/**
 * Akses database modul Country Lock (`cl_*`, migrasi 0046). Penulisan memakai pernyataan siap-`batch()` (bersama audit)
 * dengan penjaga CAS; pembacaan murni. `cl_revisions` hanya ditambah (tidak pernah UPDATE/DELETE) dan berkas/firmware
 * yang dihapus hanya diberi `removed_at` (bukan `deleted_at`: bukan model soft delete kit). Satu pengecualian:
 * `text-upgrade.ts` mengisi `text_body` revisi biner lama yang isinya terbukti teks (sha256, ukuran, dan penulis tetap).
 */

export type ClRole = 'settings' | 'script' | 'router';
export type ClKind = 'text' | 'binary';

export interface ClFileRecord {
  id: string;
  path: string;
  role: ClRole;
  kind: ClKind;
  /** Nomor revisi terbaru (0 = belum ada isi). */
  headRev: number;
  /** `''` = hidup; selain itu waktu ISO berkas dihapus. */
  removedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ClRevisionRecord {
  id: string;
  fileId: string;
  seq: number;
  sha256: string;
  size: number;
  /** Isi berkas teks; `null` untuk biner. */
  textBody: string | null;
  message: string;
  author: string;
  createdAt: string;
}

export interface ClFirmwareRecord {
  id: string;
  /** Id Merk (kolom `brand`; data era Fase 1 yang belum dipetakan masih berisi 'mikrotik'/'ubiquiti'). */
  brandId: string;
  code: string;
  label: string;
  scriptPath: string | null;
  sort: number;
  removedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ClBundleRecord {
  id: string;
  number: number;
  computerHash: string;
  routerHash: string;
  minApp: string;
  manifestJson: string;
  note: string;
  publishedBy: string;
  /** Nomor bundel sumber bila ini hasil mengaktifkan ulang bundel lama. */
  sourceNumber: number | null;
  createdAt: string;
}

type Row = Record<string, string | number | null>;

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

/**
 * Pemetaan bentrok indeks unik (kunci = nama indeks, lihat `mapDuplicateError`). Pesan generik; field mengikuti form admin.
 */
export const CL_CONFLICTS: Record<string, { message: string; field: string }> = {
  cl_files_path_live: { message: 'Nama berkas sudah dipakai', field: 'path' },
  cl_folders_area_path: { message: 'Folder sudah ada', field: 'path' },
  cl_revisions_file_seq: { message: 'Berkas sudah diubah orang lain', field: 'path' },
  cl_firmwares_code_live: { message: 'Kode firmware sudah dipakai', field: 'code' },
  cl_bundles_number: { message: 'Nomor bundel bentrok, coba lagi', field: 'number' },
};

// --- Berkas ----------------------------------------------------------------------------------------------------------

const FILE_COLUMNS = 'id, path, role, kind, head_rev, removed_at, created_at, updated_at';

function toFile(row: Row): ClFileRecord {
  return {
    id: text(row.id),
    path: text(row.path),
    role: text(row.role) as ClRole,
    kind: text(row.kind) as ClKind,
    headRev: Number(row.head_rev),
    removedAt: text(row.removed_at),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  };
}

/** Berkas hidup, urut menurut nama jalur (opsional termasuk yang sudah dihapus). */
export async function listFiles(
  db: Preparer,
  options: { includeRemoved?: boolean } = {},
): Promise<ClFileRecord[]> {
  const where = options.includeRemoved ? '' : " WHERE removed_at = ''";
  const result = await db
    .prepare(`SELECT ${FILE_COLUMNS} FROM cl_files${where} ORDER BY path_key, created_at, id`)
    .all<Row>();
  return result.results.map(toFile);
}

/** Berkas hidup menurut nama jalur (tak peka huruf besar/kecil), atau `null`. */
export async function getFileByPath(db: Preparer, path: string): Promise<ClFileRecord | null> {
  const row = await db
    .prepare(`SELECT ${FILE_COLUMNS} FROM cl_files WHERE path_key = ? AND removed_at = ''`)
    .bind(pathKey(path))
    .first<Row>();
  return row === null ? null : toFile(row);
}

/**
 * Seperti `getFileByPath`, tetapi barisnya dikunci sampai transaksi selesai (pindah, ganti nama, dan hapus menunggu).
 * Pakai di dalam `transaction()`, sebelum mengunci baris firmware.
 */
export async function lockFileByPath(db: Preparer, path: string): Promise<ClFileRecord | null> {
  const row = await db
    .prepare(
      `SELECT ${FILE_COLUMNS} FROM cl_files WHERE path_key = ? AND removed_at = '' FOR UPDATE`,
    )
    .bind(pathKey(path))
    .first<Row>();
  return row === null ? null : toFile(row);
}

/** Berkas menurut id (hidup atau terhapus): pemanggil menilai `removedAt`. */
export async function getFileById(db: Preparer, id: string): Promise<ClFileRecord | null> {
  const row = await db
    .prepare(`SELECT ${FILE_COLUMNS} FROM cl_files WHERE id = ?`)
    .bind(id)
    .first<Row>();
  return row === null ? null : toFile(row);
}

export function insertFileStmt(db: Preparer, file: ClFileRecord): DbStatement {
  return db
    .prepare(
      'INSERT INTO cl_files (id, path, path_key, role, kind, head_rev, removed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(
      file.id,
      file.path,
      pathKey(file.path),
      file.role,
      file.kind,
      file.headRev,
      file.removedAt,
      file.createdAt,
      file.updatedAt,
    );
}

/**
 * Memajukan `head_rev` dari `expected` ke `next` dengan penjaga CAS yang digabung ke UPDATE: bila kepala sudah bukan
 * `expected` (penulis lain menyela), berkas sudah dihapus, atau jalurnya bukan lagi `path` persis (dipindah atau diganti
 * nama), seluruh `batch()` dibatalkan (`CAS_FAIL_SQL`). Pasang PERTAMA di batch (UPDATE mengunci baris, penulis serentak
 * menunggu lalu gagal CAS) dan `insertRevisionStmt` sesudahnya.
 */
export function advanceHeadStmt(
  db: Preparer,
  fileId: string,
  expected: number,
  next: number,
  now: string,
  path: string,
): DbStatement {
  return db
    .prepare(
      `UPDATE cl_files SET head_rev = CASE WHEN head_rev = ? AND removed_at = '' AND path = ? THEN ? ELSE ${CAS_FAIL_SQL} END, updated_at = ? WHERE id = ?`,
    )
    .bind(expected, path, next, now, fileId);
}

/**
 * Penjaga: berkas hidup itu masih berjenis `kind` dengan kepala `headRev`; baris dikunci sampai transaksi selesai. Dipakai
 * penulis yang bergantung pada jenis berkas, karena pengubah biner menjadi teks tidak menaikkan `head_rev`.
 */
export function fileStateGuardStmt(
  db: Preparer,
  fileId: string,
  kind: ClKind,
  headRev: number,
): DbStatement {
  return db
    .prepare(
      `SELECT CASE WHEN COUNT(*) = 1 THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok FROM cl_files WHERE id = ? AND kind = ? AND head_rev = ? AND removed_at = '' FOR UPDATE`,
    )
    .bind(fileId, kind, headRev);
}

/**
 * Penjaga: skrip hidup berjalur PERSIS `path` masih ada (belum dipindah, diganti nama, atau dihapus); barisnya dikunci
 * sampai transaksi selesai. Dipakai penulis yang menautkan firmware ke skrip yang sudah ada; pasang sebelum UPDATE
 * firmware.
 */
export function liveScriptGuardStmt(db: Preparer, path: string): DbStatement {
  return db
    .prepare(
      `SELECT CASE WHEN COUNT(*) = 1 THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok FROM cl_files WHERE path_key = ? AND path = ? AND role = 'script' AND removed_at = '' FOR UPDATE`,
    )
    .bind(pathKey(path), path);
}

/** Menandai berkas dihapus (riwayat revisi tetap). Berkas yang sudah dihapus membatalkan batch (`CAS_FAIL_SQL`). */
export function removeFileStmt(db: Preparer, id: string, now: string): DbStatement {
  return db
    .prepare(
      `UPDATE cl_files SET removed_at = CASE WHEN removed_at = '' THEN ? ELSE ${CAS_FAIL_SQL} END, updated_at = ? WHERE id = ?`,
    )
    .bind(now, now, id);
}

/** Berkas beserta metadata revisi terbarunya (tanpa isi teks). */
export interface ClFileHead {
  file: ClFileRecord;
  revision: ClRevisionRecord;
}

const HEAD_SELECT =
  'f.id, f.path, f.role, f.kind, f.head_rev, f.removed_at, f.created_at, f.updated_at, r.id AS r_id, r.seq, r.sha256, r.size, r.message, r.author, r.created_at AS r_created_at';

function toHead(row: Row): ClFileHead {
  return {
    file: toFile(row),
    revision: {
      id: text(row.r_id),
      fileId: text(row.id),
      seq: Number(row.seq),
      sha256: text(row.sha256),
      size: Number(row.size),
      textBody: null,
      message: text(row.message),
      author: text(row.author),
      createdAt: text(row.r_created_at),
    },
  };
}

/**
 * Penjaga: baris katalog biner `sha256` HARUS ada, dan dikunci (`FOR UPDATE`) sampai transaksi selesai agar penyapu
 * biner yatim (`DELETE` bersyarat) menunggu revisi yang merujuknya tersimpan; hilang = `CAS_FAIL_SQL` membatalkan batch.
 */
export function blobGuardStmt(db: Preparer, sha256: string): DbStatement {
  return db
    .prepare(
      `SELECT CASE WHEN COUNT(*) = 1 THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok FROM cl_blobs WHERE sha256 = ? FOR UPDATE`,
    )
    .bind(sha256);
}

/**
 * Mengunci penghitung `clpath` sampai transaksi selesai: semua penulis jalur (berkas baru, folder baru) berurutan, dan
 * pembacaan biasa SESUDAHNYA di batch yang sama melihat apa yang dikomit pemegang kunci sebelumnya.
 */
export function pathLockStmt(db: Preparer): DbStatement {
  return db.prepare(
    "INSERT INTO counters (`key`, value) VALUES ('clpath', 1) ON DUPLICATE KEY UPDATE value = value + 1",
  );
}

/**
 * Penjaga atomik bentrok berkas-lawan-folder untuk jalur BARU (`a` lawan `a/b`, tak peka huruf besar/kecil), dipasang di
 * batch yang membuat berkas. Pernyataan pertama menaikkan penghitung `clpath` (mengunci barisnya sampai transaksi selesai),
 * jadi dua pembuatan serentak berurutan, dan pernyataan kedua (pembacaan baru setelah kunci diperoleh) melihat berkas
 * yang dikomit pembuat lain. Bentrok = `CAS_FAIL_SQL` (batch batal). Pemeriksaan ramah (`assertNoPathClash`) tetap
 * dilakukan lebih dulu untuk pesan `VALIDATION` yang jelas; ini hanya pagar saat balapan.
 */
export function pathClashGuardStmts(db: Preparer, paths: readonly string[]): DbStatement[] {
  if (paths.length === 0) return [];
  return [
    pathLockStmt(db),
    ...paths.map((path) => {
      const key = pathKey(path);
      return db
        .prepare(
          `SELECT CASE WHEN COUNT(*) = 0 THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok FROM cl_files WHERE removed_at = '' AND path_key <> ? AND (LEFT(path_key, CHAR_LENGTH(?) + 1) = CONCAT(?, '/') OR LEFT(?, CHAR_LENGTH(path_key) + 1) = CONCAT(path_key, '/'))`,
        )
        .bind(key, key, key, key);
    }),
  ];
}

// --- Folder ----------------------------------------------------------------------------------------------------------

export interface ClFolderRecord {
  id: string;
  area: ClArea;
  path: string;
  createdAt: string;
  updatedAt: string;
}

const FOLDER_COLUMNS = 'id, area, path, created_at, updated_at';

/** Semua folder, urut area lalu nama jalur. */
export async function listFolders(db: Preparer): Promise<ClFolderRecord[]> {
  const result = await db
    .prepare(`SELECT ${FOLDER_COLUMNS} FROM cl_folders ORDER BY area, path_key`)
    .all<Row>();
  return result.results.map((row) => ({
    id: text(row.id),
    area: text(row.area) as ClArea,
    path: text(row.path),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  }));
}

function folderValues(folder: ClFolderRecord): string[] {
  return [
    folder.id,
    folder.area,
    folder.path,
    pathKey(folder.path),
    folder.createdAt,
    folder.updatedAt,
  ];
}

const INSERT_FOLDER =
  'INSERT INTO cl_folders (id, area, path, path_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)';

/** Menyisipkan folder; sudah ada di area itu = bentrok indeks unik (`cl_folders_area_path`). */
export function insertFolderStmt(db: Preparer, folder: ClFolderRecord): DbStatement {
  return db.prepare(INSERT_FOLDER).bind(...folderValues(folder));
}

/** Menyisipkan tiap folder bila belum ada di area itu; yang sudah ada dibiarkan. */
export function ensureFolderStmts(
  db: Preparer,
  area: ClArea,
  folders: readonly string[],
  now: string,
): DbStatement[] {
  return folders.map((path) =>
    db
      .prepare(`${INSERT_FOLDER} ON DUPLICATE KEY UPDATE id = id`)
      .bind(...folderValues({ id: newId(), area, path, createdAt: now, updatedAt: now })),
  );
}

/**
 * Penjaga batas folder (spek §7.1): gagal (`CAS_FAIL_SQL`) bila `chain` (semua folder yang harus ada di area itu, beserta
 * induknya) akan menambah folder dan jumlahnya melewati `CL_FOLDERS_MAX`. Pasang sesudah `pathLockStmt` dan SEBELUM
 * penyisipan folder. Pembacaannya mengunci (`FOR UPDATE`) agar melihat folder yang sudah di-commit penulis sebelumnya.
 */
export function folderLimitGuardStmts(
  db: Preparer,
  area: ClArea,
  chain: readonly string[],
): DbStatement[] {
  const keys = [...new Set(chain.map(pathKey))];
  if (keys.length === 0) return [];
  const present = `COALESCE(SUM(area = ? AND path_key IN (${keys.map(() => '?').join(', ')})), 0)`;
  return [
    db
      .prepare(
        `SELECT CASE WHEN ? - ${present} <= 0 OR COUNT(*) + ? - ${present} <= ? THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok FROM cl_folders FOR UPDATE`,
      )
      .bind(keys.length, area, ...keys, keys.length, area, ...keys, CL_FOLDERS_MAX),
  ];
}

/**
 * Penjaga: tiap folder harus ada di area itu dengan penulisan PERSIS (huruf besar/kecil sama). Gagal bila penulis lain
 * lebih dulu membuat folder yang sama dengan penulisan berbeda (`CAS_FAIL_SQL`). Pasang sesudah `ensureFolderStmts`.
 */
export function folderCasingGuardStmts(
  db: Preparer,
  area: ClArea,
  folders: readonly string[],
): DbStatement[] {
  return folders.map((path) =>
    db
      .prepare(
        `SELECT CASE WHEN COUNT(*) = 1 THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok FROM cl_folders WHERE area = ? AND path_key = ? AND path = ?`,
      )
      .bind(area, pathKey(path), path),
  );
}

/**
 * Penjaga: tak boleh ada jalur yang sekaligus berkas hidup dan folder (area mana pun). Pasang SESUDAH penyisipan berkas
 * atau folder di batch yang sama, dengan `pathLockStmt` sudah dipasang sebelumnya.
 */
export function folderFileGuardStmts(db: Preparer, paths: readonly string[]): DbStatement[] {
  return paths.map((path) => {
    const key = pathKey(path);
    return db
      .prepare(
        `SELECT CASE WHEN (SELECT COUNT(*) FROM cl_files WHERE removed_at = '' AND path_key = ?) = 0 OR (SELECT COUNT(*) FROM cl_folders WHERE path_key = ?) = 0 THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok`,
      )
      .bind(key, key);
  });
}

// --- Berkas (lanjutan) -----------------------------------------------------------------------------------------------

/** Jumlah berkas hidup (batas `CL_FILES_MAX` per draf). */
export async function countLiveFiles(db: Preparer): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM cl_files WHERE removed_at = ''")
    .first<Row>();
  return Number(row?.n ?? 0);
}

/** Berkas hidup (opsional termasuk terhapus) dengan metadata revisi terbaru, urut nama jalur. */
export async function listFileHeads(
  db: Preparer,
  options: { includeRemoved?: boolean } = {},
): Promise<ClFileHead[]> {
  const where = options.includeRemoved ? '' : " WHERE f.removed_at = ''";
  const result = await db
    .prepare(
      `SELECT ${HEAD_SELECT} FROM cl_files f JOIN cl_revisions r ON r.file_id = f.id AND r.seq = f.head_rev${where} ORDER BY f.path_key, f.created_at, f.id`,
    )
    .all<Row>();
  return result.results.map(toHead);
}

/** Satu berkas (hidup atau terhapus) dengan metadata revisi terbarunya. */
export async function getFileHead(db: Preparer, id: string): Promise<ClFileHead | null> {
  const row = await db
    .prepare(
      `SELECT ${HEAD_SELECT} FROM cl_files f JOIN cl_revisions r ON r.file_id = f.id AND r.seq = f.head_rev WHERE f.id = ?`,
    )
    .bind(id)
    .first<Row>();
  return row === null ? null : toHead(row);
}

// --- Revisi (append-only) --------------------------------------------------------------------------------------------

const REVISION_COLUMNS = 'id, file_id, seq, sha256, size, text_body, message, author, created_at';

function toRevision(row: Row): ClRevisionRecord {
  return {
    id: text(row.id),
    fileId: text(row.file_id),
    seq: Number(row.seq),
    sha256: text(row.sha256),
    size: Number(row.size),
    textBody: row.text_body === null ? null : text(row.text_body),
    message: text(row.message),
    author: text(row.author),
    createdAt: text(row.created_at),
  };
}

/** Isi teks revisi mana pun ber-`sha256` itu (isi sama = teks sama), atau `null` bila tak ada revisi teksnya. */
export async function revisionText(db: Preparer, sha256: string): Promise<string | null> {
  const row = await db
    .prepare(
      'SELECT text_body AS body FROM cl_revisions WHERE sha256 = ? AND text_body IS NOT NULL LIMIT 1',
    )
    .bind(sha256)
    .first<Row>();
  return row === null ? null : text(row.body);
}

export function insertRevisionStmt(db: Preparer, revision: ClRevisionRecord): DbStatement {
  return db
    .prepare(`INSERT INTO cl_revisions (${REVISION_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(
      revision.id,
      revision.fileId,
      revision.seq,
      revision.sha256,
      revision.size,
      revision.textBody,
      revision.message,
      revision.author,
      revision.createdAt,
    );
}

/** Revisi satu berkas, terbaru dulu. */
export async function listRevisions(
  db: Preparer,
  fileId: string,
  limit = 200,
): Promise<ClRevisionRecord[]> {
  const result = await db
    .prepare(
      `SELECT ${REVISION_COLUMNS} FROM cl_revisions WHERE file_id = ? ORDER BY seq DESC LIMIT ?`,
    )
    .bind(fileId, limit)
    .all<Row>();
  return result.results.map(toRevision);
}

export async function getRevision(
  db: Preparer,
  fileId: string,
  seq: number,
): Promise<ClRevisionRecord | null> {
  const row = await db
    .prepare(`SELECT ${REVISION_COLUMNS} FROM cl_revisions WHERE file_id = ? AND seq = ?`)
    .bind(fileId, seq)
    .first<Row>();
  return row === null ? null : toRevision(row);
}

// --- Firmware --------------------------------------------------------------------------------------------------------

const FIRMWARE_COLUMNS =
  'id, brand, code, label, script_path, sort, removed_at, created_at, updated_at';

function toFirmware(row: Row): ClFirmwareRecord {
  return {
    id: text(row.id),
    brandId: text(row.brand),
    code: text(row.code),
    label: text(row.label),
    scriptPath: row.script_path === null ? null : text(row.script_path),
    sort: Number(row.sort),
    removedAt: text(row.removed_at),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  };
}

/** Firmware hidup menurut merk, urutan tampil, lalu kode (opsional termasuk yang sudah dihapus). */
export async function firmwareRows(
  db: Preparer,
  options: { includeRemoved?: boolean } = {},
): Promise<ClFirmwareRecord[]> {
  const where = options.includeRemoved ? '' : " WHERE removed_at = ''";
  const result = await db
    .prepare(
      `SELECT ${FIRMWARE_COLUMNS} FROM cl_firmwares${where} ORDER BY brand, sort, code, created_at, id`,
    )
    .all<Row>();
  return result.results.map(toFirmware);
}

// --- Bundel ----------------------------------------------------------------------------------------------------------

const BUNDLE_COLUMNS =
  'id, number, computer_hash, router_hash, min_app, manifest_json, note, published_by, source_number, created_at';

function toBundle(row: Row): ClBundleRecord {
  return {
    id: text(row.id),
    number: Number(row.number),
    computerHash: text(row.computer_hash),
    routerHash: text(row.router_hash),
    minApp: text(row.min_app),
    manifestJson: text(row.manifest_json),
    note: text(row.note),
    publishedBy: text(row.published_by),
    sourceNumber: row.source_number === null ? null : Number(row.source_number),
    createdAt: text(row.created_at),
  };
}

/** Bundel terbit terbaru (nomor terbesar), atau `null` bila belum pernah terbit. */
export async function latestBundle(db: Db | Preparer): Promise<ClBundleRecord | null> {
  const row = await db
    .prepare(`SELECT ${BUNDLE_COLUMNS} FROM cl_bundles ORDER BY number DESC LIMIT 1`)
    .first<Row>();
  return row === null ? null : toBundle(row);
}

export async function getBundleByNumber(
  db: Preparer,
  number: number,
): Promise<ClBundleRecord | null> {
  const row = await db
    .prepare(`SELECT ${BUNDLE_COLUMNS} FROM cl_bundles WHERE number = ?`)
    .bind(number)
    .first<Row>();
  return row === null ? null : toBundle(row);
}

// --- Firmware: akses dan penjaga terhadap Item -----------------------------------------------------------------------

/** Firmware menurut id (hidup atau terhapus); pemanggil menilai `removedAt`. */
export async function getFirmwareById(db: Preparer, id: string): Promise<ClFirmwareRecord | null> {
  const row = await db
    .prepare(`SELECT ${FIRMWARE_COLUMNS} FROM cl_firmwares WHERE id = ?`)
    .bind(id)
    .first<Row>();
  return row === null ? null : toFirmware(row);
}

/** Firmware HIDUP yang barisnya dikunci sampai transaksi selesai; isinya yang terbaru, bukan snapshot transaksi. */
export async function lockFirmwareById(db: Preparer, id: string): Promise<ClFirmwareRecord | null> {
  const row = await db
    .prepare(
      `SELECT ${FIRMWARE_COLUMNS} FROM cl_firmwares WHERE id = ? AND removed_at = '' FOR UPDATE`,
    )
    .bind(id)
    .first<Row>();
  return row === null ? null : toFirmware(row);
}

/** Apakah ada firmware HIDUP untuk Merk `brandId` dengan `code`? (Pembacaan biasa: kepastian saat komit dijaga `firmwareKeyGuardStmt`.) */
export async function firmwareExists(
  db: Preparer,
  brandId: string,
  code: string,
): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS ok FROM cl_firmwares WHERE brand = ? AND code = ? AND removed_at = ''")
    .bind(brandId, code)
    .first<Row>();
  return row !== null;
}

/**
 * Penjaga atomik penulisan item yang menyetel `firmware`: pernyataan di dalam `batch()` yang MENGUNCI baris firmware
 * hidup (`COUNT(*) ... FOR UPDATE`: menunggu transaksi hapus/ubah yang sedang berjalan sampai COMMIT, dan menahan
 * penghapusan sampai batch ini selesai) lalu gagal dengan `CAS_FAIL_SQL` (batch batal, `runCas` memuat ulang dan
 * `resolveItemFirmware` menolak dengan `VALIDATION`) bila firmware itu tak ada atau sudah dihapus. Pola `brandKeyGuardStmt`.
 */
export function firmwareKeyGuardStmt(db: Preparer, brandId: string, code: string): DbStatement {
  return db
    .prepare(
      `SELECT CASE WHEN COUNT(*) = 1 THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok FROM cl_firmwares WHERE brand = ? AND code = ? AND removed_at = '' FOR UPDATE`,
    )
    .bind(brandId, code);
}

/** Jumlah item HIDUP milik Merk `brandId` yang memakai firmware `code` (Merk terhapus tetap pemilik item). */
export async function countItemsUsingFirmware(
  db: Preparer,
  brandId: string,
  code: string,
): Promise<number> {
  const row = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM items i WHERE i.deleted_at = '' AND i.brand_id = ? AND i.firmware = ?",
    )
    .bind(brandId, code)
    .first<Row>();
  return Number(row?.n ?? 0);
}

/** Pemakaian firmware oleh item hidup: kunci `"<brandId>:<code>"` -> jumlah item. */
export async function firmwareUseCounts(db: Preparer): Promise<Map<string, number>> {
  const result = await db
    .prepare(
      "SELECT i.brand_id AS brand_id, i.firmware AS code, COUNT(*) AS n FROM items i WHERE i.deleted_at = '' AND i.firmware <> '' GROUP BY i.brand_id, i.firmware",
    )
    .all<Row>();
  return new Map(
    result.results.map((row) => [`${text(row.brand_id)}:${text(row.code)}`, Number(row.n)]),
  );
}

/** Nama Merk HIDUP menurut id (id yang tak hidup tak ada di peta). */
export async function liveBrandNames(
  db: Preparer,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const marks = unique.map(() => '?').join(', ');
  const result = await db
    .prepare(`SELECT b.id, b.name FROM brands b WHERE ${liveWhere('b')} AND b.id IN (${marks})`)
    .bind(...unique)
    .all<Row>();
  return new Map(result.results.map((row) => [text(row.id), text(row.name)]));
}

/**
 * Mengunci baris Merk HIDUP (`FOR UPDATE`) di dalam transaksi penulis firmware atau profil, lalu mengembalikan nama
 * Merk yang hidup. Penghapus Merk (`brandRemoveGuardStmts`) mengunci baris yang sama, sehingga tepat satu pemenang:
 * penulis menahan penghapusan sampai komit (dan penghapus melihat firmware/profil barunya), atau Merk sudah terhapus
 * lebih dulu dan penulis melihatnya tak hidup. Id diurutkan agar penguncian banyak Merk tak saling mengunci silang.
 */
export async function lockLiveBrands(
  db: Preparer,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(ids)].sort();
  if (unique.length === 0) return new Map();
  const names = new Map<string, string>();
  for (const id of unique) {
    const row = await db
      .prepare(`SELECT b.id, b.name FROM brands b WHERE b.id = ? AND ${liveWhere('b')} FOR UPDATE`)
      .bind(id)
      .first<Row>();
    if (row !== null) names.set(text(row.id), text(row.name));
  }
  return names;
}

/**
 * Pagar penulis profil di awal batch: mengunci baris tiap Merk yang disebut (urut id) dan membatalkan batch
 * (`CAS_FAIL_SQL`) bila ada yang tak hidup lagi. Pasangan `brandRemoveGuardStmts`: lihat `lockLiveBrands`.
 */
export function brandLiveGuardStmts(db: Preparer, brandIds: readonly string[]): DbStatement[] {
  return [...new Set(brandIds)]
    .sort()
    .map((id) =>
      db
        .prepare(
          `SELECT CASE WHEN COUNT(*) = 1 THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok FROM brands WHERE id = ? AND deleted_at = '' FOR UPDATE`,
        )
        .bind(id),
    );
}

/**
 * Pagar penghapusan Merk di awal batch: pernyataan pertama mengunci baris Merk (menunggu penulis firmware/profil yang
 * sedang berjalan sampai komit), pernyataan kedua (pembacaan baru setelah kunci) membatalkan batch (`CAS_FAIL_SQL`)
 * bila kini ada firmware hidup atau profil di draf `settings.json` terbaru yang menyebut Merk itu.
 */
export function brandRemoveGuardStmts(db: Preparer, brandId: string): DbStatement[] {
  return [
    db.prepare('SELECT id FROM brands WHERE id = ? FOR UPDATE').bind(brandId),
    db
      .prepare(
        `SELECT CASE WHEN (SELECT COUNT(*) FROM cl_firmwares WHERE brand = ? AND removed_at = '') = 0 AND (SELECT COUNT(*) FROM cl_files f JOIN cl_revisions r ON r.file_id = f.id AND r.seq = f.head_rev WHERE f.path_key = ? AND f.removed_at = '' AND JSON_SEARCH(CONVERT(r.text_body USING utf8mb4), 'one', ?, NULL, '$.profiles[*].brandId') IS NOT NULL) = 0 THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok`,
      )
      .bind(brandId, pathKey(SETTINGS_PATH), brandId),
  ];
}

/**
 * Apakah Merk `brandId` masih dipakai Country Lock: punya firmware hidup, atau disebut `profiles[].brandId` di draf
 * `settings.json` terbaru. Pembacaan profil sengaja longgar (JSON apa adanya, tanpa validasi skema): dokumen skema 1 atau
 * yang rusak tidak menyebut profil sehingga tidak menahan siapa pun.
 */
export async function brandUsedByCountryLock(db: Preparer, brandId: string): Promise<boolean> {
  const firmware = await db
    .prepare("SELECT 1 AS ok FROM cl_firmwares WHERE brand = ? AND removed_at = '' LIMIT 1")
    .bind(brandId)
    .first<Row>();
  if (firmware !== null) return true;
  const row = await db
    .prepare(
      "SELECT r.text_body FROM cl_files f JOIN cl_revisions r ON r.file_id = f.id AND r.seq = f.head_rev WHERE f.path_key = ? AND f.removed_at = ''",
    )
    .bind(pathKey(SETTINGS_PATH))
    .first<Row>();
  if (row === null || row.text_body === null) return false;
  try {
    const root: unknown = JSON.parse(text(row.text_body));
    const profiles = (root as { profiles?: unknown } | null)?.profiles;
    return (
      Array.isArray(profiles) &&
      profiles.some((p) => (p as { brandId?: unknown } | null)?.brandId === brandId)
    );
  } catch {
    return false;
  }
}

// --- Bundel: pembacaan massal, sidik jari draf, dan penulisan -------------------------------------------------------

/** Berkas hidup beserta revisi terbarunya DAN isi teksnya, dimuat dalam SATU kueri (satu snapshot yang konsisten). */
export interface ClFileHeadWithText extends ClFileHead {
  /** Isi teks revisi terbaru; `null` untuk biner. */
  text: string | null;
}

export async function listLiveFilesWithText(db: Preparer): Promise<ClFileHeadWithText[]> {
  const result = await db
    .prepare(
      `SELECT ${HEAD_SELECT}, r.text_body FROM cl_files f JOIN cl_revisions r ON r.file_id = f.id AND r.seq = f.head_rev WHERE f.removed_at = '' ORDER BY f.path_key, f.created_at, f.id`,
    )
    .all<Row>();
  return result.results.map((row) => ({
    ...toHead(row),
    text: row.text_body === null ? null : text(row.text_body),
  }));
}

// Sidik jari draf tanpa `GROUP_CONCAT` (yang memotong diam-diam di `group_concat_max_len`): jumlah baris + DUA jumlah potongan
// 48-bit dari MD5 tiap baris (urutan baris tak berpengaruh karena id ikut di teks baris). Tanpa batas panjang. Teks baris
// firmware memuat `updated_at`, jadi ubah lalu kembalikan (A->B->A) tetap menghasilkan nilai lain; berkas memuat
// `head_rev` yang hanya naik.
const fingerprintOf = (rowText: string): string =>
  `CONCAT(COUNT(*), ':', COALESCE(SUM(CAST(CONV(SUBSTR(MD5(${rowText}), 1, 12), 16, 10) AS UNSIGNED)), 0), ':', COALESCE(SUM(CAST(CONV(SUBSTR(MD5(${rowText}), 13, 12), 16, 10) AS UNSIGNED)), 0))`;
// `path` dan `role` ikut: pindah atau ganti nama tidak menaikkan `head_rev`.
const FILES_FP_EXPR = fingerprintOf("CONCAT_WS('|', f.id, f.path, f.role, f.head_rev, r.sha256)");
const FILES_FP_FROM =
  "FROM cl_files f JOIN cl_revisions r ON r.file_id = f.id AND r.seq = f.head_rev WHERE f.removed_at = ''";
const FIRMWARES_FP_EXPR = fingerprintOf(
  "CONCAT_WS('|', id, brand, code, label, IFNULL(script_path, ''), sort, updated_at)",
);
const FIRMWARES_FP_FROM = "FROM cl_firmwares WHERE removed_at = ''";

/** Sidik jari draf: berkas hidup (id, jalur, peran, nomor revisi terbaru, sha256) dan firmware hidup (seluruh isi baris). */
export interface DraftFingerprint {
  files: string;
  firmwares: string;
}

/**
 * Membaca sidik jari draf (tanpa kunci). Dibaca SEBELUM isi draf dimuat: perubahan di antaranya membuat sidik jari
 * lebih tua daripada isi, sehingga `draftGuardStmts` menggagalkan penerbitan (aman, lalu diulang).
 */
export async function draftFingerprint(db: Preparer): Promise<DraftFingerprint> {
  const files = await db.prepare(`SELECT ${FILES_FP_EXPR} AS fp ${FILES_FP_FROM}`).first<Row>();
  const firmwares = await db
    .prepare(`SELECT ${FIRMWARES_FP_EXPR} AS fp ${FIRMWARES_FP_FROM}`)
    .first<Row>();
  return { files: text(files?.fp), firmwares: text(firmwares?.fp) };
}

/**
 * Penjaga atomik penerbitan: mengunci (`FOR UPDATE`) baris berkas dan firmware hidup lalu membatalkan `batch()`
 * (`CAS_FAIL_SQL`) bila sidik jarinya bukan `expected`, sehingga bundel selalu berisi persis draf yang divalidasi dan
 * penyimpanan berkas serentak menunggu sampai penerbitan selesai.
 */
export function draftGuardStmts(db: Preparer, expected: DraftFingerprint): DbStatement[] {
  return [
    db
      .prepare(
        `SELECT CASE WHEN ${FILES_FP_EXPR} = ? THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok ${FILES_FP_FROM} FOR UPDATE`,
      )
      .bind(expected.files),
    db
      .prepare(
        `SELECT CASE WHEN ${FIRMWARES_FP_EXPR} = ? THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok ${FIRMWARES_FP_FROM} FOR UPDATE`,
      )
      .bind(expected.firmwares),
  ];
}

/** Isi teks `settings.json` yang dirujuk bundel `bundleId` (revisi ber-sha256 itu), atau `null` bila tak ditemukan. */
export async function bundleSettingsText(db: Preparer, bundleId: string): Promise<string | null> {
  const row = await db
    .prepare(
      "SELECT r.text_body AS body FROM cl_bundle_files b JOIN cl_files f ON f.path = b.path JOIN cl_revisions r ON r.file_id = f.id AND r.sha256 = b.sha256 WHERE b.bundle_id = ? AND b.role = 'settings' AND r.text_body IS NOT NULL LIMIT 1",
    )
    .bind(bundleId)
    .first<Row>();
  return row === null ? null : text(row.body);
}

/** Bundel terbit, nomor terbesar dulu. */
export async function listBundles(db: Preparer, limit = 100): Promise<ClBundleRecord[]> {
  const result = await db
    .prepare(`SELECT ${BUNDLE_COLUMNS} FROM cl_bundles ORDER BY number DESC LIMIT ?`)
    .bind(limit)
    .all<Row>();
  return result.results.map(toBundle);
}

export function insertBundleStmt(db: Preparer, bundle: ClBundleRecord): DbStatement {
  return db
    .prepare(`INSERT INTO cl_bundles (${BUNDLE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(
      bundle.id,
      bundle.number,
      bundle.computerHash,
      bundle.routerHash,
      bundle.minApp,
      bundle.manifestJson,
      bundle.note,
      bundle.publishedBy,
      bundle.sourceNumber,
      bundle.createdAt,
    );
}

/** Foto berkas bundel (satu INSERT banyak baris; maks. `CL_FILES_MAX` baris). `fileId` kosong = tak diketahui. */
export function insertBundleFilesStmt(
  db: Preparer,
  bundleId: string,
  files: { path: string; role: ClRole; sha256: string; size: number; fileId?: string }[],
): DbStatement {
  const values = files.map(() => '(?, ?, ?, ?, ?, ?)').join(', ');
  const binds: (string | number)[] = [];
  for (const file of files) {
    binds.push(bundleId, file.path, file.role, file.sha256, file.size, file.fileId ?? '');
  }
  return db
    .prepare(
      `INSERT INTO cl_bundle_files (bundle_id, path, role, sha256, size, file_id) VALUES ${values}`,
    )
    .bind(...binds);
}

/** Identitas berkas pada satu bundel (jalur -> id berkas); baris tanpa identitas tidak dimuat. */
export async function bundleFileIds(db: Preparer, bundleId: string): Promise<Map<string, string>> {
  const result = await db
    .prepare("SELECT path, file_id FROM cl_bundle_files WHERE bundle_id = ? AND file_id <> ''")
    .bind(bundleId)
    .all<Row>();
  return new Map(result.results.map((row) => [text(row.path), text(row.file_id)]));
}

/** Baris bundel yang belum punya identitas berkas, beserta waktu terbit bundelnya. */
export async function bundleFilesWithoutId(
  db: Preparer,
): Promise<{ bundleId: string; path: string; sha256: string; publishedAt: string }[]> {
  const result = await db
    .prepare(
      "SELECT b.bundle_id, b.path, b.sha256, x.created_at FROM cl_bundle_files b JOIN cl_bundles x ON x.id = b.bundle_id WHERE b.file_id = ''",
    )
    .all<Row>();
  return result.results.map((row) => ({
    bundleId: text(row.bundle_id),
    path: text(row.path),
    sha256: text(row.sha256),
    publishedAt: text(row.created_at),
  }));
}

/** Semua revisi berkas (hidup maupun terhapus) pada kunci jalur itu; dicari lewat `path_key` yang berindeks. */
export async function revisionsAtPathKeys(
  db: Preparer,
  keys: readonly string[],
): Promise<{ fileId: string; path: string; createdAt: string; sha256: string }[]> {
  if (keys.length === 0) return [];
  const result = await db
    .prepare(
      `SELECT f.id, f.path, f.created_at, r.sha256 FROM cl_files f JOIN cl_revisions r ON r.file_id = f.id WHERE f.path_key IN (${keys.map(() => '?').join(', ')})`,
    )
    .bind(...keys)
    .all<Row>();
  return result.results.map((row) => ({
    fileId: text(row.id),
    path: text(row.path),
    createdAt: text(row.created_at),
    sha256: text(row.sha256),
  }));
}

export function setBundleFileIdStmt(
  db: Preparer,
  target: { bundleId: string; path: string; fileId: string },
): DbStatement {
  return db
    .prepare(
      "UPDATE cl_bundle_files SET file_id = ? WHERE bundle_id = ? AND path = ? AND file_id = ''",
    )
    .bind(target.fileId, target.bundleId, target.path);
}

/**
 * Memesan nomor bundel berikutnya lewat penghitung CAS di `counters` (kunci `clbundle`; pola `reserveDispatchNumber`):
 * `statements` WAJIB ikut `batch()` penulisnya. Penerbit serentak yang kalah memicu `CAS_FAIL_SQL` (diulang pemanggil),
 * dan UNIQUE `cl_bundles.number` menjadi jaring kedua. Tanpa baris penghitung, urutan dilanjutkan dari nomor tertinggi.
 * WAJIB dipanggil SEBELUM membaca bundel terakhir yang dibandingkan: penghitung sekaligus menjadi versi daftar bundel,
 * sehingga CAS yang lolos membuktikan tak ada bundel terbit sejak pemeriksaan itu. Dipesan sesudahnya, isi yang sama
 * dapat terbit dua kali dengan nomor berurutan.
 */
export async function reserveBundleNumber(
  db: Preparer,
): Promise<{ number: number; statements: DbStatement[] }> {
  const row = await db
    .prepare('SELECT value FROM counters WHERE `key` = ?')
    .bind('clbundle')
    .first<Row>();
  let base: number;
  let expected: number;
  if (row) {
    base = Number(row.value);
    expected = base;
  } else {
    const max = await db.prepare('SELECT MAX(number) AS m FROM cl_bundles').first<Row>();
    base = max?.m === null || max?.m === undefined ? 0 : Number(max.m);
    expected = -1;
  }
  return {
    number: base + 1,
    statements: [
      db
        .prepare(
          `INSERT INTO counters (\`key\`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = CASE WHEN value = ? THEN VALUES(value) ELSE ${CAS_FAIL_SQL} END`,
        )
        .bind('clbundle', base + 1, expected),
    ],
  };
}
