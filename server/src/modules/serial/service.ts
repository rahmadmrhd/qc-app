import { batchGuarded, isGuardFailure } from '@server/core/cas';
import { DbError, type DbStatement, type Preparer } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso, nowOf } from '@server/core/env';
import { appError, isAppError, staleError } from '@server/core/errors';
import { deletedWhere, liveWhere } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { mapDuplicateError } from '@server/modules/access/repo';
import {
  findArrivalMismatches,
  itemForArrivalGate,
  itemModelAny,
} from '@server/modules/arrival/gate';
import { loadSerialArrival } from '@server/modules/arrival/serial-arrival';
import { parseQcFieldsJson } from '@server/modules/qcform/model';
import { injectEventData } from './inject-at';
// Impor efek-samping: mendaftarkan pendengar stok bus event (`core/events.ts`). Kode di berkas ini tidak memakai
// apa pun dari modul stiker; pemotongan stok hanya datang lewat `statementsFor`.
import '@server/modules/sticker/serial-listener';
import { newId } from '@server/core/id';
import { type ArrivalMismatch, arrivalMismatchMessage } from '@shared/arrival';
import { buIdsWithLevel } from '@shared/business-units';
import type {
  GetSerialInput,
  GetSerialOutput,
  ListSerialItemOptionsInput,
  SaveSerialBatchInput,
  SaveSerialBatchOutput,
  SerialArrivalDto,
  SerialBuHistoryDto,
  SerialBuOptionsDto,
  SerialCaseDto,
  SerialChangeDto,
  SerialDto,
  SerialEditable,
  SerialEventDto,
  SerialItemOptionDto,
  SerialItemOptionsPageDto,
  SerialItemQcFormDto,
  SerialListInput,
  SerialListOutput,
  SerialLocationOptionsDto,
  SerialProofPhotoDto,
  SerialRowInput,
  SerialRowResult,
  SerialStickerOptionsDto,
  SerialStickerOptionsInput,
  SerialStickerPick,
  SerialStickerStatus,
  SerialSummaryDto,
  UpdateSerialBatchInput,
  UpdateSerialBatchOutput,
  UpdateSerialBatchRowResult,
  UpdateSerialInput,
} from '@shared/contract';
import { normalizeModelKey } from '@shared/items';
import { wibDateIso } from '@shared/postel';
import {
  normalizeSerial,
  proofMinimumOf,
  SERIAL_ALREADY_RECORDED_MESSAGE,
  SERIAL_CUSTODIES,
  SERIAL_EVENT_TYPES,
  SERIAL_LIMITS,
  SERIAL_STATUSES,
  type SerialCustody,
  type SerialEventType,
  type SerialStatus,
  serialsOf,
  splitSerialInput,
} from '@shared/serials';
import {
  canManageSerial,
  canWriteBu,
  readableBuIds,
  restorableSerialsSql,
  writableBuIds,
} from './access';
import { applicableStickersOf } from './applicable';
import { involvedBuIdsMany } from './bu-history';
import { loadCases, type SerialCaseRow } from './case-repo';
import { newSerialStatements } from './new-serial';
import { canManageProof } from './proof/access';
import { loadStampItemInfo, planProofAttach } from './proof/attach';
import { listFailedProofsBySerial, listProofsByEvents } from './proof/repo';
import { qcResultStmts, resolveQcResult } from './qc-result';
import { loadLatestQcResult } from './qc-result-read';
import { loadReadableSerialRow, loadSerialRowForReply } from './readable';
import {
  findRecheckReplay,
  importKeepsItem,
  recheckExistingSerial,
  recheckStickerTargetAllowed,
} from './recheck-entry';
import { RecorderResolver, savedByData } from './recorder';
import {
  activeItemWritableForBu,
  activeLocationName,
  findSerialByClientId,
  insertNextEventStmt,
  insertSerialNumberStmt,
  isReplayOfRow,
  itemLabelOf,
  listSerialRows,
  loadBuHistory,
  loadSerialEvents,
  loadSerialRow,
  loadSerialRowByNumber,
  loadSerialStickers,
  pairItemGuardStmt,
  SERIAL_PER_BU_ARMS_MAX,
  type SerialBuHistoryRow,
  type SerialColumn,
  type SerialEventRow,
  type SerialListFilter,
  type SerialRow,
  type SerialStickerRow,
  updateSerialStmt,
} from './repo';
import {
  parseEditable,
  parseSerialRow,
  SAME_SERIAL_MESSAGE,
  SERIAL_ITEM_OPTIONS_DEFAULT_LIMIT,
  SERIAL_LIST_DEFAULT_LIMIT,
} from './validate';

interface OptionRow {
  id: string;
  brand_name: string | null;
  model: string;
  key: string;
  proof_required: number | string;
  proof_min: number | string;
  serial_count: number | string;
  qc_form_id: string | null;
}

interface OptionFormRow {
  id: string;
  name: string;
  version_id: string;
  version: number | string;
  fields_json: string;
}

const placeholders = (count: number): string => Array.from({ length: count }, () => '?').join(',');

/**
 * Opsi item bagi pemilih di form pencatatan dan filter daftar: hanya item AKTIF yang beririsan dengan BU tempat user
 * berlevel `serial: edit` (tanpa syarat `item: view`; pembaca saja: BU yang boleh dibacanya), berkursor menurut `key`, dengan pencarian. Hanya bidang yang dibutuhkan;
 * `buOptions` hanya BU dalam cakupan user itu (BU lain item itu tidak bocor).
 */
export async function queryItemOptions(
  env: Env,
  user: UserContext,
  input: ListSerialItemOptionsInput,
): Promise<SerialItemOptionsPageDto> {
  const limit = input.limit ?? SERIAL_ITEM_OPTIONS_DEFAULT_LIMIT;
  // Pencatat (`serial: edit`) memilih dari BU ber-level edit; pembaca saja (view pada `serial`/`serialservice`) dari BU
  // yang boleh dibacanya (bahan filter daftar). Bidang yang keluar sama minimalnya; di luar hak diam-diam tak muncul.
  const writable = writableBuIds(user);
  const scope = writable.length > 0 ? writable : readableBuIds(user);
  if (scope.length === 0) return { items: [], nextCursor: null };
  const where = [
    "i.status = 'active'",
    `EXISTS (SELECT 1 FROM item_business_units x WHERE x.item_id = i.id AND x.bu_id IN (${placeholders(scope.length)}))`,
  ];
  const binds: unknown[] = [...scope];
  // Mode id: tepat item-item itu (filter BU/status IDENTIK dengan pencarian); query/cursor/limit diabaikan.
  const byIds = input.itemIds !== undefined;
  if (byIds) {
    const ids = input.itemIds ?? [];
    if (ids.length === 0) return { items: [], nextCursor: null };
    where.push(`i.id IN (${placeholders(ids.length)})`);
    binds.push(...ids);
  } else {
    const query = normalizeModelKey(input.query ?? '');
    if (query !== '') {
      where.push('(LOCATE(?, i.`key`) > 0 OR LOCATE(?, i.alias_keys) > 0)');
      binds.push(query, query);
    }
    if (input.cursor) {
      where.push('i.`key` > ?');
      binds.push(input.cursor);
    }
  }
  const effectiveLimit = byIds ? (input.itemIds?.length ?? 0) : limit;
  const rows = await env.DB.prepare(
    `SELECT i.id, b.name AS brand_name, i.model, i.\`key\`, i.proof_required, i.proof_min, i.serial_count, i.qc_form_id FROM items i LEFT JOIN brands b ON b.id = i.brand_id WHERE ${liveWhere('i')} AND ${where.join(' AND ')} ORDER BY i.\`key\` LIMIT ?`,
  )
    .bind(...binds, effectiveLimit + 1)
    .all<OptionRow>();
  const page = rows.results.slice(0, effectiveLimit);
  const last = page[page.length - 1];
  const links = new Map<string, { id: string; code: string; name: string }[]>();
  if (page.length > 0) {
    const linkRows = await env.DB.prepare(
      `SELECT l.item_id, l.bu_id, bu.code, bu.name FROM item_business_units l JOIN business_units bu ON bu.id = l.bu_id WHERE l.item_id IN (${placeholders(page.length)}) AND l.bu_id IN (${placeholders(scope.length)}) ORDER BY bu.code, l.bu_id`,
    )
      .bind(...page.map((row) => row.id), ...scope)
      .all<{ item_id: string; bu_id: string; code: string; name: string }>();
    for (const row of linkRows.results) {
      const list = links.get(row.item_id.trim()) ?? [];
      list.push({ id: row.bu_id.trim(), code: row.code.trim(), name: row.name.trim() });
      links.set(row.item_id.trim(), list);
    }
  }
  // Form QC tertaut: hanya form HIDUP dan aktif, versi TERBARU (`current_version_id`).
  const formIds = [
    ...new Set(page.map((row) => (row.qc_form_id ?? '').trim()).filter((formId) => formId !== '')),
  ];
  const forms = new Map<string, SerialItemQcFormDto>();
  if (formIds.length > 0) {
    const formRows = await env.DB.prepare(
      `SELECT f.id, f.name, v.id AS version_id, v.version, v.fields_json FROM qc_forms f JOIN qc_form_versions v ON v.id = f.current_version_id WHERE ${liveWhere('f')} AND f.status = 'active' AND f.id IN (${placeholders(formIds.length)})`,
    )
      .bind(...formIds)
      .all<OptionFormRow>();
    for (const form of formRows.results) {
      forms.set(form.id.trim(), {
        formId: form.id.trim(),
        name: form.name,
        versionId: form.version_id.trim(),
        version: Number(form.version),
        fields: parseQcFieldsJson(form.fields_json),
      });
    }
  }
  const items = page.map((row): SerialItemOptionDto => {
    const buOptions = links.get(row.id.trim()) ?? [];
    const qcForm = forms.get((row.qc_form_id ?? '').trim());
    return {
      id: row.id.trim(),
      label: `${row.brand_name ?? ''} ${row.model.trim()}`.trim(),
      model: row.model.trim(),
      buIds: buOptions.map((bu) => bu.id),
      buOptions,
      proofRequired: Number(row.proof_required) === 1,
      proofMin: Number(row.proof_min),
      // Item berpasangan: pemilih di Catat Serial memakainya untuk menampilkan field SN 2 (tiada = 1).
      ...(Number(row.serial_count) === 2 ? { serialCount: 2 as const } : {}),
      ...(qcForm ? { qcForm } : {}),
    };
  });
  return {
    items,
    nextCursor: !byIds && rows.results.length > limit && last ? last.key : null,
  };
}

/** Jalur Catat Serial WH: pemegang `serialwh: edit` pada BU itu, item aktif, hidup, dan terpasang pada salah satu BU tulisnya. */
async function activeItemInBuForWarehouse(
  env: Env,
  user: UserContext,
  itemId: string,
  buId: string,
): Promise<boolean> {
  const writable = buIdsWithLevel(user.businessUnits, 'serialwh', 'edit');
  if (!writable.includes(buId)) return false;
  // Lintas BU (keputusan 2026-12-19): item cukup tertaut ke salah satu BU tulis user, sama dengan submit WH.
  const hit = await env.DB.prepare(
    `SELECT 1 AS ok FROM items i WHERE ${liveWhere('i')} AND i.id = ? AND i.status = 'active' AND EXISTS (SELECT 1 FROM item_business_units l WHERE l.item_id = i.id AND l.bu_id IN (${placeholders(writable.length)}))`,
  )
    .bind(itemId, ...writable)
    .first<{ ok: number }>();
  return hit !== null;
}

/**
 * Stiker yang berlaku bagi item pada BU tertentu; BU di luar hak tulis user, BU nonaktif, atau item yang tidak terlihat
 * bagi user = `NOT_FOUND`. BU serial tidak lagi dibatasi pada BU item (spek 2026-11-18 butir N).
 */
export async function stickerOptions(
  env: Env,
  user: UserContext,
  input: SerialStickerOptionsInput,
): Promise<SerialStickerOptionsDto> {
  // Cek ulang serial yang sudah ada: item catatan adalah acuan, jadi syarat item aktif/terlihat dilewati bila serial itu
  // bertipe `itemId` dan BU yang diminta sah sebagai tujuan cek ulang (spek serial unik se-sistem §5.1, §11 butir 9).
  const viaSerial =
    input.serialId !== undefined &&
    (await recheckStickerTargetAllowed(env, user, input.serialId, input.itemId, input.buId));
  if (
    !viaSerial &&
    !(await activeItemWritableForBu(env.DB, input.itemId, input.buId, user)) &&
    !(await activeItemInBuForWarehouse(env, user, input.itemId, input.buId))
  ) {
    throw appError('NOT_FOUND', 'Tipe tidak ditemukan');
  }
  return { stickers: await applicableStickersOf(env, input.itemId, input.buId) };
}

/**
 * BU AKTIF yang boleh dipilih saat mencatat serial: BU ber-level `serial: edit` (pembaca saja: BU yang boleh dibacanya,
 * pola `queryItemOptions`), urut kode lalu id. BU di luar hak tidak pernah muncul.
 */
export async function buOptions(env: Env, user: UserContext): Promise<SerialBuOptionsDto> {
  const writable = writableBuIds(user);
  const scope = writable.length > 0 ? writable : readableBuIds(user);
  if (scope.length === 0) return { businessUnits: [] };
  const rows = await env.DB.prepare(
    `SELECT id, code, name FROM business_units WHERE status = 'active' AND ${liveWhere()} AND id IN (${placeholders(scope.length)}) ORDER BY code, id`,
  )
    .bind(...scope)
    .all<{ id: string; code: string; name: string }>();
  return {
    businessUnits: rows.results.map((row) => ({
      id: row.id.trim(),
      code: row.code.trim(),
      name: row.name,
    })),
  };
}

/**
 * Semua lokasi AKTIF dan hidup (id, kode, nama), urut kode; pilihan lokasi saat mencatat serial tidak dibatasi
 * penugasan lokasi. Lokasi terhapus tidak ditawarkan (serial yang sudah di sana tetap menampilkan namanya).
 */
export async function locationOptions(env: Env): Promise<SerialLocationOptionsDto> {
  const rows = await env.DB.prepare(
    `SELECT id, code, name FROM locations WHERE status = 'active' AND ${liveWhere()} ORDER BY code, id`,
  ).all<{ id: string; code: string; name: string }>();
  return {
    locations: rows.results.map((row) => ({
      id: row.id.trim(),
      code: row.code.trim(),
      name: row.name,
    })),
  };
}

const DUPLICATE_MESSAGE = 'Serial sudah terdaftar';
export const ITEM_MESSAGE = 'Tipe tidak ditemukan atau tidak bisa dipakai';
export const LOCATION_MESSAGE = 'Lokasi tidak ditemukan';
const LOCATION_LOCKED_MESSAGE =
  'Lokasi tidak bisa diubah selama Serial Number masih dalam pengiriman atau di servis';
export const STICKER_MESSAGE = 'Stiker tidak berlaku bagi tipe ini';
export const QC_FAIL_REPORT_REQUIRED_MESSAGE =
  'Unit Tidak lolos wajib dibuatkan laporan rusak sebelum disimpan';
export const SERIAL_CONFLICTS = {
  serials_bu_serial: { message: DUPLICATE_MESSAGE, field: 'serial' },
  // Keunikan se-sistem: `serials_serial_live` (nama dasar `serials_serial`) setelah migrasi contract 0030. `serials_serial`
  // dan `serials_bu_serial` lama dibuang `ensureSerialUniqueIndex` saat start; entri keduanya dipertahankan selama data lama
  // dengan serial ganda lintas BU masih memakai `serials_bu_serial` sebagai penjaga.
  serials_serial: { message: DUPLICATE_MESSAGE, field: 'serial' },
  // Serial pair: keunikan nomor di slot mana pun lewat `serial_numbers_live` (nama dasar `serial_numbers`).
  serial_numbers: { message: DUPLICATE_MESSAGE, field: 'serial' },
  // Kunci idempoten kejadian (cek ulang dari Catat).
  serial_events_client_id: { message: DUPLICATE_MESSAGE, field: 'clientId' },
  serials_client_id: { message: DUPLICATE_MESSAGE, field: 'clientId' },
};

const NOT_FOUND_MESSAGE = 'Serial Number tidak ditemukan';

/** Rujukan baris yang sudah terhapus (keputusan T7): dinamai agar pengguna tahu mana yang harus diganti. */
type DeletedRef = 'Tipe' | 'Lokasi' | 'BU';

function deletedMessage(ref: DeletedRef, rowNumber: number | undefined): string {
  return `${rowNumber === undefined ? '' : `Baris ${rowNumber}: `}${ref} sudah dihapus`;
}

/**
 * Rujukan baris yang terhapus, bila ada (urut BU, Item untuk `item-bu`; Lokasi untuk `location`), atau `null`. Hanya
 * mengungkap apa yang pengirim sudah pegang haknya: BU yang boleh ditulisnya (diperiksa pemanggil), item yang beririsan
 * dengan BU tulisnya, dan lokasi menurut id yang ia kirim. Selain itu pesan generik tetap berlaku.
 */
async function deletedReferenceOf(
  env: Env,
  user: UserContext,
  row: SerialRowInput,
  step: 'item-bu' | 'location',
): Promise<DeletedRef | null> {
  if (step === 'location') {
    const hit = await env.DB.prepare(
      `SELECT 1 AS ok FROM locations WHERE ${deletedWhere()} AND id = ?`,
    )
      .bind(row.locationId)
      .first<{ ok: number }>();
    return hit ? 'Lokasi' : null;
  }
  const bu = await env.DB.prepare(
    `SELECT 1 AS ok FROM business_units WHERE ${deletedWhere()} AND id = ?`,
  )
    .bind(row.buId)
    .first<{ ok: number }>();
  if (bu) return 'BU';
  const scope = writableBuIds(user);
  if (scope.length === 0) return null;
  const item = await env.DB.prepare(
    `SELECT 1 AS ok FROM items i WHERE ${deletedWhere('i')} AND i.id = ? AND EXISTS (SELECT 1 FROM item_business_units l WHERE l.item_id = i.id AND l.bu_id IN (${placeholders(scope.length)}))`,
  )
    .bind(row.itemId, ...scope)
    .first<{ ok: number }>();
  return item ? 'Tipe' : null;
}

/** Kejadian cek ulang berpengenal ini ada pada serial yang kini TERHAPUS (kiriman ulang ke serial terhapus). */
async function recheckReplayOfDeleted(env: Env, clientId: string): Promise<boolean> {
  const hit = await env.DB.prepare(
    `SELECT 1 AS ok FROM serial_events e JOIN serials s ON s.id = e.serial_id WHERE ${deletedWhere('s')} AND e.client_id = ?`,
  )
    .bind(clientId)
    .first<{ ok: number }>();
  return hit !== null;
}

const failRow = (row: SerialRowInput, message: string): SerialRowResult => ({
  clientId: row.clientId,
  result: 'invalid',
  message,
  serial: row.serial,
});

/** Baris yang sama dikirim ulang (kunci idempoten `clientId`): `created` dengan id lama, tanpa efek baru. */
function idempotent(row: SerialRowInput, id: string): SerialRowResult {
  return { clientId: row.clientId, result: 'created', message: '', id, serial: row.serial };
}

type Applicable = Awaited<ReturnType<typeof applicableStickersOf>>;

/**
 * Catat Baru menolak nomor yang sudah dipakai unit hidup, kecuali semua nomor baris milik SATU unit di BU lain (pindah
 * BU), termasuk unit satu nomor yang dilengkapi SN 2 saat pindah ke Item pair.
 */
async function refusedAsRecorded(
  env: Env,
  row: SerialNumbersOfRow & { buId: string },
): Promise<boolean> {
  const first = await loadSerialRowByNumber(env.DB, row.serial);
  const second =
    row.serial2 === undefined ? undefined : await loadSerialRowByNumber(env.DB, row.serial2);
  if (!first) return Boolean(second);
  if (first.bu_id.trim() === row.buId) return true;
  if (second === undefined) return false;
  return second === null ? first.serial2 !== '' : second.id.trim() !== first.id.trim();
}

/** Pesan unit berpasangan yang nomor ke-2-nya belum diisi (klien lama atau draf Country Lock yang belum lengkap). */
export const PAIR_REQUIRED_MESSAGE = 'Tipe ini berpasangan: isi serial ke-2';
export const PAIR_NOT_ALLOWED_MESSAGE = 'Tipe ini tidak berpasangan: serial ke-2 tidak dipakai';

/** `items.serial_count` (1 bila item tak ditemukan). */
export async function serialCountOfItem(db: Preparer, itemId: string): Promise<1 | 2> {
  const found = await db
    .prepare(`SELECT serial_count FROM items WHERE ${liveWhere()} AND id = ?`)
    .bind(itemId)
    .first<{ serial_count: number | string }>();
  return Number(found?.serial_count ?? 1) === 2 ? 2 : 1;
}

/**
 * Memo kueri rujukan untuk SATU permintaan `saveBatch`: item aktif per (item, BU), lokasi aktif per id, dan stiker
 * yang berlaku per (item, BU) dihitung sekali walau banyak baris memakainya (tanpa memo: ±8 kueri per baris lewat
 * tunnel). Hanya hidup selama permintaan itu; hasil per baris dan atomisitas tak berubah.
 */
/** Bentuk baris yang dibutuhkan untuk menurunkan nomor-nomornya (sudah ternormalisasi oleh validator). */
export type SerialNumbersOfRow = { serial: string; serial2?: string };

/** Tanda himpunan nomor baris: urutan nomor tak berpengaruh (SN 1/SN 2 tertukar = baris yang sama). */
export function numbersSignature(row: SerialNumbersOfRow): string {
  return (row.serial2 ? [row.serial, row.serial2] : [row.serial]).sort().join('\u001f');
}

export class SerialLookupMemo {
  private readonly items = new Map<string, Promise<boolean>>();
  private readonly proofMins = new Map<string, Promise<number>>();
  private readonly locations = new Map<string, Promise<string | null>>();
  private readonly serialCounts = new Map<string, Promise<1 | 2>>();
  private readonly stickers = new Map<string, Promise<Map<string, Applicable[number]>>>();
  private readonly arrivalItems = new Map<
    string,
    Promise<{ model: string; writable: boolean } | null>
  >();
  private readonly arrivalMismatches = new Map<string, ArrivalMismatch | null>();
  /**
   * Unit yang sudah ditulis baris lain dalam permintaan ini (dibuat atau dicek ulang), beserta tanda nomor (himpunan nomor
   * baris penulisnya). Baris dengan himpunan nomor yang sama diulang tetap cek ulang berulang yang sah (perilaku lama);
   * yang ditolak hanya baris yang menjangkau unit itu lewat himpunan nomor lain (nomor pasangan dipindai sebagai baris
   * tersendiri), karena itu menggandakan kejadian dan potongan stok untuk satu unit.
   */
  private readonly writtenUnits = new Map<string, Set<string>>();

  constructor(private readonly env: Env) {}

  /** Apakah baris sebelumnya sudah menulis unit itu lewat himpunan nomor yang berbeda dari baris ini. */
  unitWrittenViaOtherNumber(serialId: string, row: SerialNumbersOfRow): boolean {
    const used = this.writtenUnits.get(serialId);
    return used !== undefined && !used.has(numbersSignature(row));
  }

  /** Mencatat bahwa unit itu sudah ditulis oleh sebuah baris permintaan ini, beserta tanda nomor baris itu. */
  markUnitWritten(serialId: string, row: SerialNumbersOfRow): void {
    const used = this.writtenUnits.get(serialId) ?? new Set<string>();
    used.add(numbersSignature(row));
    this.writtenUnits.set(serialId, used);
  }

  /** Sudah ada baris permintaan ini yang menulis unit itu. */
  unitWritten(serialId: string): boolean {
    return this.writtenUnits.has(serialId);
  }

  /** Syarat item bagi serial di BU itu (`activeItemWritableForBu`). Per user: satu permintaan dapat memuat beberapa pencatat. */
  activeItemWritableForBu(itemId: string, buId: string, user: UserContext): Promise<boolean> {
    const key = `${user.email}\u0000${itemId}\u0000${buId}`;
    let found = this.items.get(key);
    if (!found) {
      found = activeItemWritableForBu(this.env.DB, itemId, buId, user);
      this.items.set(key, found);
    }
    return found;
  }

  /** Jumlah foto bukti minimum item (0 = tidak wajib); dibaca sekali per item per permintaan (`proofMinimumOf`). */
  proofMinOf(itemId: string): Promise<number> {
    let found = this.proofMins.get(itemId);
    if (!found) {
      found = this.env.DB.prepare(
        `SELECT proof_required, proof_min FROM items WHERE ${liveWhere()} AND id = ?`,
      )
        .bind(itemId)
        .first<{ proof_required: number | string; proof_min: number | string }>()
        .then((item) =>
          item
            ? proofMinimumOf({
                proofRequired: Number(item.proof_required) === 1,
                proofMin: Number(item.proof_min),
              })
            : 0,
        );
      this.proofMins.set(itemId, found);
    }
    return found;
  }

  /** Jumlah nomor serial per unit item itu (1 atau 2); dibaca sekali per item per permintaan. */
  serialCountOf(itemId: string): Promise<1 | 2> {
    let found = this.serialCounts.get(itemId);
    if (!found) {
      found = serialCountOfItem(this.env.DB, itemId);
      this.serialCounts.set(itemId, found);
    }
    return found;
  }

  activeLocationName(locationId: string): Promise<string | null> {
    let found = this.locations.get(locationId);
    if (!found) {
      found = activeLocationName(this.env.DB, locationId);
      this.locations.set(locationId, found);
    }
    return found;
  }

  applicable(itemId: string, buId: string): Promise<Map<string, Applicable[number]>> {
    const key = `${itemId}\u0000${buId}`;
    let found = this.stickers.get(key);
    if (!found) {
      found = applicableStickersOf(this.env, itemId, buId).then(
        (list) => new Map(list.map((sticker) => [sticker.id, sticker])),
      );
      this.stickers.set(key, found);
    }
    return found;
  }

  /** Nama model item dan penanda hak tulis BU pemanggil, dibaca sekali per item untuk pesan gerbang Barang Masuk. */
  itemForArrivalGate(
    itemId: string,
    user: UserContext,
  ): Promise<{ model: string; writable: boolean } | null> {
    const key = `${user.email}\u0000${itemId}`;
    let found = this.arrivalItems.get(key);
    if (!found) {
      found = itemForArrivalGate(this.env.DB, itemId, writableBuIds(user));
      this.arrivalItems.set(key, found);
    }
    return found;
  }

  /** Memuat lebih dulu hasil gerbang Barang Masuk untuk seluruh batch agar tidak memicu kueri per baris. */
  async preloadArrivals(checks: readonly { serial: string; itemId: string }[]): Promise<void> {
    const byItem = new Map<string, Set<string>>();
    for (const check of checks) {
      const key = `${check.serial}\u0000${check.itemId}`;
      if (this.arrivalMismatches.has(key)) continue;
      let set = byItem.get(check.itemId);
      if (!set) {
        set = new Set<string>();
        byItem.set(check.itemId, set);
      }
      set.add(check.serial);
    }
    for (const [itemId, serials] of byItem) {
      const list = [...serials];
      const found = await findArrivalMismatches(
        this.env.DB,
        list.map((serial) => ({ serial, itemId })),
      );
      for (const serial of list) {
        this.arrivalMismatches.set(`${serial}\u0000${itemId}`, found.get(serial) ?? null);
      }
    }
  }

  /** Gerbang Barang Masuk untuk satu baris (`serial` dan `serial2` sekaligus dalam satu kueri bila belum di-preload). */
  async arrivalMismatchFor(row: {
    serial: string;
    serial2?: string;
    itemId: string;
  }): Promise<{ serial: string; mismatch: ArrivalMismatch } | null> {
    const numbers = row.serial2 !== undefined ? [row.serial, row.serial2] : [row.serial];
    const missing = numbers.filter(
      (serial) => !this.arrivalMismatches.has(`${serial}\u0000${row.itemId}`),
    );
    if (missing.length > 0) {
      const found = await findArrivalMismatches(
        this.env.DB,
        missing.map((serial) => ({ serial, itemId: row.itemId })),
      );
      for (const serial of missing) {
        this.arrivalMismatches.set(`${serial}\u0000${row.itemId}`, found.get(serial) ?? null);
      }
    }
    for (const serial of numbers) {
      const mismatch = this.arrivalMismatches.get(`${serial}\u0000${row.itemId}`);
      if (mismatch) return { serial, mismatch };
    }
    return null;
  }
}

/**
 * Satu baris, atomik sendiri: serial + stiker + kejadian `recorded` + pernyataan pendengar bus (pemotongan stok)
 * dalam SATU `batch()`. Aturan: bentuk, hak tulis BU, `clientId` idempoten, item/lokasi/stiker, lalu tulis.
 */
export async function createSerialOnce(
  env: Env,
  rawRow: unknown,
  recorders: RecorderResolver,
  today: string,
  memo: SerialLookupMemo,
  /** Nomor baris (1-based) dalam permintaan, untuk pesan "Baris N: ... sudah dihapus" (keputusan T7). */
  rowNumber?: number,
  mode?: SaveSerialBatchInput['mode'],
): Promise<SerialRowResult> {
  const parsed = parseSerialRow(rawRow, today, mode);
  if (!parsed.ok) {
    return { clientId: parsed.clientId, result: 'invalid', message: parsed.message };
  }
  const row = parsed.row;
  // Izin dan pelaku baris ini = pencatatnya bila buktinya berlaku, selain itu penyimpan.
  // Aturan Item hanya berlaku bila Item atau BU berubah (`itemCheck` Cek ulang): selain itu tetap atas nama pencatat.
  const known = row.recorder === undefined ? null : await loadSerialRowByNumber(env.DB, row.serial);
  const keepsItem = known?.bu_id.trim() === row.buId && known.item_id.trim() === row.itemId;
  const actor = await recorders.actorFor(
    row.recorder,
    row.buId,
    keepsItem ? undefined : row.itemId,
  );
  const user = actor.effective;
  // Hak tulis BU lebih dulu: baris di luar hak dijawab generik tanpa membaca apa pun tentang BU/item itu.
  if (!canWriteBu(user, row.buId)) return failRow(row, ITEM_MESSAGE);
  // Kiriman ulang dikenali lewat `serials.client_id`, lalu `serial_events.client_id` (Cek ulang) unit yang sama.
  const replayOf = async (): Promise<SerialRowResult | null> => {
    const existing = await findSerialByClientId(env.DB, row.clientId);
    if (existing) {
      if (!(await isReplayOfRow(env.DB, existing, row))) {
        return failRow(row, 'Baris tidak valid');
      }
      // Kiriman ulang ke serial yang sudah terhapus = tak ditemukan (keputusan T8; antrean memperlakukannya ditolak).
      if (existing.deleted) return failRow(row, NOT_FOUND_MESSAGE);
      // Kiriman ulang menandai unitnya: baris lain untuk unit yang sama dalam permintaan ini tak boleh ikut menulis.
      memo.markUnitWritten(existing.id.trim(), row);
      return idempotent(row, existing.id);
    }
    // Dikenali SEBELUM gerbang Barang Masuk agar replay tetap `rechecked` walau entry baru masuk belakangan.
    const recheckReplay = await findRecheckReplay(env, row, memo);
    if (recheckReplay) return recheckReplay;
    // Baris CEK ULANG ke serial yang kemudian terhapus: kejadiannya sudah ada, serial itu tidak dihidupkan lagi (T8).
    return (await recheckReplayOfDeleted(env, row.clientId))
      ? failRow(row, NOT_FOUND_MESSAGE)
      : null;
  };
  const replayed = await replayOf();
  if (replayed) return replayed;
  // Mode Catat Baru: serial yang sudah ada di BU baris ditolak. SESUDAH pemeriksaan replay, agar kiriman ulang sukses.
  if (mode === 'new' && (await refusedAsRecorded(env, row))) {
    // Kiriman pertama bisa baru tersimpan di sela pemeriksaan: baca ulang sebelum menolak.
    return (
      (await replayOf()) ?? {
        ...failRow(row, SERIAL_ALREADY_RECORDED_MESSAGE),
        result: 'duplicate',
      }
    );
  }
  // Gerbang tipe Barang Masuk: diperiksa untuk nomor 1 dan nomor 2 SETELAH replay clientId (baru/cek ulang) dan SEBELUM cek ulang.
  const arrivalHit = await memo.arrivalMismatchFor(row);
  // Impor: baris yang tak mengubah Item unit (hanya riwayat, sudah tercatat, belum dipilih) tak ditahan gerbang ini.
  if (arrivalHit !== null && !(mode === 'import' && (await importKeepsItem(env, row)))) {
    const itemInfo = await memo.itemForArrivalGate(row.itemId, user);
    if (itemInfo !== null) {
      let allowed = itemInfo.writable;
      if (!allowed) {
        const existingSerial = await loadSerialRowByNumber(env.DB, arrivalHit.serial);
        allowed = existingSerial !== null && existingSerial.item_id.trim() === row.itemId;
      }
      if (allowed) {
        return failRow(
          row,
          arrivalMismatchMessage(arrivalHit.serial, itemInfo.model, arrivalHit.mismatch),
        );
      }
    }
  }
  // Serial yang sudah ada (unik se-sistem) dicatat pada catatan itu: cek ulang, pindah BU, atau dihidupkan (spek
  // 2027-01-01 §2-3).
  const rechecked = await recheckExistingSerial(env, actor, row, memo, mode);
  // Sama: unitnya bisa baru saja dibuat kiriman pertama baris ini.
  if (rechecked)
    return rechecked.result === 'duplicate' ? ((await replayOf()) ?? rechecked) : rechecked;
  if (!(await memo.activeItemWritableForBu(row.itemId, row.buId, user))) {
    const deletedRef = await deletedReferenceOf(env, user, row, 'item-bu');
    return failRow(row, deletedRef === null ? ITEM_MESSAGE : deletedMessage(deletedRef, rowNumber));
  }
  // Unit berpasangan: item pair wajib membawa nomor ke-2; item bernomor satu menolaknya (klien lama = ditolak jelas).
  const serialCount = await memo.serialCountOf(row.itemId);
  if (serialCount === 2 && row.serial2 === undefined) return failRow(row, PAIR_REQUIRED_MESSAGE);
  if (serialCount === 1 && row.serial2 !== undefined) return failRow(row, PAIR_NOT_ALLOWED_MESSAGE);
  // Item wajib foto bukti: jumlah foto kurang dari minimum = baris `invalid` (mencakup draft lama dan impor `.qcsn`).
  // Pesan sengaja tidak diawali kalimat penolakan foto web (`isProofRejection`), supaya foto baris tak dikosongkan.
  const proofMin = await memo.proofMinOf(row.itemId);
  // Impor tidak terhalang kewajiban foto dan Form QC (keputusan pemilik 2027-01-01); yang tetap dikirim diperiksa.
  if (mode !== 'import' && proofMin > (row.proofPhotoIds?.length ?? 0)) {
    return failRow(row, `Tipe ini wajib foto bukti minimal ${proofMin}`);
  }
  // Form QC (item berform wajib, item tanpa form menolak); divalidasi sebelum menulis apa pun.
  const qc = await resolveQcResult(env, row.itemId, row.qcForm, mode === 'import');
  if (!qc.ok) return failRow(row, qc.message);
  // Keputusan pemilik 2026-12-18: serial baru Tidak lolos wajib lahir `reported` bersama laporan rusak (lewat
  // `serialReports.create`), tidak boleh lahir berstatus `good` lewat `saveBatch`.
  if (qc.plan !== null && qc.plan.verdict === 'fail') {
    return failRow(row, QC_FAIL_REPORT_REQUIRED_MESSAGE);
  }
  const locationName = await memo.activeLocationName(row.locationId);
  if (locationName === null) {
    const deletedRef = await deletedReferenceOf(env, user, row, 'location');
    return failRow(
      row,
      deletedRef === null ? LOCATION_MESSAGE : deletedMessage(deletedRef, rowNumber),
    );
  }
  // Stiker hanya dimuat bila perlu: `[]` eksplisit tak butuh daftar yang berlaku; tidak dikirim = semua yang berlaku.
  const applicable =
    row.stickers === undefined || row.stickers.length > 0
      ? await memo.applicable(row.itemId, row.buId)
      : new Map<string, Applicable[number]>();
  const stickerPicks: SerialStickerPick[] =
    row.stickers ??
    [...applicable.values()].map((sticker) => ({ stickerId: sticker.id, qty: sticker.defaultQty }));
  const picked = stickerPicks.map((pick) => ({ pick, sticker: applicable.get(pick.stickerId) }));
  if (picked.some((entry) => entry.sticker === undefined)) return failRow(row, STICKER_MESSAGE);

  const now = nowIso(env);
  const serialId = newId();
  const eventId = newId();
  const actorEmail = user.email;
  // Foto bukti QC (opsional): divalidasi SEBELUM menulis apa pun; foto bermasalah = baris `invalid` tanpa entri tersimpan.
  // Klaim dan job cap ikut batch yang sama dengan kejadian, jadi tak ada celah komit tanpa job.
  const planProofs = async (): Promise<DbStatement[]> =>
    planProofAttach(env, row.proofPhotoIds, {
      actor,
      serialId,
      eventId,
      snapshot: {
        serial: serialsOf(row).join(' / '),
        ...(await loadStampItemInfo(env.DB, row.itemId, row.buId)),
        locationName,
        actorName: user.name,
        actorTeam: 'qc',
      },
      now,
    });
  let proofStatements: DbStatement[];
  try {
    proofStatements = await planProofs();
  } catch (error) {
    if (isAppError(error) && error.code === 'VALIDATION') {
      return { clientId: row.clientId, result: 'invalid', message: error.message };
    }
    throw error;
  }
  const qcStatements: DbStatement[] =
    qc.plan === null
      ? []
      : qcResultStmts(env, { serialId, eventId, plan: qc.plan, actorEmail, now }).stmts;
  // Menyusun SELURUH batch satu baris (baris `saveBatch` selalu `good`; yang bermasalah lewat Lapor Rusak).
  const buildStatements = async (): Promise<DbStatement[]> => [
    ...(await newSerialStatements(env, {
      serialId,
      eventId,
      clientId: row.clientId,
      buId: row.buId,
      serial: row.serial,
      ...(row.serial2 === undefined ? {} : { serial2: row.serial2 }),
      itemId: row.itemId,
      testDate: row.testDate,
      locationId: row.locationId,
      locationName,
      note: row.note,
      sample: row.sample,
      actor: { id: user.userId ?? '', name: user.name, email: actorEmail },
      stickerPicks,
      stickerNames: new Map(
        picked.map(({ pick, sticker }) => [pick.stickerId, sticker?.name ?? '']),
      ),
      eventData: {
        testDate: row.testDate,
        ...savedByData(actor),
        ...(row.source === undefined ? {} : { source: row.source }),
        ...(row.inject === undefined ? {} : injectEventData(env, row.inject)),
        ...(qc.plan === null ? {} : { qcResultId: qc.plan.resultId }),
      },
      // Kejadian impor bertanggal catat baris (tanggal itulah yang dibandingkan impor berikutnya).
      occurredOn: mode === 'import' ? row.testDate : today,
      now,
    })),
    ...qcStatements,
    ...proofStatements,
  ];
  try {
    await env.DB.batch(await buildStatements());
    memo.markUnitWritten(serialId, row);
    return {
      clientId: row.clientId,
      result: 'created',
      message: '',
      id: serialId,
      serial: row.serial,
    };
  } catch (error) {
    if (isGuardFailure(error) && proofStatements.length > 0) {
      // Penjaga klaim foto gagal: foto diambil Simpan lain (serentak) atau disapu di sela validasi dan komit. Seluruh batch
      // batal (tak ada entri tersimpan); validasi ulang menghasilkan pesan yang tepat.
      try {
        await planProofs();
      } catch (recheck) {
        if (isAppError(recheck) && recheck.code === 'VALIDATION') {
          return { clientId: row.clientId, result: 'invalid', message: recheck.message };
        }
      }
      return {
        clientId: row.clientId,
        result: 'error',
        message: 'Serial Number gagal disimpan. Coba lagi',
        serial: row.serial,
      };
    }
    if (error instanceof DbError && error.kind === 'duplicate') {
      // Balapan retry: InnoDB dapat melaporkan indeks unik serial (`serials_serial_live`, atau `serials_bu_serial` pada data lama dengan serial ganda) alih-alih `serials_client_id` untuk baris
      // yang sama, jadi pada galat duplikat APA PUN baca ulang `clientId` dulu. Pemenang sudah commit saat galat
      // ini terbit (penulis kedua menunggu kuncinya), sehingga bacaan ulang melihatnya.
      const again = await findSerialByClientId(env.DB, row.clientId);
      if (again && (await isReplayOfRow(env.DB, again, row))) {
        if (again.deleted) return failRow(row, NOT_FOUND_MESSAGE);
        memo.markUnitWritten(again.id.trim(), row);
        return idempotent(row, again.id);
      }
      // Serial yang sama dicatat serentak dari tempat lain dan pemenangnya sudah komit: baris ini menjadi cek ulang.
      const fallback = await recheckExistingSerial(env, actor, row, memo, mode);
      if (fallback) return fallback;
      const mapped = mapDuplicateError(error, SERIAL_CONFLICTS) as { message?: string };
      return {
        clientId: row.clientId,
        result: 'duplicate',
        message: mapped.message ?? DUPLICATE_MESSAGE,
        serial: row.serial,
      };
    }
    console.error(
      'serials.saveBatch: baris gagal disimpan',
      error instanceof Error ? error.name : '',
    );
    return {
      clientId: row.clientId,
      result: 'error',
      message: 'Serial Number gagal disimpan. Coba lagi',
      serial: row.serial,
    };
  }
}

/** Menyimpan banyak serial (maks. 200): tiap baris atomik sendiri dan diproses berurutan sesuai masukan. */
export async function saveSerialBatch(
  env: Env,
  input: SaveSerialBatchInput,
  user: UserContext,
): Promise<SaveSerialBatchOutput> {
  const today = wibDateIso(nowOf(env));
  const results: SerialRowResult[] = [];
  const memo = new SerialLookupMemo(env);
  const recorders = new RecorderResolver(env, user);
  const preload: { serial: string; itemId: string }[] = [];
  for (const raw of input.rows) {
    if (typeof raw !== 'object' || raw === null) continue;
    const source = raw as unknown as Record<string, unknown>;
    if (typeof source.itemId !== 'string' || source.itemId.trim() === '') continue;
    const itemId = source.itemId.trim();
    if (typeof source.serial === 'string') {
      const serial = normalizeSerial(source.serial);
      if (serial !== '') preload.push({ serial, itemId });
    }
    if (typeof source.serial2 === 'string' && source.serial2 !== '') {
      const serial2 = normalizeSerial(source.serial2);
      if (serial2 !== '') preload.push({ serial: serial2, itemId });
    }
  }
  await memo.preloadArrivals(preload);
  for (const [index, row] of input.rows.entries()) {
    results.push(await createSerialOnce(env, row, recorders, today, memo, index + 1, input.mode));
  }
  return { results };
}

const SERIAL_STATUS_SET: readonly string[] = SERIAL_STATUSES;
const SERIAL_CUSTODY_SET: readonly string[] = SERIAL_CUSTODIES;
const EVENT_TYPE_SET: readonly string[] = SERIAL_EVENT_TYPES;

/** Kolom teks `NOT NULL DEFAULT ''` -> `null` bila kosong. */
function orNull(value: string): string | null {
  const text = value.trim();
  return text === '' ? null : text;
}

function toCase(row: SerialCaseRow): SerialCaseDto {
  const outcome = row.outcome.trim();
  const reportId = row.report_id.trim();
  const removedAt = row.removed_at.trim();
  const hash = row.number.indexOf('#');
  const displayNumber = hash === -1 ? row.number : row.number.slice(0, hash);
  return {
    id: row.id.trim(),
    number: displayNumber,
    openedOn: row.opened_on,
    closedOn: orNull(row.closed_on),
    outcome: outcome === 'good' || outcome === 'broken' ? outcome : null,
    ...(reportId === '' ? {} : { reportId }),
    ...(removedAt === '' ? {} : { removedAt, removedReason: row.removed_reason }),
  };
}

export function toSummary(row: SerialRow): SerialSummaryDto {
  const status = row.status.trim();
  const custody = row.custody.trim();
  return {
    id: row.id.trim(),
    buId: row.bu_id.trim(),
    buCode: row.bu_code.trim(),
    buName: row.bu_name.trim(),
    serial: row.serial,
    ...(row.serial2 !== '' ? { serial2: row.serial2 } : {}),
    itemId: row.item_id.trim(),
    itemLabel: `${row.brand_name ?? ''} ${(row.model ?? '').trim()}`.trim(),
    testDate: row.test_date,
    sample: Number(row.sample) === 1,
    locationId: row.location_id.trim(),
    locationName: row.location_name ?? '',
    status: (SERIAL_STATUS_SET.includes(status) ? status : 'good') as SerialStatus,
    custody: (SERIAL_CUSTODY_SET.includes(custody) ? custody : 'qc') as SerialCustody,
    transitToLocationId: orNull(row.transit_to_location_id),
    transitToLocationName: orNull(row.transit_to_name ?? ''),
    transitOn: orNull(row.transit_on),
    openCaseNumber: orNull(row.open_case_number ?? ''),
    openReportId: orNull(row.open_report_id ?? ''),
    hasProofPhotos: Number(row.has_proof) === 1,
    proofProblemCount: Number(row.proof_problem),
    proofPendingCount: Number(row.proof_pending),
    createdAt: row.created_at,
    ...(row.deleted_at === ''
      ? {}
      : { deleted: { deletedAt: row.deleted_at, deletedBy: row.deleted_by } }),
  };
}

export function toStickerStatus(status: string | null): SerialStickerStatus {
  const value = (status ?? '').trim();
  return value === 'active' || value === 'deprecated' ? value : 'inactive';
}

/**
 * Riwayat BU untuk DTO. Serial tanpa baris untuk BU saat ini (ditulis image lama saat rollback; belum dilengkapi
 * pengisi saat start) tetap menampilkan BU saat ini.
 */
function toBuHistory(row: SerialRow, history: SerialBuHistoryRow[]): SerialBuHistoryDto[] {
  const entries = history.map((entry) => ({
    buId: entry.bu_id.trim(),
    buCode: entry.bu_code,
    buName: entry.bu_name,
    firstAt: entry.first_at,
    leftAt: entry.left_at.trim(),
  }));
  const current = row.bu_id.trim();
  if (!entries.some((entry) => entry.buId === current)) {
    entries.push({
      buId: current,
      buCode: row.bu_code,
      buName: row.bu_name,
      firstAt: row.created_at,
      leftAt: '',
    });
  }
  return entries;
}

export function toDto(
  row: SerialRow,
  stickers: SerialStickerRow[],
  caseRows: SerialCaseRow[],
  buHistory: SerialBuHistoryRow[],
  arrival?: SerialArrivalDto | null,
): SerialDto {
  const cases = caseRows.map(toCase);
  const openCaseId = orNull(row.open_case_id);
  return {
    ...toSummary(row),
    buHistory: toBuHistory(row, buHistory),
    note: row.note,
    recordedLocationId: row.recorded_location_id.trim(),
    stickers: stickers.map((sticker) => ({
      stickerId: sticker.sticker_id.trim(),
      name: sticker.name ?? '',
      alias: sticker.alias ?? '',
      qty: Number(sticker.qty),
      stickerStatus: toStickerStatus(sticker.status),
    })),
    openCaseId,
    transitFromLocationId: orNull(row.transit_from_location_id),
    transitFromLocationName: orNull(row.transit_from_name ?? ''),
    openCase: openCaseId === null ? null : (cases.find((c) => c.id === openCaseId) ?? null),
    cases,
    ...(arrival !== undefined ? { arrival } : {}),
    createdBy: row.created_by,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
  };
}

function parseJson<T>(text: string, fallback: T): T {
  if (text.trim() === '') return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export function toEvent(
  row: SerialEventRow,
  proofPhotos: SerialProofPhotoDto[] = [],
): SerialEventDto {
  const type = row.type.trim();
  const team = row.actor_team.trim();
  const changes = parseJson<SerialChangeDto[]>(row.changes_json, []);
  const data = parseJson<Record<string, unknown>>(row.data_json, {});
  return {
    id: row.id.trim(),
    caseId: orNull(row.case_id),
    seq: Number(row.seq),
    type: (EVENT_TYPE_SET.includes(type) ? type : 'note') as SerialEventType,
    occurredOn: row.occurred_on,
    createdAt: row.created_at,
    actorName: row.actor_name,
    actorTeam: team === 'service' || team === 'system' ? team : 'qc',
    message: row.message,
    changes: Array.isArray(changes) ? changes : [],
    data: typeof data === 'object' && data !== null && !Array.isArray(data) ? data : {},
    proofPhotos,
    ...(typeof data.qcResultId === 'string' && data.qcResultId !== ''
      ? { qcResultId: data.qcResultId }
      : {}),
  };
}

/** Jenis kejadian yang boleh membawa foto bukti (Tambah, Cek ulang, dan Lapor Rusak berform QC). */
const PROOF_EVENT_TYPES: readonly string[] = [
  'recorded',
  'recheck',
  'recheck_pass',
  'recheck_fail',
  'report_failure',
];

/** `toEvent` untuk banyak baris dengan foto bukti kejadian (SATU kueri bagi seluruh halaman). */
export async function toEventsWithProofs(
  env: Env,
  rows: readonly SerialEventRow[],
  viewer: { user: UserContext; buId: string },
): Promise<SerialEventDto[]> {
  const ids = rows
    .filter((row) => PROOF_EVENT_TYPES.includes(row.type.trim()))
    .map((row) => row.id.trim());
  const photos = await listProofsByEvents(env.DB, ids, (proof) =>
    canManageProof(viewer.user, proof.createdBy, viewer.buId),
  );
  return rows.map((row) => toEvent(row, photos.get(row.id.trim()) ?? []));
}

/** Serial lengkap dengan stiker (nama) untuk DTO; BU di luar hak baca = `NOT_FOUND`. */
export async function loadSerialDto(env: Env, user: UserContext, id: string): Promise<SerialDto> {
  // Baca: BU saat ini ATAU BU di riwayat (spek serial unik se-sistem §5.3); serial terhapus hanya bagi pemulih.
  return serialDtoOfRow(env, user, await loadReadableSerialRow(env, user, id));
}

async function serialDtoOfRow(env: Env, user: UserContext, row: SerialRow): Promise<SerialDto> {
  const [stickers, cases, buHistory, arrival] = await Promise.all([
    loadSerialStickers(env.DB, row.id.trim()),
    loadCases(env.DB, row.id.trim()),
    loadBuHistory(env.DB, row.id.trim()),
    loadSerialArrival(env.DB, user, { serial: row.serial, serial2: row.serial2 }),
  ]);
  return toDto(row, stickers, cases, buHistory, arrival);
}

/** Cap tulisan pelaku: `updated_at` dan `updated_by` yang berlaku sesudah tulisannya. */
export interface SerialWriteStamp {
  updatedAt: string;
  updatedBy: string;
}

/**
 * Jawaban sesudah tulisan TERSIMPAN (keputusan pemilik 2026-12-04, spek soft delete §5 butir 27): serial yang dihapus pihak lain
 * di sela komit dan pembacaan ini tetap dijawab berhasil, bukan `NOT_FOUND`. Pemegang hak Pulihkan menerima keadaan apa
 * adanya (bertanda terhapus); selain itu tanda hapus dibuang dan `updatedAt`/`updatedBy` memakai cap tulisan pelaku,
 * sehingga penghapus dan waktunya tidak ikut terkirim.
 */
export async function loadSerialDtoAfterWrite(
  env: Env,
  user: UserContext,
  id: string,
  written: SerialWriteStamp,
): Promise<SerialDto> {
  const { row, hideDeletion } = await loadSerialRowForReply(env, user, id);
  const dto = await serialDtoOfRow(env, user, row);
  if (!hideDeletion) return dto;
  const { deleted: _deleted, ...live } = dto;
  return { ...live, ...written };
}

/** Detail serial beserta linimasa: maks. 500 kejadian TERBARU, terbaru di atas (`seq` menurun); `eventsTruncated` bila ada yang lebih lama. */
export async function getSerial(
  env: Env,
  user: UserContext,
  input: GetSerialInput,
): Promise<GetSerialOutput> {
  const serial = await loadSerialDto(env, user, input.id);
  const { events, truncated } = await loadSerialEvents(env.DB, serial.id);
  const problemPhotos = serial.proofProblemCount
    ? await listFailedProofsBySerial(env.DB, serial.id, (proof) =>
        canManageProof(user, proof.createdBy, serial.buId),
      )
    : [];
  const qcResult = await loadLatestQcResult(env, serial.id);
  return {
    serial: qcResult === null ? serial : { ...serial, qcResult },
    events: await toEventsWithProofs(env, events, { user, buId: serial.buId }),
    eventsTruncated: truncated,
    problemPhotos,
  };
}

function encodeSerialCursor(row: { created_at: string; id: string }): string {
  return `${row.created_at}~${row.id.trim()}`;
}

/**
 * `true` hanya bila konteks MENGETAHUI seluruh id BU (`allBuIds`, tak kosong) dan semuanya ada di `readable`. Dalam
 * kasus itu predikat BU pada daftar tak membatasi apa pun (BU terhapus tetap memberi hak, BU baru ikut terhitung karena
 * konteks dimuat per permintaan), sehingga dapat dibuang demi indeks urutan. Tak diketahui atau ragu = `false` (jalur
 * dengan predikat BU); fungsi ini TIDAK PERNAH boleh melonggarkan hak baca.
 */
export function readsAllBus(
  user: Pick<UserContext, 'allBuIds'>,
  readable: readonly string[],
): boolean {
  const all = user.allBuIds;
  if (all === undefined || all.length === 0) return false;
  const have = new Set(readable);
  return all.every((id) => have.has(id));
}

/** Daftar serial pada BU yang boleh dibaca (himpunan kosong = hasil kosong tanpa kueri). */
export async function listSerials(
  env: Env,
  user: UserContext,
  input: SerialListInput,
): Promise<SerialListOutput> {
  const buIds = readableBuIds(user);
  const restorable = input.deleted === true ? restorableSerialsSql(user) : null;
  // Daftar "Terhapus" hanya bagi pemegang `serial: manage` pada minimal satu BU (selain itu `FORBIDDEN`) dan terbatas
  // pada serial yang boleh dipulihkannya.
  if (restorable !== null && buIdsWithLevel(user.businessUnits, 'serial', 'manage').length === 0) {
    throw appError('FORBIDDEN', 'Anda tidak berhak melihat Serial Number terhapus');
  }
  if (buIds.length === 0) return { items: [], nextCursor: null };
  const limit = input.limit ?? SERIAL_LIST_DEFAULT_LIMIT;
  const filter: SerialListFilter = { buIds, limit };
  if (readsAllBus(user, buIds)) filter.allBus = true;
  else if (buIds.length <= SERIAL_PER_BU_ARMS_MAX) filter.perBuArms = true;
  if (restorable !== null) filter.deleted = restorable;
  if (input.whRecorded !== undefined) filter.whRecorded = input.whRecorded;
  if (input.needsProof === true) filter.needsProof = true;
  if (input.needsQcForm === true) filter.needsQcForm = true;
  const query = normalizeSerial(input.query ?? '');
  if (query !== '') {
    const stripped = query.replace(/[:.-]/g, '');
    const looksLikeMac = /^[0-9A-F:.-]+$/.test(query) && stripped !== query && stripped !== '';
    filter.prefixes = looksLikeMac ? [query, stripped] : [query];
  }
  if (input.serials !== undefined && input.serials.trim() !== '') {
    filter.serials = splitSerialInput(input.serials, SERIAL_LIMITS.inputLines).serials;
  }
  // Filter jamak menang atas yang tunggal; keduanya hanya menyempit (irisan dengan BU terbaca tetap berlaku).
  const one = <T>(
    many: readonly T[] | undefined,
    single: T | undefined,
  ): readonly T[] | undefined => many ?? (single === undefined ? undefined : [single]);
  const filterBuIds = one(input.buIds, input.buId);
  if (filterBuIds) filter.filterBuIds = filterBuIds;
  const itemIds = one(input.itemIds, input.itemId);
  if (itemIds) filter.itemIds = itemIds;
  const locationIds = one(input.locationIds, input.locationId);
  if (locationIds) filter.locationIds = locationIds;
  const statuses = one<string>(input.statuses, input.status);
  if (statuses) filter.statuses = statuses;
  const custodies = one<string>(input.custodies, input.custody);
  if (custodies) filter.custodies = custodies;
  if (input.from !== undefined) filter.from = input.from;
  if (input.to !== undefined) filter.to = input.to;
  if (input.createdBys !== undefined) filter.createdBys = input.createdBys;
  else if (input.createdBy !== undefined) filter.createdBy = input.createdBy;
  if (input.cursor !== undefined) {
    const match = /^(.+)~(.+)$/.exec(input.cursor);
    if (match?.[1] && match[2]) filter.cursor = { createdAt: match[1], id: match[2] };
  }
  const rows = await listSerialRows(env.DB, filter);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  // `canManage` (hak Hapus/Pulihkan; aditif): `serial: manage` pada SEMUA BU riwayat tiap serial, jadi klien tak menebak
  // dari BU saat ini saja. Tanpa BU ber-`manage` sama sekali, semuanya `false` tanpa kueri riwayat.
  const mayManage = buIdsWithLevel(user.businessUnits, 'serial', 'manage').length > 0;
  const involved = mayManage
    ? await involvedBuIdsMany(
        env.DB,
        page.map((row) => row.id.trim()),
      )
    : new Map<string, string[]>();
  return {
    items: page.map((row) => ({
      ...toSummary(row),
      // Penanda Keluar Gudang hanya pada daftar (kontrak `SerialSummaryDto`).
      whCreated: Number(row.wh_created) === 1,
      whRecorded: Number(row.wh_recorded) === 1,
      needsProof: Number(row.needs_proof) === 1,
      needsQcForm: Number(row.needs_qc_form) === 1,
      ...qcPdfOf(row.qc_pdf),
      canManage:
        mayManage && canManageSerial(user, involved.get(row.id.trim()) ?? [row.bu_id.trim()]),
    })),
    nextCursor: rows.length > limit && last ? encodeSerialCursor(last) : null,
  };
}

/** Membaca `latestQcPdfSql` menjadi `SerialSummaryDto.qcPdf`. */
function qcPdfOf(value: string | null | undefined): Pick<SerialSummaryDto, 'qcPdf'> {
  const [id, state, attached] = (value ?? '').split('|').map((part) => part.trim());
  if (!id) return {};
  return {
    qcPdf: {
      id,
      state: state === 'ready' || state === 'failed' ? state : 'pending',
      available: attached === '1',
    },
  };
}

export const STALE_MESSAGE =
  'Serial Number sudah diubah orang lain. Muat ulang halaman, lalu coba lagi';

/** Stempel baru yang selalu lebih besar dari yang lama (jam yang sama = +1 ms) agar CAS `updated_at` tak tertipu. */
export function nextStamp(now: string, previous: string): string {
  return now > previous ? now : new Date(Date.parse(previous) + 1).toISOString();
}

export function validationError(field: string, message: string) {
  return appError('VALIDATION', message, { [field]: message });
}

/** Memuat serial yang boleh ditulis user; di luar hak tulis atau tak ada = `NOT_FOUND`, versi tak cocok = basi. */
export async function loadWritableRow(
  env: Env,
  user: UserContext,
  id: string,
  expectedUpdatedAt: string,
): Promise<SerialRow> {
  const row = await loadSerialRow(env.DB, id);
  if (!row || !canWriteBu(user, row.bu_id.trim())) {
    throw appError('NOT_FOUND', 'Serial Number tidak ditemukan');
  }
  if (row.updated_at !== expectedUpdatedAt) throw staleError(STALE_MESSAGE);
  return row;
}

/** Pernyataan penulisan `serial_numbers` untuk perubahan nomor satu unit (lihat `updateOnce`). */
function numberStatements(
  env: Env,
  serialId: string,
  itemId: string,
  change: {
    serial: string | undefined;
    currentSerial: string;
    serial2: string | undefined;
    currentSerial2: string;
  },
): DbStatement[] {
  const slotUpdate = (slot: 1 | 2, value: string): DbStatement =>
    env.DB.prepare('UPDATE serial_numbers SET serial = ? WHERE serial_id = ? AND slot = ?').bind(
      value,
      serialId,
      slot,
    );
  // Kedua nomor berubah dan salah satu nilai baru sama dengan nilai LAMA slot lainnya (tukar murni A/B -> B/A, atau
  // putar A/B -> B/C dan A/B -> C/A): indeks unik menolak nilai yang masih dipegang slot lain di tengah batch, jadi
  // slot 1 dipindah ke nomor sementara dulu (hanya hidup di dalam transaksi ini).
  const needsTemp =
    change.serial !== undefined &&
    change.serial2 !== undefined &&
    change.currentSerial2 !== '' &&
    (change.serial === change.currentSerial2 || change.serial2 === change.currentSerial);
  if (needsTemp) {
    return [
      slotUpdate(1, `~swap~${serialId}`),
      slotUpdate(2, change.serial2 as string),
      slotUpdate(1, change.serial as string),
    ];
  }
  return [
    ...(change.serial !== undefined ? [slotUpdate(1, change.serial)] : []),
    ...(change.serial2 !== undefined
      ? change.currentSerial2 === ''
        ? [
            // Nomor ke-2 BARU: item harus masih berserial dua saat komit (lihat `pairItemGuardStmt`).
            pairItemGuardStmt(env.DB, itemId),
            insertSerialNumberStmt(env.DB, serialId, 2, change.serial2),
          ]
        : [slotUpdate(2, change.serial2)]
      : []),
  ];
}

interface UpdateTarget {
  id: string;
  expectedUpdatedAt: string;
  fields: Partial<SerialEditable>;
}

/**
 * Satu pembaruan: hanya kolom yang benar-benar berubah ditulis, dengan kejadian `data_changed` (`changes` berlabel
 * terbaca). Tanpa perubahan: tidak menulis apa pun. Stok dan `serial_stickers` TIDAK disentuh; `recorded_location_id`
 * tetap. Mengembalikan stempel `updated_at` sesudahnya.
 */
async function updateOnce(
  env: Env,
  user: UserContext,
  target: UpdateTarget,
  today: string,
): Promise<SerialWriteStamp> {
  const parsed = parseEditable(target.fields, today, false);
  if (!parsed.ok) throw validationError(parsed.field, parsed.message);
  const fields = parsed.fields;
  const row = await loadWritableRow(env, user, target.id, target.expectedUpdatedAt);
  const buId = row.bu_id.trim();
  const set: Partial<Record<SerialColumn, string | number>> = {};
  const changes: SerialChangeDto[] = [];
  const currentItemLabel = `${row.brand_name ?? ''} ${(row.model ?? '').trim()}`.trim();

  const currentSerial2 = row.serial2;
  // Nomor ke-2: mengisi/mengganti boleh, kembali ke satu nomor tidak (keputusan spek Bagian 3).
  let nextSerial2: string | undefined;
  if (fields.serial2 !== undefined) {
    if (fields.serial2 === '') {
      if (currentSerial2 !== '') {
        throw validationError('serial2', 'Unit berpasangan tidak bisa kembali ke satu serial');
      }
    } else if (fields.serial2 !== currentSerial2) {
      nextSerial2 = fields.serial2;
    }
  }
  const finalItemId = fields.itemId ?? row.item_id.trim();
  const finalSerial = fields.serial ?? row.serial;
  const finalSerial2 = nextSerial2 ?? currentSerial2;
  if (finalSerial2 !== '') {
    if (finalSerial2 === finalSerial) throw validationError('serial2', SAME_SERIAL_MESSAGE);
    if ((await serialCountOfItem(env.DB, finalItemId)) !== 2) {
      throw validationError(
        fields.itemId !== undefined && nextSerial2 === undefined ? 'itemId' : 'serial2',
        'Unit ini punya dua serial; tipe harus berpasangan',
      );
    }
  }
  if (fields.serial !== undefined && fields.serial !== row.serial) {
    // Serial Number unik se-sistem: bentrok dengan catatan di BU mana pun. Indeks unik (`serials_serial`) tetap penjaga
    // akhir; pemeriksaan ini menjaga juga selama indeks belum terpasang (ada serial ganda lama yang belum disatukan).
    const taken = await env.DB.prepare(
      "SELECT 1 AS present FROM serial_numbers WHERE serial = ? AND deleted_at = '' AND serial_id <> ?",
    )
      .bind(fields.serial, row.id.trim())
      .first<{ present: number }>();
    if (taken) {
      throw appError('CONFLICT', DUPLICATE_MESSAGE, { serial: DUPLICATE_MESSAGE });
    }
    set.serial = fields.serial;
    changes.push({ field: 'serial', from: row.serial, to: fields.serial });
  }
  if (nextSerial2 !== undefined) {
    const takenBy = await env.DB.prepare(
      "SELECT 1 AS present FROM serial_numbers WHERE serial = ? AND deleted_at = '' AND serial_id <> ?",
    )
      .bind(nextSerial2, row.id.trim())
      .first<{ present: number }>();
    if (takenBy) {
      const message = `Serial ${nextSerial2} sudah dipakai unit lain`;
      throw appError('CONFLICT', message, { serial2: message });
    }
    changes.push({
      field: 'serial2',
      from: currentSerial2 === '' ? null : currentSerial2,
      to: nextSerial2,
    });
  }
  if (fields.itemId !== undefined && fields.itemId !== row.item_id.trim()) {
    if (!(await activeItemWritableForBu(env.DB, fields.itemId, buId, user))) {
      throw validationError('itemId', ITEM_MESSAGE);
    }
    set.item_id = fields.itemId;
    changes.push({
      field: 'item',
      from: currentItemLabel,
      to: (await itemLabelOf(env.DB, fields.itemId)) ?? '',
    });
  }
  // Gerbang tipe Barang Masuk (keputusan pemilik 2026-12-18): hanya diperiksa bila itemId, serial, atau serial2
  // berubah dibanding data tersimpan; menyunting catatan/tanggal/lokasi saja tidak diperiksa.
  const serialChanged = set.serial !== undefined;
  const serial2Changed = nextSerial2 !== undefined;
  const itemChanged = set.item_id !== undefined;
  if (serialChanged || serial2Changed || itemChanged) {
    const checks =
      finalSerial2 !== ''
        ? [
            { serial: finalSerial, itemId: finalItemId },
            { serial: finalSerial2, itemId: finalItemId },
          ]
        : [{ serial: finalSerial, itemId: finalItemId }];
    const mismatches = await findArrivalMismatches(env.DB, checks);
    const firstHit = mismatches.get(finalSerial);
    const secondHit = !firstHit && finalSerial2 !== '' ? mismatches.get(finalSerial2) : undefined;
    const hit = firstHit
      ? { serial: finalSerial, mismatch: firstHit, field: itemChanged ? 'itemId' : 'serial' }
      : secondHit
        ? {
            serial: finalSerial2,
            mismatch: secondHit,
            field: itemChanged ? 'itemId' : 'serial2',
          }
        : null;
    if (hit !== null) {
      const chosenModel = itemChanged
        ? ((await itemModelAny(env.DB, finalItemId)) ?? '')
        : (row.model ?? '').trim() || ((await itemModelAny(env.DB, finalItemId)) ?? '');
      throw validationError(
        hit.field,
        arrivalMismatchMessage(hit.serial, chosenModel, hit.mismatch),
      );
    }
  }
  if (fields.testDate !== undefined && fields.testDate !== row.test_date) {
    set.test_date = fields.testDate;
    changes.push({ field: 'testDate', from: row.test_date, to: fields.testDate });
  }
  const currentSample = Number(row.sample) === 1;
  if (fields.sample !== undefined && fields.sample !== currentSample) {
    set.sample = fields.sample ? 1 : 0;
    changes.push({
      field: 'sample',
      from: currentSample ? 'Ya' : 'Tidak',
      to: fields.sample ? 'Ya' : 'Tidak',
    });
  }
  if (fields.note !== undefined && fields.note !== row.note) {
    set.note = fields.note;
    changes.push({
      field: 'note',
      from: row.note === '' ? null : row.note,
      to: fields.note === '' ? null : fields.note,
    });
  }
  if (fields.locationId !== undefined && fields.locationId !== row.location_id.trim()) {
    // Keputusan pemilik 2026-11-13: lokasi hanya berubah lewat alur kirim/terima selama custody bukan QC.
    if (row.custody !== 'qc') throw validationError('locationId', LOCATION_LOCKED_MESSAGE);
    const name = await activeLocationName(env.DB, fields.locationId);
    if (name === null) throw validationError('locationId', LOCATION_MESSAGE);
    set.location_id = fields.locationId;
    changes.push({ field: 'location', from: row.location_name ?? '', to: name });
  }
  if (changes.length === 0) return { updatedAt: row.updated_at, updatedBy: row.updated_by };

  const now = nextStamp(nowIso(env), row.updated_at);
  await batchGuarded(
    env.DB,
    [
      updateSerialStmt(env.DB, {
        id: row.id.trim(),
        expectedUpdatedAt: row.updated_at,
        now,
        actorEmail: user.email,
        set,
      }),
      // Slot 1 (`serial_numbers`) mencerminkan `serials.serial`; nomor ke-2 ditulis di slot 2. Menukar kedua nomor lewat
      // satu nomor sementara (unik per unit) agar indeks unik tidak menolak langkah di tengah.
      ...numberStatements(env, row.id.trim(), row.item_id.trim(), {
        serial: set.serial === undefined ? undefined : String(set.serial),
        currentSerial: row.serial,
        serial2: nextSerial2,
        currentSerial2,
      }),
      insertNextEventStmt(env.DB, {
        id: newId(),
        serialId: row.id.trim(),
        caseId: '',
        type: 'data_changed',
        occurredOn: today,
        now,
        actorId: user.userId ?? '',
        actorName: user.name,
        actorTeam: 'qc',
        message: '',
        changes,
        data: {},
      }),
    ],
    SERIAL_CONFLICTS,
    STALE_MESSAGE,
  );
  return { updatedAt: now, updatedBy: user.email };
}

/** `serials.update`: PUT utuh bidang yang dapat diubah; CAS `updated_at` (usang = 412 bila `If-Match`). */
export async function updateSerial(
  env: Env,
  input: UpdateSerialInput,
  user: UserContext,
): Promise<SerialDto> {
  const today = wibDateIso(nowOf(env));
  const { id, expectedUpdatedAt, ...fields } = input;
  const written = await updateOnce(env, user, { id, expectedUpdatedAt, fields }, today);
  return loadSerialDtoAfterWrite(env, user, id, written);
}

/** `serials.updateBatch` (maks. 200): tiap baris atomik sendiri; hasil per baris, urut masukan. */
export async function updateSerialBatch(
  env: Env,
  input: UpdateSerialBatchInput,
  user: UserContext,
): Promise<UpdateSerialBatchOutput> {
  const today = wibDateIso(nowOf(env));
  const results: UpdateSerialBatchRowResult[] = [];
  for (const raw of input.rows) {
    const source =
      typeof raw === 'object' && raw !== null ? (raw as unknown as Record<string, unknown>) : {};
    const id = typeof source.id === 'string' ? source.id : '';
    if (
      id === '' ||
      typeof source.expectedUpdatedAt !== 'string' ||
      typeof source.fields !== 'object' ||
      source.fields === null
    ) {
      results.push({ id, result: 'invalid', message: 'Baris tidak valid' });
      continue;
    }
    try {
      const { updatedAt } = await updateOnce(
        env,
        user,
        {
          id,
          expectedUpdatedAt: source.expectedUpdatedAt,
          fields: source.fields as Partial<SerialEditable>,
        },
        today,
      );
      results.push({ id, result: 'updated', message: '', updatedAt });
    } catch (error) {
      if (!isAppError(error)) {
        console.error('serials.updateBatch: baris gagal', error instanceof Error ? error.name : '');
        results.push({ id, result: 'error', message: 'Serial Number gagal diubah. Coba lagi' });
      } else if (error.stale) {
        results.push({ id, result: 'stale', message: error.message });
      } else if (error.code === 'CONFLICT') {
        results.push({ id, result: 'duplicate', message: error.message });
      } else if (error.code === 'NOT_FOUND') {
        results.push({ id, result: 'invalid', message: 'Serial Number tidak ditemukan' });
      } else {
        results.push({ id, result: 'invalid', message: error.message });
      }
    }
  }
  return { results };
}
