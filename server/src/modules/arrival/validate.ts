import { appError } from '@server/core/errors';
import { readFilterList, readObject } from '@server/core/validate';
import { ARRIVAL_LIMITS, skuKeyOf } from '@shared/arrival';
import type {
  ArrivalSerialGroupBy,
  ArrivalSkuMapEntry,
  CheckArrivalSerialsInput,
  CheckArrivalSkusInput,
  GetArrivalInput,
  ImportArrivalFinishInput,
  ImportArrivalRowInput,
  ImportArrivalRowsInput,
  ImportArrivalStartInput,
  ListArrivalItemOptionsInput,
  ListArrivalRowsInput,
  ListArrivalSerialGroupsInput,
  ListArrivalSerialsInput,
  ListArrivalsInput,
  ListArrivalTypeOptionsInput,
  RemoveArrivalInput,
  RestoreArrivalInput,
  UpdateArrivalInput,
} from '@shared/contract';
import { hasControlChars } from '@shared/postel';
import { isIsoDate } from '@shared/serials';

export const ARRIVAL_LIST_DEFAULT_LIMIT = 50;
export const ARRIVAL_LIST_MAX_LIMIT = 100;
export const ARRIVAL_ROWS_DEFAULT_LIMIT = 100;
export const ARRIVAL_ROWS_MAX_LIMIT = 200;
export const ARRIVAL_ITEM_OPTIONS_DEFAULT_LIMIT = 50;
export const ARRIVAL_ITEM_OPTIONS_MAX_LIMIT = 50;
export const ARRIVAL_CHECK_SKUS_MAX = 500;
export const ARRIVAL_CHECK_SERIALS_MAX = 100;
export const ARRIVAL_SERIALS_DEFAULT_LIMIT = 50;
export const ARRIVAL_SERIALS_MAX_LIMIT = 100;
export const ARRIVAL_SERIAL_GROUPS_LIMIT = 50;
export const ARRIVAL_SKU_MAP_MAX = 500;
/** Batas atas kolom `INT` bertanda MariaDB (`chunk_index`, `row_count`, `seq`): melampauinya ditolak 400 bukan 500. */
const MAX_INT32 = 2_147_483_647;
/** Batas aman panjang string serial mentah per baris (di atas 64 tetap dihitung `invalid`, bukan meledakkan JSON). */
const RAW_SERIAL_MAX = 256;
const CLIENT_ID_RE = /^[A-Za-z0-9-]{8,40}$/;

/**
 * Hitung panjang dalam titik kode Unicode (code point), BUKAN satuan UTF-16 `.length`.
 * Selaras dengan pemeriksa pratinjau klien (`web/src/modules/arrival/lib/column-guess.ts`) dan `VARCHAR(N)` MariaDB
 * (`CHAR_LENGTH` utf8mb4 menghitung code point), sehingga SKU/Carton/PO/catatan berkarakter di luar BMP dinilai sama.
 */
const codePointLength = (text: string): number => [...text].length;

/** Karakter kontrol selain tab/LF/CR atau pengatur arah teks (bidi) pada catatan Markdown. */
function hasNoteControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d) continue;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
    if (code === 0x200e || code === 0x200f) return true;
    if ((code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)) return true;
  }
  return false;
}

function readLimit(reader: ReturnType<typeof readObject>, max: number): number | undefined {
  const limit = reader.raw('limit');
  if (limit === undefined || limit === null) return undefined;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > max) {
    reader.fail('limit', `Batas halaman harus 1-${max}`);
    return undefined;
  }
  return limit;
}

function readOptionalText(
  reader: ReturnType<typeof readObject>,
  key: string,
  max: number,
  options: { allowMultiline?: boolean } = {},
): string {
  const raw = reader.raw(key);
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') {
    reader.fail(key, 'Harus berupa teks');
    return '';
  }
  const value = options.allowMultiline ? raw : raw.trim();
  if (codePointLength(value) > max) {
    reader.fail(key, `Maksimal ${max} karakter`);
    return value;
  }
  if (options.allowMultiline ? hasNoteControlChars(value) : hasControlChars(value)) {
    reader.fail(key, 'Memuat karakter tidak valid');
  }
  return value;
}

export function validateListArrivals(raw: unknown): ListArrivalsInput {
  const reader = readObject(raw ?? {});
  const q = reader.str('q', { max: 100 });
  const brandIds = readFilterList(reader, 'brandIds');
  const buIds = readFilterList(reader, 'buIds');
  const itemIds = readFilterList(reader, 'itemIds');
  const statusRaw = reader.raw('status');
  let status: 'live' | 'deleted' | undefined;
  if (statusRaw !== undefined && statusRaw !== null && statusRaw !== '') {
    if (statusRaw === 'live' || statusRaw === 'deleted') status = statusRaw;
    else reader.fail('status', 'Status tidak valid');
  }
  const cursor = reader.str('cursor', { max: 200 });
  const limit = readLimit(reader, ARRIVAL_LIST_MAX_LIMIT);
  reader.done();
  return {
    ...(q !== '' ? { q } : {}),
    ...(brandIds ? { brandIds } : {}),
    ...(buIds ? { buIds } : {}),
    ...(itemIds ? { itemIds } : {}),
    ...(status ? { status } : {}),
    ...(cursor !== '' ? { cursor } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

export function validateGetArrival(raw: unknown): GetArrivalInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  reader.done();
  return { id };
}

export function validateListArrivalRows(raw: unknown): ListArrivalRowsInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const itemId = reader.str('itemId', { max: 100 });
  const q = reader.str('q', { max: 100 });
  // Kursor = nilai `seq` terakhir (INT32 0..2147483647, maks. 10 digit).
  const cursor = reader.str('cursor', { max: 10 });
  if (cursor !== '' && (!/^\d+$/.test(cursor) || Number(cursor) > MAX_INT32)) {
    reader.fail('cursor', 'Kursor tidak valid');
  }
  const limit = readLimit(reader, ARRIVAL_ROWS_MAX_LIMIT);
  reader.done();
  return {
    id,
    ...(itemId !== '' ? { itemId } : {}),
    ...(q !== '' ? { q } : {}),
    ...(cursor !== '' ? { cursor } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

export function validateListArrivalItemOptions(raw: unknown): ListArrivalItemOptionsInput {
  const reader = readObject(raw ?? {});
  const brandId = reader.str('brandId', { required: true, max: 100 });
  const buId = reader.str('buId', { required: true, max: 100 });
  const query = reader.str('query', { max: 100 });
  const ids = readFilterList(reader, 'ids');
  const cursor = reader.str('cursor', { max: 200 });
  const limit = readLimit(reader, ARRIVAL_ITEM_OPTIONS_MAX_LIMIT);
  reader.done();
  return {
    brandId,
    buId,
    ...(query !== '' ? { query } : {}),
    ...(ids ? { ids } : {}),
    ...(cursor !== '' ? { cursor } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

function readSkuMap(reader: ReturnType<typeof readObject>): ArrivalSkuMapEntry[] | undefined {
  const raw = reader.raw('skuMap');
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    reader.fail('skuMap', 'Pemetaan SKU tidak valid');
    return undefined;
  }
  if (raw.length > ARRIVAL_SKU_MAP_MAX) {
    reader.fail('skuMap', `Maksimal ${ARRIVAL_SKU_MAP_MAX} pemetaan SKU`);
    return undefined;
  }
  const seenKeys = new Set<string>();
  const out: ArrivalSkuMapEntry[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      reader.fail('skuMap', 'Pemetaan SKU tidak valid');
      return undefined;
    }
    const obj = entry as Record<string, unknown>;
    if (typeof obj.sku !== 'string') {
      reader.fail('skuMap', 'Setiap SKU pemetaan wajib diisi');
      return undefined;
    }
    const sku = obj.sku.trim();
    const key = skuKeyOf(sku);
    if (
      sku === '' ||
      key === '' ||
      codePointLength(sku) > ARRIVAL_LIMITS.skuMax ||
      hasControlChars(sku)
    ) {
      reader.fail('skuMap', 'Pemetaan SKU memuat SKU tidak valid');
      return undefined;
    }
    if (
      typeof obj.itemId !== 'string' ||
      obj.itemId.trim() === '' ||
      obj.itemId.length > 100 ||
      hasControlChars(obj.itemId)
    ) {
      reader.fail('skuMap', 'Pemetaan SKU memuat itemId tidak valid');
      return undefined;
    }
    if (seenKeys.has(key)) {
      reader.fail('skuMap', 'Pemetaan SKU tidak boleh memuat SKU ganda');
      return undefined;
    }
    seenKeys.add(key);
    out.push({ sku, itemId: obj.itemId });
  }
  return out.length > 0 ? out : undefined;
}

export function validateCheckArrivalSkus(raw: unknown): CheckArrivalSkusInput {
  const reader = readObject(raw);
  const brandId = reader.str('brandId', { required: true, max: 100 });
  const buId = reader.str('buId', { required: true, max: 100 });
  const skusRaw = reader.raw('skus');
  const skus: string[] = [];
  if (!Array.isArray(skusRaw)) {
    reader.fail('skus', 'Daftar SKU tidak valid');
  } else if (skusRaw.length > ARRIVAL_CHECK_SKUS_MAX) {
    reader.fail('skus', `Maksimal ${ARRIVAL_CHECK_SKUS_MAX} SKU per permintaan`);
  } else {
    for (const entry of skusRaw) {
      if (typeof entry !== 'string') {
        reader.fail('skus', 'Setiap SKU harus berupa teks');
        break;
      }
      const trimmed = entry.trim();
      if (
        trimmed === '' ||
        codePointLength(trimmed) > ARRIVAL_LIMITS.skuMax ||
        hasControlChars(trimmed)
      ) {
        reader.fail('skus', `Setiap SKU harus 1-${ARRIVAL_LIMITS.skuMax} karakter yang valid`);
        break;
      }
      skus.push(trimmed);
    }
  }
  const skuMap = readSkuMap(reader);
  reader.done();
  return { brandId, buId, skus, ...(skuMap ? { skuMap } : {}) };
}

export function validateImportArrivalStart(raw: unknown): ImportArrivalStartInput {
  const reader = readObject(raw);
  const clientId = reader.str('clientId', { required: true, max: 40 });
  if (clientId !== '' && !CLIENT_ID_RE.test(clientId)) {
    reader.fail('clientId', 'clientId tidak valid');
  }
  const arrivedOn = reader.str('arrivedOn', { required: true, max: 10 });
  if (arrivedOn !== '' && !isIsoDate(arrivedOn)) {
    reader.fail('arrivedOn', 'Tanggal kedatangan tidak valid');
  }
  const poNumber = readOptionalText(reader, 'poNumber', ARRIVAL_LIMITS.poMax);
  const brandId = reader.str('brandId', { required: true, max: 100 });
  const buId = reader.str('buId', { required: true, max: 100 });
  const note = readOptionalText(reader, 'note', ARRIVAL_LIMITS.noteMax, { allowMultiline: true });
  const fileName = readOptionalText(reader, 'fileName', 255);
  reader.done();
  return { clientId, arrivedOn, poNumber, brandId, buId, note, fileName };
}

export function validateImportArrivalRows(raw: unknown): ImportArrivalRowsInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const chunkIndexRaw = reader.raw('chunkIndex');
  let chunkIndex = 0;
  if (
    typeof chunkIndexRaw !== 'number' ||
    !Number.isInteger(chunkIndexRaw) ||
    chunkIndexRaw < 0 ||
    chunkIndexRaw > MAX_INT32
  ) {
    reader.fail('chunkIndex', 'Indeks potongan tidak valid');
  } else {
    chunkIndex = chunkIndexRaw;
  }
  const rowLabel = (index: number) => `Potongan ${chunkIndex + 1}, baris ${index + 1}`;
  const rowsRaw = reader.raw('rows');
  const rows: ImportArrivalRowInput[] = [];
  if (!Array.isArray(rowsRaw) || rowsRaw.length === 0) {
    reader.fail('rows', 'Minimal satu baris per potongan');
  } else if (rowsRaw.length > ARRIVAL_LIMITS.chunkRows) {
    reader.fail('rows', `Maksimal ${ARRIVAL_LIMITS.chunkRows} baris per potongan`);
  } else {
    for (let i = 0; i < rowsRaw.length; i++) {
      const entry = rowsRaw[i];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        reader.fail('rows', `${rowLabel(i)} tidak valid`);
        break;
      }
      const obj = entry as Record<string, unknown>;
      if (typeof obj.serial !== 'string' || obj.serial.length > RAW_SERIAL_MAX) {
        reader.fail('rows', `${rowLabel(i)}: serial tidak valid`);
        break;
      }
      if (
        obj.serial2 !== undefined &&
        obj.serial2 !== null &&
        (typeof obj.serial2 !== 'string' || obj.serial2.length > RAW_SERIAL_MAX)
      ) {
        reader.fail('rows', `${rowLabel(i)}: serial 2 tidak valid`);
        break;
      }
      if (typeof obj.sku !== 'string') {
        reader.fail('rows', `${rowLabel(i)}: SKU wajib diisi`);
        break;
      }
      const sku = obj.sku.trim();
      if (sku === '' || codePointLength(sku) > ARRIVAL_LIMITS.skuMax || hasControlChars(sku)) {
        reader.fail('rows', `${rowLabel(i)}: SKU tidak valid`);
        break;
      }
      if (obj.cartonId !== undefined && obj.cartonId !== null && typeof obj.cartonId !== 'string') {
        reader.fail('rows', `${rowLabel(i)}: Carton ID harus berupa teks`);
        break;
      }
      const cartonId = typeof obj.cartonId === 'string' ? obj.cartonId.trim() : '';
      if (codePointLength(cartonId) > ARRIVAL_LIMITS.cartonMax || hasControlChars(cartonId)) {
        reader.fail('rows', `${rowLabel(i)}: Carton ID tidak valid`);
        break;
      }
      rows.push({
        serial: obj.serial,
        ...(typeof obj.serial2 === 'string' ? { serial2: obj.serial2 } : {}),
        sku,
        cartonId,
      });
    }
  }
  const skuMap = readSkuMap(reader);
  reader.done();
  return { id, chunkIndex, rows, ...(skuMap ? { skuMap } : {}) };
}

export function validateImportArrivalFinish(raw: unknown): ImportArrivalFinishInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const rowCountRaw = reader.raw('rowCount');
  let rowCount = 0;
  if (
    typeof rowCountRaw !== 'number' ||
    !Number.isInteger(rowCountRaw) ||
    rowCountRaw < 0 ||
    rowCountRaw > MAX_INT32
  ) {
    reader.fail('rowCount', 'Jumlah baris tidak valid');
  } else {
    rowCount = rowCountRaw;
  }
  reader.done();
  return { id, rowCount };
}

export function validateUpdateArrival(raw: unknown): UpdateArrivalInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const expectedUpdatedAt = reader.str('expectedUpdatedAt', { required: true, max: 40 });
  const arrivedOn = reader.str('arrivedOn', { required: true, max: 10 });
  if (arrivedOn !== '' && !isIsoDate(arrivedOn)) {
    reader.fail('arrivedOn', 'Tanggal kedatangan tidak valid');
  }
  const poNumber = readOptionalText(reader, 'poNumber', ARRIVAL_LIMITS.poMax);
  const note = readOptionalText(reader, 'note', ARRIVAL_LIMITS.noteMax, { allowMultiline: true });
  reader.done();
  return { id, expectedUpdatedAt, arrivedOn, poNumber, note };
}

export function validateRemoveArrival(raw: unknown): RemoveArrivalInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  reader.done();
  return { id };
}

export function validateRestoreArrival(raw: unknown): RestoreArrivalInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  reader.done();
  return { id };
}

export function assertValidRowCount(count: number): void {
  if (count <= 0) {
    throw appError('VALIDATION', 'Minimal satu baris serial untuk menyelesaikan impor', {
      rowCount: 'Minimal satu baris',
    });
  }
}

export function validateCheckArrivalSerials(raw: unknown): CheckArrivalSerialsInput {
  const reader = readObject(raw);
  const itemsRaw = reader.raw('items');
  const items: CheckArrivalSerialsInput['items'] = [];
  if (!Array.isArray(itemsRaw) || itemsRaw.length === 0) {
    reader.fail('items', 'Daftar serial tidak valid');
  } else if (itemsRaw.length > ARRIVAL_CHECK_SERIALS_MAX) {
    reader.fail('items', `Maksimal ${ARRIVAL_CHECK_SERIALS_MAX} serial per permintaan`);
  } else {
    for (const entry of itemsRaw) {
      const serial = (entry as { serial?: unknown } | null)?.serial;
      const itemId = (entry as { itemId?: unknown } | null)?.itemId;
      if (
        typeof serial !== 'string' ||
        typeof itemId !== 'string' ||
        serial.trim() === '' ||
        serial.length > RAW_SERIAL_MAX ||
        itemId.trim() === '' ||
        itemId.length > 100
      ) {
        reader.fail('items', 'Serial atau tipe tidak valid');
        break;
      }
      items.push({ serial, itemId: itemId.trim() });
    }
  }
  reader.done();
  return { items };
}

/** Field bersama `arrivals.serials` dan `arrivals.serialGroups`. */
function readArrivalSerialQuery(reader: ReturnType<typeof readObject>, maxLimit: number) {
  const q = reader.str('q', { max: 100 });
  const groupBy = reader.str('groupBy', { max: 20 });
  if (groupBy !== '' && groupBy !== 'entry-item' && groupBy !== 'item-entry') {
    reader.fail('groupBy', 'Pengelompokan tidak valid');
  }
  const buIds = readFilterList(reader, 'buIds');
  const itemIds = readFilterList(reader, 'itemIds');
  // Kursor = offset baris, dibatasi agar tak memindai seluruh tabel (maks. 1.000.000).
  const cursor = reader.str('cursor', { max: 7 });
  if (cursor !== '' && (!/^\d+$/.test(cursor) || Number(cursor) > 1_000_000)) {
    reader.fail('cursor', 'Kursor tidak valid');
  }
  const limit = readLimit(reader, maxLimit);
  return {
    ...(q !== '' ? { q } : {}),
    ...(groupBy !== '' ? { groupBy: groupBy as ArrivalSerialGroupBy } : {}),
    ...(buIds ? { buIds } : {}),
    ...(itemIds ? { itemIds } : {}),
    ...(cursor !== '' ? { cursor } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

export function validateListArrivalSerials(raw: unknown): ListArrivalSerialsInput {
  const reader = readObject(raw ?? {});
  const entryId = reader.str('entryId', { max: 100 });
  const query = readArrivalSerialQuery(reader, ARRIVAL_SERIALS_MAX_LIMIT);
  reader.done();
  return { ...query, ...(entryId !== '' ? { entryId } : {}) };
}

export function validateListArrivalSerialGroups(raw: unknown): ListArrivalSerialGroupsInput {
  const reader = readObject(raw ?? {});
  const parentId = reader.str('parentId', { max: 100 });
  const query = readArrivalSerialQuery(reader, ARRIVAL_SERIAL_GROUPS_LIMIT);
  reader.done();
  return { ...query, ...(parentId !== '' ? { parentId } : {}) };
}

export function validateListArrivalTypeOptions(raw: unknown): ListArrivalTypeOptionsInput {
  const reader = readObject(raw ?? {});
  const query = reader.str('query', { max: 100 });
  const ids = readFilterList(reader, 'ids');
  const cursor = reader.str('cursor', { max: 200 });
  const limit = readLimit(reader, ARRIVAL_ITEM_OPTIONS_MAX_LIMIT);
  reader.done();
  return {
    ...(query !== '' ? { query } : {}),
    ...(ids ? { ids } : {}),
    ...(cursor !== '' ? { cursor } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}
