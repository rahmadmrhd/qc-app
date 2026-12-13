import { isValidEmail } from '@server/core/email';
import { readMailLists } from '@server/core/mail-lists';
import type { ObjectReader } from '@server/core/validate';
import { readObject } from '@server/core/validate';
import { validateLocationIds } from '@server/modules/handover/validate';
import type {
  AdjustStockBatchInput,
  AdjustStockBatchRow,
  AdjustStockInput,
  GetStickerInput,
  GetStickerTypeInput,
  ListStickerStockInput,
  ListStickersInput,
  ListStickerTypesInput,
  OpeningStockInput,
  OpnameInput,
  OpnameRowInput,
  RecordStockBatchInput,
  RecordStockBatchRow,
  RecordStockInput,
  SaveStickerInput,
  SaveStickerSettingsInput,
  SaveStickerTypeInput,
  SetStickerStatusInput,
  SetStickerTypeStatusInput,
  StickerTypeAffectedInput,
  StockHistoryInput,
} from '@shared/contract';
import { type ItemFilter, readItemFilter } from '@shared/item-match';
import type { StockCount } from '@shared/stickers';
import { isStockClientId, piecesOfCount, STICKER_LIMITS, STICKER_RULES } from '@shared/stickers';
import { parseStockCursor } from './stock-repo';

const STATUS_VALUES = ['active', 'inactive'] as const;

/** `expectedUpdatedAt` (dari header If-Match): wajib saat mengubah (ada `id`), diabaikan saat membuat. */
function readExpectedUpdatedAt(reader: ObjectReader, id: string | undefined): string {
  const value = reader.optionalId('expectedUpdatedAt');
  if (id !== undefined && value === undefined) {
    reader.fail('expectedUpdatedAt', 'Versi wajib diisi saat mengubah');
  }
  return value ?? '';
}

export function validateSaveStickerType(raw: unknown): SaveStickerTypeInput {
  const reader = readObject(raw);
  const id = reader.optionalId('id');
  const expectedUpdatedAt = readExpectedUpdatedAt(reader, id);
  const name = reader.str('name', { required: true, max: STICKER_LIMITS.nameMax });
  // `group` dikirim apa adanya bersama jenis sistem (nama dan aturan dikunci); service menolaknya untuk jenis biasa.
  const rule = reader.oneOf('rule', STICKER_RULES);
  const rawDefault = reader.raw('defaultMinQty');
  const defaultMinQty =
    rawDefault === undefined || rawDefault === null
      ? undefined
      : readQtyField(rawDefault, reader, 'defaultMinQty', 'Minimum stok bawaan');
  const rawAll = reader.raw('appliesToAllItems');
  if (rawAll !== undefined && rawAll !== null && typeof rawAll !== 'boolean') {
    reader.fail('appliesToAllItems', 'Penanda berlaku untuk semua item tidak valid');
  }
  const rawFilter = reader.raw('itemFilter');
  let itemFilter: ItemFilter | undefined;
  if (rawFilter !== undefined && rawFilter !== null) {
    const read = readItemFilter(rawFilter);
    if (read.ok) itemFilter = read.filter;
    else reader.fail('itemFilter', read.message);
  }
  reader.done();
  const appliesToAllItems = typeof rawAll === 'boolean' ? rawAll : undefined;
  const base = {
    name,
    rule,
    ...(defaultMinQty === undefined ? {} : { defaultMinQty }),
    ...(appliesToAllItems === undefined ? {} : { appliesToAllItems }),
    ...(itemFilter === undefined ? {} : { itemFilter }),
  };
  return id ? { id, expectedUpdatedAt, ...base } : base;
}

export function validateStickerTypeAffected(raw: unknown): StickerTypeAffectedInput {
  const reader = readObject(raw);
  const read = readItemFilter(reader.raw('filter'));
  if (!read.ok) reader.fail('filter', read.message);
  reader.done();
  if (!read.ok) throw new Error('unreachable');
  return { filter: read.filter };
}

/** Batas wajar jumlah BU per stiker (menjaga ukuran kueri; sama dengan BU bawaan merk). */
const STICKER_BU_MAX = 50;

export function readFileId(value: unknown, reader: ObjectReader): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || value.trim() === '' || value.trim().length > 100) {
    reader.fail('fileId', 'Gambar tidak valid');
    return null;
  }
  return value.trim();
}

export function readQtyField(
  value: unknown,
  reader: ObjectReader,
  field: string,
  label: string,
): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > STICKER_LIMITS.qtyMax
  ) {
    reader.fail(field, `${label} harus bilangan bulat 0 sampai ${STICKER_LIMITS.qtyMax}`);
    return 0;
  }
  return value;
}

/**
 * Stok awal per lokasi (hanya saat membuat stiker): daftar baris, satu lokasi satu baris; tiap baris lokasi wajib,
 * jumlah bulat 1 sampai `qtyMax`, `clientId` wajib (UUID huruf kecil). Daftar kosong = tak ada stok awal.
 */
export function readOpeningStocks(
  value: unknown,
  reader: ObjectReader,
): OpeningStockInput[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    reader.fail('openingStock', 'Stok awal harus berupa daftar lokasi');
    return undefined;
  }
  if (value.length > STICKER_LIMITS.openingRows) {
    reader.fail('openingStock', `Stok awal maksimal ${STICKER_LIMITS.openingRows} lokasi`);
    return undefined;
  }
  const rows: OpeningStockInput[] = [];
  const locations = new Set<string>();
  const clients = new Set<string>();
  for (const [index, entry] of value.entries()) {
    const label = `Stok awal baris ${index + 1}`;
    const nested = readObject(entry);
    const rawLocation = nested.raw('locationId');
    const quantity = nested.raw('quantity');
    const clientId = nested.raw('clientId');
    nested.done();
    // Galat baris dilaporkan ke field `openingStock` (satu-satunya yang dipetakan form), bukan field bersarang.
    const locationId = typeof rawLocation === 'string' ? rawLocation.trim() : '';
    if (locationId === '' || locationId.length > 100) {
      reader.fail('openingStock', `${label}: lokasi tidak valid`);
      return undefined;
    }
    if (
      typeof quantity !== 'number' ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > STICKER_LIMITS.qtyMax
    ) {
      reader.fail(
        'openingStock',
        `${label}: jumlah harus bilangan bulat 1 sampai ${STICKER_LIMITS.qtyMax}`,
      );
      return undefined;
    }
    if (typeof clientId !== 'string' || !isStockClientId(clientId)) {
      reader.fail('openingStock', `${label}: clientId tidak valid`);
      return undefined;
    }
    if (locations.has(locationId)) {
      reader.fail('openingStock', `${label}: lokasi sudah dipakai baris lain`);
      return undefined;
    }
    if (clients.has(clientId)) {
      reader.fail('openingStock', `${label}: clientId ganda`);
      return undefined;
    }
    locations.add(locationId);
    clients.add(clientId);
    rows.push({ locationId, quantity, clientId });
  }
  return rows;
}

/** Daftar id BU: dirapikan, kembar dibuang; boleh kosong (aturan jenis diperiksa servis). */
function readBuIds(value: unknown, reader: ObjectReader): string[] {
  if (!Array.isArray(value)) {
    reader.fail('businessUnitIds', 'Harus berupa daftar BU');
    return [];
  }
  const result: string[] = [];
  for (const entry of value) {
    const id = typeof entry === 'string' ? entry.trim() : '';
    if (id === '' || id.length > 100) {
      reader.fail('businessUnitIds', 'BU tidak valid');
      return [];
    }
    if (!result.includes(id)) result.push(id);
  }
  if (result.length > STICKER_BU_MAX) {
    reader.fail('businessUnitIds', `Maksimal ${STICKER_BU_MAX} BU`);
  }
  return result;
}

export function validateSaveSticker(raw: unknown): SaveStickerInput {
  const reader = readObject(raw);
  const id = reader.optionalId('id');
  const expectedUpdatedAt = readExpectedUpdatedAt(reader, id);
  const typeId = reader.str('typeId', { required: true, max: 100 });
  const name = reader.str('name', { required: true, max: STICKER_LIMITS.nameMax });
  const alias = reader.str('alias', { max: STICKER_LIMITS.aliasMax });
  const fileId = readFileId(reader.raw('fileId'), reader);
  const rawMinQty = reader.raw('minQty');
  if (id !== undefined && (rawMinQty === undefined || rawMinQty === null)) {
    reader.fail('minQty', 'Batas minimum wajib diisi saat mengubah');
  }
  const minQty =
    rawMinQty === undefined || rawMinQty === null
      ? undefined
      : readQtyField(rawMinQty, reader, 'minQty', 'Batas minimum');
  const businessUnitIds = readBuIds(reader.raw('businessUnitIds'), reader);
  const openingStocks = readOpeningStocks(reader.raw('openingStocks'), reader);
  if (id !== undefined && openingStocks !== undefined && openingStocks.length > 0) {
    reader.fail('openingStock', 'Stok awal hanya dapat diisi saat membuat stiker');
  }
  reader.done();
  const base = {
    typeId,
    name,
    alias,
    fileId,
    businessUnitIds,
    ...(minQty === undefined ? {} : { minQty }),
    ...(openingStocks === undefined || openingStocks.length === 0 ? {} : { openingStocks }),
  };
  return id ? { id, expectedUpdatedAt, ...base } : base;
}

export function validateSetStickerStatus(raw: unknown): SetStickerStatusInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const status = reader.oneOf('status', STATUS_VALUES);
  reader.done();
  return { id, status };
}

const LIST_STATUS_VALUES = ['active', 'inactive', 'deleted', 'all'] as const;

/** Masukan daftar boleh kosong; `status` opsional (`deleted` hanya bagi `sticker: manage`, dicek di service). */
function readListStatus(raw: unknown): { status?: (typeof LIST_STATUS_VALUES)[number] } | null {
  if (raw === null || raw === undefined) return null;
  const reader = readObject(raw);
  const value = reader.raw('status');
  if (value === undefined || value === null || value === '') {
    reader.done();
    return {};
  }
  const status = reader.oneOf('status', LIST_STATUS_VALUES);
  reader.done();
  return { status };
}

export function validateListStickers(raw: unknown): ListStickersInput | null {
  return readListStatus(raw);
}

export function validateListStickerTypes(raw: unknown): ListStickerTypesInput | null {
  return readListStatus(raw);
}

/** `id` saja (get, remove, restore). */
function readIdOnly(raw: unknown): { id: string } {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  reader.done();
  return { id };
}

export function validateGetSticker(raw: unknown): GetStickerInput {
  return readIdOnly(raw);
}

export function validateGetStickerType(raw: unknown): GetStickerTypeInput {
  return readIdOnly(raw);
}

export function validateSetStickerTypeStatus(raw: unknown): SetStickerTypeStatusInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const status = reader.oneOf('status', STATUS_VALUES);
  reader.done();
  return { id, status };
}

// ---------------------------------------------------------------------------------------------------------------
// Stok
// ---------------------------------------------------------------------------------------------------------------

export function validateListStickerStock(raw: unknown): ListStickerStockInput {
  return { locationIds: validateLocationIds(raw) };
}

const STOCK_PAGE_DEFAULT_LIMIT = 50;
const STOCK_PAGE_MAX_LIMIT = 200;

export function validateStockHistory(raw: unknown): StockHistoryInput {
  const locationIds = validateLocationIds(raw);
  const reader = readObject(raw);
  const stickerId = reader.optionalId('stickerId');
  const cursor = reader.raw('cursor');
  if (
    cursor !== undefined &&
    cursor !== null &&
    (typeof cursor !== 'string' || parseStockCursor(cursor) === null)
  ) {
    reader.fail('cursor', 'Kursor tidak valid');
  }
  const limit = reader.raw('limit') ?? STOCK_PAGE_DEFAULT_LIMIT;
  if (
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > STOCK_PAGE_MAX_LIMIT
  ) {
    reader.fail('limit', `Batas halaman harus 1-${STOCK_PAGE_MAX_LIMIT}`);
  }
  reader.done();
  return {
    locationIds,
    limit: limit as number,
    ...(stickerId === undefined ? {} : { stickerId }),
    ...(typeof cursor === 'string' ? { cursor } : {}),
  };
}

/** Bilangan bulat 0..qtyMax (bukan NaN/pecahan/teks). */
function isCountPart(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= STICKER_LIMITS.qtyMax
  );
}

/**
 * Hitungan lembar: bentuk, batas baris, dan total butir (`minPieces`..qtyMax) diperiksa di sini. Mengembalikan
 * hitungan atau pesan galat.
 */
function parseCount(value: unknown, minPieces: number): StockCount | string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return 'Hitungan tidak valid';
  }
  const source = value as { rows?: unknown; loose?: unknown };
  if (!Array.isArray(source.rows) || source.rows.length > STICKER_LIMITS.countRows) {
    return `Maksimal ${STICKER_LIMITS.countRows} baris lembar`;
  }
  const rows: StockCount['rows'] = [];
  for (const row of source.rows as unknown[]) {
    const entry = row as { sheets?: unknown; perSheet?: unknown } | null;
    if (
      typeof entry !== 'object' ||
      entry === null ||
      !isCountPart(entry.sheets) ||
      !isCountPart(entry.perSheet)
    ) {
      return 'Jumlah lembar dan isi per lembar harus bilangan bulat tidak negatif';
    }
    rows.push({ sheets: entry.sheets, perSheet: entry.perSheet });
  }
  if (!isCountPart(source.loose)) return 'Butir harus bilangan bulat tidak negatif';
  const count: StockCount = { rows, loose: source.loose };
  const pieces = piecesOfCount(count);
  if (pieces < minPieces || pieces > STICKER_LIMITS.qtyMax) {
    return `Jumlah butir harus ${minPieces} sampai ${STICKER_LIMITS.qtyMax}`;
  }
  return count;
}

/** Hitungan catatan stok masuk/keluar: minimal 1 butir; galat dilaporkan di field `count`. */
function readCount(value: unknown, reader: ObjectReader): StockCount | undefined {
  const parsed = parseCount(value, 1);
  if (typeof parsed === 'string') {
    reader.fail('count', parsed);
    return undefined;
  }
  return parsed;
}

const RECORD_KINDS = ['in', 'out'] as const;

export function validateRecordStock(raw: unknown): RecordStockInput {
  const reader = readObject(raw);
  const locationId = reader.str('locationId', { required: true, max: 100 });
  const stickerId = reader.str('stickerId', { required: true, max: 100 });
  const kind = reader.oneOf('kind', RECORD_KINDS);
  const reason = reader.str('reason', { max: STICKER_LIMITS.reasonMax });
  if (kind === 'out' && reason === '') {
    reader.fail('reason', 'Alasan wajib diisi');
  }
  const quantityRaw = reader.raw('quantity');
  const countRaw = reader.raw('count');
  const hasQuantity = quantityRaw !== undefined && quantityRaw !== null;
  const hasCount = countRaw !== undefined && countRaw !== null;
  let quantity: number | undefined;
  let count: StockCount | undefined;
  if (hasQuantity === hasCount) {
    reader.fail('quantity', 'Isi tepat satu: jumlah butir atau hitungan lembar');
  } else if (hasQuantity) {
    if (
      typeof quantityRaw !== 'number' ||
      !Number.isInteger(quantityRaw) ||
      quantityRaw < 1 ||
      quantityRaw > STICKER_LIMITS.qtyMax
    ) {
      reader.fail('quantity', `Jumlah harus bilangan bulat 1 sampai ${STICKER_LIMITS.qtyMax}`);
    } else {
      quantity = quantityRaw;
    }
  } else {
    count = readCount(countRaw, reader);
  }
  reader.done();
  return {
    locationId,
    stickerId,
    kind,
    reason,
    ...(quantity === undefined ? {} : { quantity }),
    ...(count === undefined ? {} : { count }),
  };
}

export function validateAdjustStock(raw: unknown): AdjustStockInput {
  const reader = readObject(raw);
  const locationId = reader.str('locationId', { required: true, max: 100 });
  const stickerId = reader.str('stickerId', { required: true, max: 100 });
  const reason = reader.str('reason', { required: true, max: STICKER_LIMITS.reasonMax });
  const delta = reader.raw('delta');
  if (
    typeof delta !== 'number' ||
    !Number.isInteger(delta) ||
    delta === 0 ||
    Math.abs(delta) > STICKER_LIMITS.qtyMax
  ) {
    reader.fail(
      'delta',
      `Perubahan harus bilangan bulat bukan 0, maksimal ${STICKER_LIMITS.qtyMax}`,
    );
  }
  reader.done();
  return { locationId, stickerId, delta: delta as number, reason };
}

/** Kunci pasangan stiker x lokasi. */
const pairKey = (stickerId: string, locationId: string): string =>
  JSON.stringify([stickerId, locationId]);

/**
 * Stok opname: 1..`opnameRows` baris, pasangan stiker x lokasi unik; hitungan boleh 0 butir (stok dinolkan).
 * `locationIds` diturunkan dari SEMUA baris (isian klien diabaikan) agar router memeriksa setiap lokasi.
 */
export function validateOpname(raw: unknown): OpnameInput {
  const reader = readObject(raw);
  const value = reader.raw('rows');
  const rows: OpnameRowInput[] = [];
  if (!Array.isArray(value) || value.length < 1 || value.length > STICKER_LIMITS.opnameRows) {
    reader.fail('rows', `Isi 1 sampai ${STICKER_LIMITS.opnameRows} baris`);
  } else {
    const seen = new Set<string>();
    for (const [index, entry] of (value as unknown[]).entries()) {
      const label = `Baris ${index + 1}`;
      const source = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<
        string,
        unknown
      >;
      const stickerId = typeof source.stickerId === 'string' ? source.stickerId.trim() : '';
      const locationId = typeof source.locationId === 'string' ? source.locationId.trim() : '';
      const expected = source.expectedQty;
      if (
        stickerId === '' ||
        stickerId.length > 100 ||
        locationId === '' ||
        locationId.length > 100
      ) {
        reader.fail('rows', `${label}: stiker dan lokasi wajib diisi`);
        break;
      }
      if (typeof expected !== 'number' || !Number.isSafeInteger(expected)) {
        reader.fail('rows', `${label}: stok yang dihitung harus bilangan bulat`);
        break;
      }
      const count = parseCount(source.count, 0);
      if (typeof count === 'string') {
        reader.fail('rows', `${label}: ${count}`);
        break;
      }
      const key = pairKey(stickerId, locationId);
      if (seen.has(key)) {
        reader.fail('rows', `${label}: pasangan stiker dan lokasi kembar`);
        break;
      }
      seen.add(key);
      rows.push({ stickerId, locationId, expectedQty: expected, count });
    }
  }
  reader.done();
  return { rows, locationIds: [...new Set(rows.map((row) => row.locationId))] };
}

/** Batas wajar jumlah baris minimum bawaan per simpan (jenis stiker jarang melebihi puluhan). */
const SETTINGS_DEFAULTS_MAX = 200;

function readAlertSettings(
  value: unknown,
  reader: ObjectReader,
): SaveStickerSettingsInput['alert'] {
  const fallback = {
    enabled: false,
    recipients: [] as string[],
    cc: [] as string[],
    bcc: [] as string[],
    digestHour: 8,
    intervalDays: 1,
  };
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    reader.fail('alert', 'Pengaturan email harus berupa objek');
    return fallback;
  }
  const source = value as Record<string, unknown>;
  if (typeof source.enabled !== 'boolean') reader.fail('enabled', 'Sakelar harus true atau false');
  const hour = source.digestHour;
  if (typeof hour !== 'number' || !Number.isInteger(hour) || hour < 0 || hour > 23) {
    reader.fail('digestHour', 'Jam harus bilangan bulat 0 sampai 23');
  }
  // Klien lama (halaman yang belum dimuat ulang) tidak mengirim selang: dibaca sebagai tiap hari.
  const interval = source.intervalDays === undefined ? 1 : source.intervalDays;
  if (
    typeof interval !== 'number' ||
    !Number.isInteger(interval) ||
    interval < 1 ||
    interval > STICKER_LIMITS.alertIntervalDaysMax
  ) {
    reader.fail(
      'intervalDays',
      `Selang harus bilangan bulat 1 sampai ${STICKER_LIMITS.alertIntervalDaysMax} hari`,
    );
  }
  const lists = readMailLists(source, {
    max: STICKER_LIMITS.alertRecipientsMax,
    isValid: isValidEmail,
    fail: (field, message) => reader.fail(field, message),
  });
  return {
    enabled: source.enabled === true,
    recipients: lists.recipients,
    cc: lists.cc,
    bcc: lists.bcc,
    digestHour: typeof hour === 'number' ? hour : 8,
    intervalDays: typeof interval === 'number' ? interval : 1,
  };
}

function readDefaults(
  value: unknown,
  reader: ObjectReader,
): NonNullable<SaveStickerSettingsInput['defaults']> {
  // Tak dikirim = tak ada yang diubah (klien baru tak mengirimnya; kompatibel dengan klien lama).
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > SETTINGS_DEFAULTS_MAX) {
    reader.fail('defaults', 'Minimum bawaan harus berupa daftar (maks. 200 baris)');
    return [];
  }
  const rows: NonNullable<SaveStickerSettingsInput['defaults']> = [];
  const seen = new Set<string>();
  for (const item of value) {
    const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
    const typeId = typeof row.typeId === 'string' ? row.typeId.trim() : '';
    const qty = row.defaultMinQty;
    if (typeId === '' || typeId.length > 100 || seen.has(typeId)) {
      reader.fail('defaults', 'Jenis stiker tidak valid atau ganda');
      return [];
    }
    if (
      typeof qty !== 'number' ||
      !Number.isInteger(qty) ||
      qty < 0 ||
      qty > STICKER_LIMITS.qtyMax
    ) {
      reader.fail(
        'defaults',
        `Minimum bawaan harus bilangan bulat 0 sampai ${STICKER_LIMITS.qtyMax}`,
      );
      return [];
    }
    seen.add(typeId);
    rows.push({ typeId, defaultMinQty: qty });
  }
  return rows;
}

/** `expectedUpdatedAt` boleh kosong/tak ada (penyimpanan pertama; tanpa If-Match). */
export function validateSaveStickerSettings(raw: unknown): SaveStickerSettingsInput {
  const reader = readObject(raw);
  const expectedUpdatedAt = reader.optionalId('expectedUpdatedAt') ?? '';
  const alert = readAlertSettings(reader.raw('alert'), reader);
  const defaults = readDefaults(reader.raw('defaults'), reader);
  reader.done();
  return { expectedUpdatedAt, alert, defaults };
}

/** Membaca `rows` entri batch: 1..`opnameRows` objek ber-stiker+lokasi, pasangan unik; `readRow` mengurai sisanya. */
function readBatchRows<Row extends { stickerId: string; locationId: string; clientId?: string }>(
  reader: ObjectReader,
  readRow: (source: Record<string, unknown>, label: string) => Row | string,
): Row[] {
  const value = reader.raw('rows');
  const rows: Row[] = [];
  if (!Array.isArray(value) || value.length < 1 || value.length > STICKER_LIMITS.opnameRows) {
    reader.fail('rows', `Isi 1 sampai ${STICKER_LIMITS.opnameRows} baris`);
    return rows;
  }
  const seen = new Set<string>();
  const seenClientIds = new Set<string>();
  for (const [index, entry] of (value as unknown[]).entries()) {
    const label = `Baris ${index + 1}`;
    const source = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<
      string,
      unknown
    >;
    const stickerId = typeof source.stickerId === 'string' ? source.stickerId.trim() : '';
    const locationId = typeof source.locationId === 'string' ? source.locationId.trim() : '';
    if (
      stickerId === '' ||
      stickerId.length > 100 ||
      locationId === '' ||
      locationId.length > 100
    ) {
      reader.fail('rows', `${label}: stiker dan lokasi wajib diisi`);
      break;
    }
    const key = pairKey(stickerId, locationId);
    if (seen.has(key)) {
      reader.fail('rows', `${label}: pasangan stiker dan lokasi kembar`);
      break;
    }
    seen.add(key);
    // `clientId` opsional (kunci idempoten K1): kosong = tanpa; ada tetapi bukan UUID huruf kecil atau kembar = galat.
    const rawClientId = source.clientId;
    let clientId: string | undefined;
    if (rawClientId !== undefined && rawClientId !== null && rawClientId !== '') {
      if (typeof rawClientId !== 'string' || !isStockClientId(rawClientId)) {
        reader.fail('rows', `${label}: clientId tidak valid`);
        break;
      }
      if (seenClientIds.has(rawClientId)) {
        reader.fail('rows', `${label}: clientId kembar dalam satu permintaan`);
        break;
      }
      seenClientIds.add(rawClientId);
      clientId = rawClientId;
    }
    const parsed = readRow(source, label);
    if (typeof parsed === 'string') {
      reader.fail('rows', `${label}: ${parsed}`);
      break;
    }
    rows.push(clientId === undefined ? parsed : { ...parsed, clientId });
  }
  return rows;
}

/** Lokasi semua baris (unik, urut kemunculan); dipakai router untuk memeriksa SETIAP lokasi. */
const locationsOf = (rows: readonly { locationId: string }[]): string[] => [
  ...new Set(rows.map((row) => row.locationId)),
];

/** Entri stok masuk/keluar batch: `kind`, `reason` (wajib untuk `out`), dan baris `quantity` atau `count`. */
export function validateRecordStockBatch(raw: unknown): RecordStockBatchInput {
  const reader = readObject(raw);
  const kind = reader.oneOf('kind', RECORD_KINDS);
  const reason = reader.str('reason', { max: STICKER_LIMITS.reasonMax });
  if (kind === 'out' && reason === '') reader.fail('reason', 'Alasan wajib diisi');
  const rows = readBatchRows<RecordStockBatchRow>(reader, (source) => {
    const quantity = source.quantity;
    const count = source.count;
    const hasQuantity = quantity !== undefined && quantity !== null;
    const hasCount = count !== undefined && count !== null;
    if (hasQuantity === hasCount) return 'Isi tepat satu: jumlah butir atau hitungan lembar';
    const base = {
      stickerId: (source.stickerId as string).trim(),
      locationId: (source.locationId as string).trim(),
    };
    if (hasQuantity) {
      if (
        typeof quantity !== 'number' ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > STICKER_LIMITS.qtyMax
      ) {
        return `Jumlah harus bilangan bulat 1 sampai ${STICKER_LIMITS.qtyMax}`;
      }
      return { ...base, quantity };
    }
    const parsed = parseCount(count, 1);
    return typeof parsed === 'string' ? parsed : { ...base, count: parsed };
  });
  reader.done();
  return { kind, reason, rows, locationIds: locationsOf(rows) };
}

/** Koreksi stok batch: `reason` wajib, baris `delta` bilangan bulat bukan 0. */
export function validateAdjustStockBatch(raw: unknown): AdjustStockBatchInput {
  const reader = readObject(raw);
  const reason = reader.str('reason', { required: true, max: STICKER_LIMITS.reasonMax });
  const rows = readBatchRows<AdjustStockBatchRow>(reader, (source) => {
    const delta = source.delta;
    if (
      typeof delta !== 'number' ||
      !Number.isInteger(delta) ||
      delta === 0 ||
      Math.abs(delta) > STICKER_LIMITS.qtyMax
    ) {
      return `Perubahan harus bilangan bulat bukan 0, maksimal ${STICKER_LIMITS.qtyMax}`;
    }
    return {
      stickerId: (source.stickerId as string).trim(),
      locationId: (source.locationId as string).trim(),
      delta,
    };
  });
  reader.done();
  return { reason, rows, locationIds: locationsOf(rows) };
}
