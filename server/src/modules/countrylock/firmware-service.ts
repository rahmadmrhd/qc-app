import { writeAudit } from '@server/core/audit';
import type { ActorRef } from '@server/core/context';
import { DbError, type DbTx } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { appError, staleError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { liveWhere } from '@server/core/soft-delete';
import { readObject } from '@server/core/validate';
import { mapDuplicateError } from '@server/modules/access/repo';
import type {
  ClFirmwareDto,
  ClFirmwareOptionDto,
  ListClFirmwareOptionsInput,
  RemoveClFirmwareInput,
  SaveClFirmwareInput,
} from '@shared/contract';
import { CL_PATH_MAX, type ClDriver, FIRMWARE_CODE_MAX, pathKey } from '@shared/countrylock-bundle';
import { hasControlChars } from '@shared/text';
import {
  CL_CONFLICTS,
  type ClFirmwareRecord,
  countItemsUsingFirmware,
  firmwareRows,
  firmwareUseCounts,
  getFirmwareById,
  liveBrandNames,
  lockFileByPath,
  lockFirmwareById,
  lockLiveBrands,
} from './repo';

const DRIVERS: readonly ClDriver[] = ['mikrotik', 'ubiquiti'];
const LABEL_MAX = 120;
const MAX_ID_LENGTH = 100;
const STALE_MESSAGE = 'Firmware sudah diubah orang lain. Muat ulang lalu coba lagi.';
const NOT_FOUND_MESSAGE = 'Firmware tidak ditemukan';
const IN_USE_MESSAGE = 'Firmware masih dipakai item';
const BRAND_NOT_FOUND_MESSAGE = 'Merk tidak ditemukan';

// --- Validasi ----------------------------------------------------------------------------------------------------

export function validateListFirmwareOptions(raw: unknown): ListClFirmwareOptionsInput {
  const reader = readObject(raw);
  const rawBrand = reader.raw('brand');
  const brandId = reader.str('brandId', { max: MAX_ID_LENGTH });
  let brand: ClDriver | undefined;
  if (rawBrand !== undefined && rawBrand !== null) {
    if (typeof rawBrand !== 'string' || !DRIVERS.includes(rawBrand as ClDriver)) {
      reader.fail('brand', 'Merk tidak dikenal');
    } else {
      brand = rawBrand as ClDriver;
    }
  }
  if (brandId === '' && brand === undefined) reader.fail('brandId', 'Merk wajib dipilih');
  reader.done();
  return { ...(brandId === '' ? {} : { brandId }), ...(brand === undefined ? {} : { brand }) };
}

export function validateRemoveClFirmware(raw: unknown): RemoveClFirmwareInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: MAX_ID_LENGTH });
  reader.done();
  return { id };
}

export function validateSaveClFirmware(raw: unknown): SaveClFirmwareInput {
  const reader = readObject(raw);
  const id = reader.optionalId('id');
  const brandId = reader.str('brandId', { required: true, max: MAX_ID_LENGTH });
  const code = reader.str('code', { required: true, max: FIRMWARE_CODE_MAX });
  if (code !== '' && hasControlChars(code)) reader.fail('code', 'Kode firmware tidak valid');
  const label = reader.str('label', { required: true, max: LABEL_MAX });
  if (label !== '' && hasControlChars(label)) reader.fail('label', 'Label firmware tidak valid');
  const rawScript = reader.raw('scriptPath');
  let scriptPath: string | null = null;
  if (rawScript !== null && rawScript !== undefined) {
    if (
      typeof rawScript !== 'string' ||
      rawScript.trim() === '' ||
      rawScript.length > CL_PATH_MAX
    ) {
      reader.fail('scriptPath', 'Jalur skrip tidak valid');
    } else {
      scriptPath = rawScript;
    }
  }
  // Klien lama masih mengirim `parallel` (kini melekat pada Tipe) dan `sort` (firmware kini urut menurut label): dibaca
  // agar tak dianggap kunci asing, nilainya diabaikan.
  reader.raw('parallel');
  reader.raw('sort');
  const expectedUpdatedAt = reader.str('expectedUpdatedAt', { max: 40 });
  reader.done();
  return {
    ...(id === undefined ? {} : { id }),
    brandId,
    code,
    label,
    scriptPath,
    ...(expectedUpdatedAt === '' ? {} : { expectedUpdatedAt }),
  };
}

// --- Pembacaan ---------------------------------------------------------------------------------------------------

function toDto(
  record: ClFirmwareRecord,
  inUseCount: number,
  brandNames: ReadonlyMap<string, string>,
): ClFirmwareDto {
  const brandName = brandNames.get(record.brandId);
  return {
    id: record.id,
    brandId: record.brandId,
    brandName: brandName ?? '',
    code: record.code,
    label: record.label,
    scriptPath: record.scriptPath,
    sort: record.sort,
    inUseCount,
    updatedAt: record.updatedAt,
    ...(brandName === undefined ? { unmapped: true } : {}),
  };
}

/** Urutan firmware dalam satu Merk: label (tak peka huruf, angka berurutan), lalu kode. */
export function compareByLabel(
  a: { label: string; code: string },
  b: { label: string; code: string },
): number {
  return (
    a.label.localeCompare(b.label, 'id', { sensitivity: 'base', numeric: true }) ||
    a.code.localeCompare(b.code)
  );
}

/** Daftar firmware hidup, urut nama Merk (yang belum terpetakan di akhir), label, lalu kode. */
export async function listClFirmwares(env: Env): Promise<ClFirmwareDto[]> {
  const [rows, counts] = await Promise.all([firmwareRows(env.DB), firmwareUseCounts(env.DB)]);
  const names = await liveBrandNames(
    env.DB,
    rows.map((row) => row.brandId),
  );
  const orderKey = (row: ClFirmwareRecord): string => names.get(row.brandId) ?? `￿${row.brandId}`;
  return [...rows]
    .sort(
      (a, b) =>
        orderKey(a).localeCompare(orderKey(b)) ||
        a.brandId.localeCompare(b.brandId) ||
        compareByLabel(a, b) ||
        a.id.localeCompare(b.id),
    )
    .map((row) => toDto(row, counts.get(`${row.brandId}:${row.code}`) ?? 0, names));
}

/**
 * Pilihan firmware untuk form Item: hanya yang hidup pada Merk itu, urut label (lalu kode) dalam tiap Merk. `brandId` menang;
 * `brand` (klien lama: kunci 'mikrotik'/'ubiquiti') diterjemahkan ke Merk hidup berkunci itu (yang tertua), dan baris
 * lama yang belum dipetakan (kolom masih berisi kunci itu) ikut terbaca.
 */
export async function listFirmwareOptions(
  env: Env,
  input: ListClFirmwareOptionsInput,
): Promise<ClFirmwareOptionDto[]> {
  const wanted = new Set<string>();
  if (input.brandId !== undefined) {
    wanted.add(input.brandId);
  } else if (input.brand !== undefined) {
    wanted.add(input.brand);
    const brand = await env.DB.prepare(
      `SELECT b.id FROM brands b WHERE b.\`key\` = ? AND ${liveWhere('b')} ORDER BY b.created_at, b.id LIMIT 1`,
    )
      .bind(input.brand)
      .first<{ id: string }>();
    if (brand !== null) wanted.add(brand.id);
  }
  const rows = (await firmwareRows(env.DB)).filter((row) => wanted.has(row.brandId));
  // Kelompok Merk mengikuti urutan repo (id Merk dan kunci lama bisa sama-sama terpilih); di dalamnya urut label.
  const brandOrder = [...new Set(rows.map((row) => row.brandId))];
  return rows
    .sort(
      (a, b) =>
        brandOrder.indexOf(a.brandId) - brandOrder.indexOf(b.brandId) || compareByLabel(a, b),
    )
    .map((row) => ({ code: row.code, label: row.label }));
}

// --- Penulisan ---------------------------------------------------------------------------------------------------

/** Kolom firmware untuk snapshot audit. */
function snapshotOf(record: ClFirmwareRecord) {
  return {
    brandId: record.brandId,
    code: record.code,
    label: record.label,
    scriptPath: record.scriptPath,
  };
}

/** Penulisan di dalam transaksi: galat duplikat indeks `cl_firmwares_code_live` dipetakan ke `CONFLICT`. */
async function writeFirmware<T>(env: Env, run: (tx: DbTx) => Promise<T>): Promise<T> {
  try {
    return await env.DB.transaction(run);
  } catch (error) {
    if (error instanceof DbError) throw mapDuplicateError(error, CL_CONFLICTS);
    throw error;
  }
}

/** Nama Merk untuk target audit; id bila Merk tak hidup. */
async function auditTarget(tx: DbTx, record: ClFirmwareRecord): Promise<string> {
  const names = await liveBrandNames(tx, [record.brandId]);
  return `${names.get(record.brandId) ?? record.brandId}/${record.code}`;
}

/**
 * Menyimpan firmware (baru bila tanpa `id`). Merk harus hidup (`VALIDATION`); kode unik per Merk di antara firmware hidup
 * (`CONFLICT`); `scriptPath` harus berkas HIDUP berperan `script`; mengganti kode atau Merk firmware yang dipakai item =
 * `CONFLICT`. Pembaruan mengunci baris firmware (`FOR UPDATE`) sebelum menghitung item pemakai, sehingga `items.save`
 * yang serentak (yang dijaga `firmwareKeyGuardStmt`) tak dapat menyelip di antara hitungan dan penulisan.
 */
export async function saveClFirmware(
  env: Env,
  input: SaveClFirmwareInput,
  actor: ActorRef,
): Promise<ClFirmwareDto> {
  return writeFirmware(env, async (tx) => {
    // Mengunci baris Merk: penghapusan Merk serentak menunggu komit ini (atau Merk sudah terhapus dan kita menolak).
    const names = await lockLiveBrands(tx, [input.brandId]);
    if (!names.has(input.brandId)) {
      throw appError('VALIDATION', BRAND_NOT_FOUND_MESSAGE, { brandId: BRAND_NOT_FOUND_MESSAGE });
    }
    if (input.scriptPath !== null) {
      // Baris berkas skrip dikunci SEBELUM baris firmware (searah dengan operasi berkas dan hapus berkas): skrip tak
      // dapat dipindah atau dihapus sampai firmware ini tersimpan.
      const script = await lockFileByPath(tx, input.scriptPath);
      if (script === null || script.path !== input.scriptPath || script.role !== 'script') {
        const message = 'Berkas skrip tidak ditemukan di draf';
        throw appError('VALIDATION', message, { scriptPath: message });
      }
    }
    const now = nowIso(env);
    if (input.id === undefined) {
      const id = newId();
      await tx
        .prepare(
          "INSERT INTO cl_firmwares (id, brand, code, label, script_path, sort, removed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, '', ?, ?)",
        )
        .bind(id, input.brandId, input.code, input.label, input.scriptPath, now, now)
        .run();
      const created = await getFirmwareById(tx, id);
      if (created === null) throw appError('INTERNAL', 'Firmware gagal dibuat');
      await writeAudit(tx, {
        ts: now,
        actor: actor.email,
        action: 'countrylock.firmware_save',
        target: await auditTarget(tx, created),
        targetId: id,
        before: null,
        after: snapshotOf(created),
      }).run();
      return toDto(created, 0, names);
    }

    // Kunci baris lebih dulu; pembacaan berikutnya (hitungan item) melihat keadaan setelah kunci diperoleh.
    const locked = await tx
      .prepare('SELECT id FROM cl_firmwares WHERE id = ? FOR UPDATE')
      .bind(input.id)
      .first();
    const existing = locked === null ? null : await getFirmwareById(tx, input.id);
    if (existing === null || existing.removedAt !== '') {
      throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
    }
    if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== existing.updatedAt) {
      throw staleError(STALE_MESSAGE);
    }
    const inUse = await countItemsUsingFirmware(tx, existing.brandId, existing.code);
    if ((input.code !== existing.code || input.brandId !== existing.brandId) && inUse > 0) {
      const message = 'Kode dan Merk firmware tidak dapat diubah selama dipakai item';
      throw appError('CONFLICT', message, { code: message });
    }
    await tx
      .prepare(
        'UPDATE cl_firmwares SET brand = ?, code = ?, label = ?, script_path = ?, updated_at = ? WHERE id = ?',
      )
      .bind(input.brandId, input.code, input.label, input.scriptPath, now, existing.id)
      .run();
    const updated = await getFirmwareById(tx, existing.id);
    if (updated === null) throw appError('INTERNAL', 'Firmware gagal diubah');
    await writeAudit(tx, {
      ts: now,
      actor: actor.email,
      action: 'countrylock.firmware_save',
      target: await auditTarget(tx, updated),
      targetId: updated.id,
      before: snapshotOf(existing),
      after: snapshotOf(updated),
    }).run();
    return toDto(updated, inUse, names);
  });
}

/**
 * Mengosongkan skrip firmware hidup yang menunjuk `path` (tak peka huruf besar/kecil) beserta auditnya. Dipakai di dalam
 * transaksi penghapus skrip, sesudah baris berkasnya terkunci dan sebelum pembacaan biasa yang lebih tua dari kunci itu:
 * penautan baru ke skrip itu tertahan kunci berkas, jadi pembacaan di sini memuat semua firmware yang menunjuknya.
 */
export async function clearFirmwareScripts(
  tx: DbTx,
  path: string,
  actor: ActorRef,
  now: string,
): Promise<void> {
  const wanted = pathKey(path);
  const points = (row: ClFirmwareRecord): boolean =>
    row.scriptPath !== null && pathKey(row.scriptPath) === wanted;
  const candidates = (await firmwareRows(tx))
    .filter(points)
    .map((row) => row.id)
    .sort();
  for (const id of candidates) {
    // Satu per satu lewat kunci utama: `script_path` tak berindeks, jadi pembacaan berkunci menurut jalur akan
    // mengunci semua firmware. Hasil pembacaan berkunci dinilai lagi karena firmware itu bisa baru dipindah skripnya.
    const record = await lockFirmwareById(tx, id);
    if (record === null || !points(record)) continue;
    await tx
      .prepare('UPDATE cl_firmwares SET script_path = NULL, updated_at = ? WHERE id = ?')
      .bind(now, record.id)
      .run();
    await writeAudit(tx, {
      ts: now,
      actor: actor.email,
      action: 'countrylock.firmware_save',
      target: await auditTarget(tx, record),
      targetId: record.id,
      before: snapshotOf(record),
      after: snapshotOf({ ...record, scriptPath: null }),
    }).run();
  }
}

/**
 * Menghapus firmware (ditandai `removed_at`; kodenya dapat dipakai lagi). Ditolak `CONFLICT` bila masih dipakai item
 * hidup. Baris firmware dikunci (`FOR UPDATE`) SEBELUM item dihitung: `items.save` yang menyetel firmware ini menahan
 * kunci yang sama sampai commit, jadi tepat satu pemenang (item tersimpan, atau firmware terhapus dan penyimpanan item
 * ditolak `VALIDATION`).
 */
export async function removeClFirmware(
  env: Env,
  input: RemoveClFirmwareInput,
  actor: ActorRef,
): Promise<null> {
  await writeFirmware(env, async (tx) => {
    const locked = await tx
      .prepare('SELECT id FROM cl_firmwares WHERE id = ? FOR UPDATE')
      .bind(input.id)
      .first();
    const existing = locked === null ? null : await getFirmwareById(tx, input.id);
    if (existing === null || existing.removedAt !== '') {
      throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
    }
    if ((await countItemsUsingFirmware(tx, existing.brandId, existing.code)) > 0) {
      throw appError('CONFLICT', IN_USE_MESSAGE);
    }
    const now = nowIso(env);
    await tx
      .prepare(
        "UPDATE cl_firmwares SET removed_at = ?, updated_at = ? WHERE id = ? AND removed_at = ''",
      )
      .bind(now, now, existing.id)
      .run();
    await writeAudit(tx, {
      ts: now,
      actor: actor.email,
      action: 'countrylock.firmware_remove',
      target: await auditTarget(tx, existing),
      targetId: existing.id,
      before: snapshotOf(existing),
      after: null,
    }).run();
  });
  return null;
}
