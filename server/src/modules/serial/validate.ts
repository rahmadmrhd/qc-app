import { appError } from '@server/core/errors';
import { readMailLists } from '@server/core/mail-lists';
import { readFilterList, readObject } from '@server/core/validate';
import { BATCH_MAX } from '@shared/batch';
import type {
  ApiInput,
  ApplyStickersBatchInput,
  GetSerialCaseInput,
  GetSerialInput,
  ListSerialCreatorOptionsInput,
  ListSerialItemOptionsInput,
  SaveSerialBatchInput,
  SaveSerialServiceSettingsInput,
  SaveSerialSettingsInput,
  SerialActInput,
  SerialCaseListInput,
  SerialEditable,
  SerialHistoryInput,
  SerialListInput,
  SerialLookupInput,
  SerialLookupManyInput,
  SerialReportNewInput,
  SerialRowInput,
  SerialStickerOptionsInput,
  UpdateSerialBatchInput,
  UpdateSerialBatchRowInput,
  UpdateSerialInjectInput,
  UpdateSerialInput,
} from '@shared/contract';
import { extractFileRefs } from '@shared/items';
import type { MailLists } from '@shared/mail-lists';
import { hasBidiControls, hasControlChars, isPostelRecipient } from '@shared/postel';
import { FORBIDDEN_QC_FIELD_KEYS, QC_FORM_LIMITS, type QcAnswers } from '@shared/qc-form';
import {
  isApplyStickersClientId,
  isIsoDate,
  listSerialsTooLong,
  normalizeSerial,
  readSerialInject,
  SERIAL_ACTIONS,
  SERIAL_CUSTODIES,
  SERIAL_LIMITS,
  SERIAL_PROOF_LIMITS,
  SERIAL_RECORDER_TOKEN_MAX,
  SERIAL_REPORT_LIMITS,
  SERIAL_STATUSES,
  SERVICE_DIAGNOSIS_STAGES,
  type SerialAction,
  type SerialCustody,
  type SerialInject,
  type SerialStatus,
  serialProblem,
} from '@shared/serials';

export const SERIAL_ITEM_OPTIONS_DEFAULT_LIMIT = 20;
export const SERIAL_ITEM_OPTIONS_MAX_LIMIT = 50;
/** Maks. id item pada `serials.itemOptions` mode `itemIds` (GET: ikut URL). */
export const SERIAL_ITEM_IDS_MAX = 50;
export const SERIAL_LIST_DEFAULT_LIMIT = 50;
export const SERIAL_LIST_MAX_LIMIT = 100;

/**
 * Opsi item untuk pencatat: input boleh kosong; `cursor` buram (kunci item terakhir). Bila `itemIds` ada (mode id),
 * `query`, `cursor`, dan `limit` DIABAIKAN sepenuhnya (nilai tak valid pun tidak ditolak), sesuai kontrak.
 */
export function validateListSerialItemOptions(raw: unknown): ListSerialItemOptionsInput {
  const reader = readObject(raw ?? {});
  const itemIdsRaw = reader.raw('itemIds');
  if (itemIdsRaw !== undefined && itemIdsRaw !== null) {
    // `cursor`/`limit`/`query` sengaja tidak dibaca: pada mode id nilainya (valid atau tidak) diabaikan.
    if (
      !Array.isArray(itemIdsRaw) ||
      itemIdsRaw.length > SERIAL_ITEM_IDS_MAX ||
      !itemIdsRaw.every((id) => isText(id, 100))
    ) {
      reader.fail('itemIds', `Maksimal ${SERIAL_ITEM_IDS_MAX} id tipe yang valid`);
    }
    reader.done();
    return { itemIds: [...new Set(itemIdsRaw as string[])] };
  }
  const cursor = reader.raw('cursor');
  if (cursor !== undefined && cursor !== null && (typeof cursor !== 'string' || cursor === '')) {
    reader.fail('cursor', 'Kursor tidak valid');
  }
  const limit = reader.raw('limit');
  if (
    limit !== undefined &&
    limit !== null &&
    (typeof limit !== 'number' ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > SERIAL_ITEM_OPTIONS_MAX_LIMIT)
  ) {
    reader.fail('limit', `Batas halaman harus 1-${SERIAL_ITEM_OPTIONS_MAX_LIMIT}`);
  }
  const query = reader.str('query', { max: 100 });
  reader.done();
  return {
    ...(typeof limit === 'number' ? { limit } : {}),
    ...(typeof cursor === 'string' ? { cursor } : {}),
    ...(query !== '' ? { query } : {}),
  };
}

export const SERIAL_CREATOR_DEFAULT_LIMIT = 50;
export const SERIAL_CREATOR_MAX_LIMIT = 100;
/** Pencarian pencatat dimulai dari sekian karakter (menjaga kueri tak memindai tabel besar). */
export const SERIAL_CREATOR_QUERY_MIN = 2;

/** Pilihan pencatat: `query` (min. 2 karakter bila diisi), `ids` (maks. 20 email), `cursor` (email), `limit` 1-100. */
export function validateListSerialCreatorOptions(raw: unknown): ListSerialCreatorOptionsInput {
  const reader = readObject(raw ?? {});
  const query = reader.str('query', { max: 100 }).trim();
  if (query !== '' && query.length < SERIAL_CREATOR_QUERY_MIN) {
    reader.fail('query', `Pencarian minimal ${SERIAL_CREATOR_QUERY_MIN} karakter`);
  }
  const ids = readFilterList(reader, 'ids', { maxLength: 255 });
  const cursor = reader.str('cursor', { max: 255 });
  const limit = reader.raw('limit');
  if (
    limit !== undefined &&
    limit !== null &&
    (typeof limit !== 'number' ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > SERIAL_CREATOR_MAX_LIMIT)
  ) {
    reader.fail('limit', `Batas halaman harus 1-${SERIAL_CREATOR_MAX_LIMIT}`);
  }
  reader.done();
  return {
    ...(query !== '' ? { query } : {}),
    ...(ids ? { ids: [...new Set(ids)] } : {}),
    ...(cursor !== '' ? { cursor } : {}),
    ...(typeof limit === 'number' ? { limit } : {}),
  };
}

export function validateSerialStickerOptions(raw: unknown): SerialStickerOptionsInput {
  const reader = readObject(raw);
  const itemId = reader.str('itemId', { required: true, max: 100 });
  const buId = reader.str('buId', { required: true, max: 100 });
  const serialId = reader.str('serialId', { max: 100 });
  reader.done();
  return serialId === '' ? { itemId, buId } : { itemId, buId, serialId };
}

export function validateSerialRowStickerOptions(
  raw: unknown,
): ApiInput<'serials.rowStickerOptions'> {
  const reader = readObject(raw);
  const recorder = readRecorder(reader.raw('recorder'));
  if (recorder === null) reader.fail('recorder', RECORDER_MESSAGE);
  else if (recorder === undefined) reader.fail('recorder', 'Wajib diisi');
  reader.done();
  return { ...validateSerialStickerOptions(raw), recorder: recorder as string };
}

export function validateSerialTypeCheck(raw: unknown): ApiInput<'serials.typeCheck'> {
  const reader = readObject(raw);
  const list = reader.raw('types');
  const ok =
    Array.isArray(list) &&
    list.length > 0 &&
    list.length <= SERIAL_LIMITS.batchRows &&
    list.every((text) => typeof text === 'string' && text.length <= 200);
  if (!ok)
    reader.fail(
      'types',
      `1 sampai ${SERIAL_LIMITS.batchRows} teks, masing-masing maks. 200 karakter`,
    );
  reader.done();
  return { types: list as string[] };
}

/**
 * Pratinjau impor: jawabannya sejajar dengan masukan, jadi baris tak sah menolak SELURUH permintaan dan baris ganda
 * dipertahankan.
 */
export function validateSerialImportPreview(raw: unknown): ApiInput<'serials.importPreview'> {
  const reader = readObject(raw);
  const buId = reader.str('buId', { required: true, max: 100 });
  const list = reader.raw('rows');
  const rows: ApiInput<'serials.importPreview'>['rows'] = [];
  if (!Array.isArray(list) || list.length === 0) {
    reader.fail('rows', 'Minimal satu baris');
  } else if (list.length > SERIAL_LIMITS.batchRows) {
    reader.fail('rows', `Maksimal ${SERIAL_LIMITS.batchRows} baris per permintaan`);
  } else {
    for (const [index, entry] of list.entries()) {
      const source = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<
        string,
        unknown
      >;
      const read = (value: unknown): string | null => {
        if (typeof value !== 'string' || value.length > 100) return null;
        const serial = normalizeSerial(value);
        return serialProblem(serial) === null ? serial : null;
      };
      const serial = read(source.serial);
      const serial2 = (source.serial2 ?? '') === '' ? undefined : read(source.serial2);
      const testDate = source.testDate;
      if (
        serial === null ||
        serial2 === null ||
        serial2 === serial ||
        typeof testDate !== 'string' ||
        !isIsoDate(testDate)
      ) {
        reader.fail('rows', `Baris #${index + 1} tidak valid`);
        break;
      }
      rows.push({ serial, ...(serial2 === undefined ? {} : { serial2 }), testDate });
    }
  }
  reader.done();
  return { buId, rows };
}

export const ROW_CLIENT_ID = /^[A-Za-z0-9-]{8,100}$/;
/** Batas pilihan stiker per baris (menjaga muatan terburuk 200 baris di bawah batas badan JSON). */
export const SERIAL_PICKS_MAX = SERIAL_LIMITS.picksMax;

/** Bentuk permintaan saja: setiap baris dinilai sendiri oleh `parseSerialRow` (baris rusak = hasil `invalid`). */
export function validateSaveSerialBatch(raw: unknown): SaveSerialBatchInput {
  const reader = readObject(raw);
  const rows = reader.raw('rows');
  if (!Array.isArray(rows) || rows.length === 0) {
    reader.fail('rows', 'Minimal satu baris');
  } else if (rows.length > SERIAL_LIMITS.batchRows) {
    reader.fail('rows', `Maksimal ${SERIAL_LIMITS.batchRows} baris per permintaan`);
  }
  const mode = reader.raw('mode');
  if (mode !== undefined && mode !== 'new' && mode !== 'recheck' && mode !== 'import') {
    reader.fail('mode', 'Mode tidak dikenal');
  }
  reader.done();
  if (!Array.isArray(rows)) throw appError('VALIDATION', 'Input tidak valid');
  return {
    rows: rows as SerialRowInput[],
    ...(mode === 'new' || mode === 'recheck' || mode === 'import' ? { mode } : {}),
  };
}

/** Daftar id foto bukti: maks. `perEntryMax`, tiap id teks pendek, tanpa ganda; `null` bila bentuknya tidak sah. */
function readProofPhotoIds(value: unknown): string[] | null {
  return readUnitPhotoIds(value, SERIAL_PROOF_LIMITS.perEntryMax);
}

/** Daftar id foto lampiran: maks. `max`, tiap id teks pendek, tanpa ganda; `null` bila bentuknya tidak sah. */
export function readUnitPhotoIds(value: unknown, max: number): string[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  const ids: string[] = [];
  for (const entry of value) {
    if (!isText(entry, 100) || ids.includes(entry)) return null;
    ids.push(entry);
  }
  return ids;
}

/** Pesan tetap: bukti pencatat tidak pernah ikut pesan galat. */
export const RECORDER_MESSAGE = 'Bukti pencatat tidak valid';

/** Bukti pencatat opsional: kosong = tidak ada (`undefined`); bentuk tak sah = `null`. */
export function readRecorder(value: unknown): string | undefined | null {
  if (value === undefined || value === null || value === '') return undefined;
  return typeof value === 'string' && value.length <= SERIAL_RECORDER_TOKEN_MAX ? value : null;
}

export type ParsedSerialRow =
  | { ok: true; row: SerialRowInput }
  | { ok: false; clientId: string; message: string };

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max;

const NOTE_IMAGE_MESSAGE = 'Catatan tidak boleh memuat gambar.';
/** Dua nomor satu unit tidak boleh sama (setelah normalisasi, jadi format MAC yang berbeda juga dianggap sama). */
export const SAME_SERIAL_MESSAGE = 'Serial ke-2 tidak boleh sama dengan serial pertama';

/** Catatan serial memakai editor tanpa gambar: rujukan berkas `qcfile:<id>` ditolak (pesan/laporan boleh bergambar). */
const noteHasImages = (note: string): boolean => extractFileRefs(note).length > 0;

/** Validasi bentuk satu baris (aturan 1): serial dinormalisasi; tanggal uji tidak boleh di masa depan menurut `today` WIB. */
export function parseSerialRow(
  raw: unknown,
  today: string,
  mode?: SaveSerialBatchInput['mode'],
): ParsedSerialRow {
  const source =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const clientId = typeof source.clientId === 'string' ? source.clientId : '';
  const fail = (message: string): ParsedSerialRow => ({ ok: false, clientId, message });
  if (!ROW_CLIENT_ID.test(clientId)) return fail('clientId tidak valid');
  if (typeof source.serial !== 'string') return fail('Serial tidak valid');
  const serial = normalizeSerial(source.serial);
  if (serialProblem(serial) !== null) return fail('Serial tidak valid');
  // Nomor ke-2 (unit berpasangan): opsional; kosong = tidak ada. Wajib/ditolaknya menurut item dinilai service.
  let serial2: string | undefined;
  if (source.serial2 !== undefined && source.serial2 !== null && source.serial2 !== '') {
    if (typeof source.serial2 !== 'string') return fail('Serial ke-2 tidak valid');
    serial2 = normalizeSerial(source.serial2);
    if (serialProblem(serial2) !== null) return fail('Serial ke-2 tidak valid');
    if (serial2 === serial) return fail(SAME_SERIAL_MESSAGE);
  }
  if (!isText(source.itemId, 100) || !isText(source.buId, 100) || !isText(source.locationId, 100)) {
    return fail('Tipe, BU, atau lokasi tidak valid');
  }
  if (typeof source.testDate !== 'string' || !isIsoDate(source.testDate)) {
    return fail('Tanggal uji tidak valid');
  }
  if (source.testDate > today) return fail('Tanggal uji tidak boleh di masa depan');
  if (typeof source.sample !== 'boolean') return fail('Sample harus true atau false');
  const note = source.note === undefined || source.note === null ? '' : source.note;
  if (
    typeof note !== 'string' ||
    [...note].length > SERIAL_LIMITS.noteMax ||
    hasControlChars(note)
  ) {
    return fail('Catatan tidak valid');
  }
  if (noteHasImages(note)) return fail(NOTE_IMAGE_MESSAGE);
  // Hanya `good` (laporan rusak 2026-11-14): yang bermasalah dicatat lewat Lapor Rusak. Baris berstatus lain
  // = `invalid` (tanpa `status` boleh); kunci `damage` lama diabaikan.
  if (source.status !== undefined && source.status !== 'good') {
    return fail('Status tidak valid: Serial Number bermasalah dicatat lewat Lapor Rusak');
  }
  if (
    source.source !== undefined &&
    source.source !== 'manual' &&
    source.source !== 'countrylock'
  ) {
    return fail('Asal catatan tidak valid');
  }
  let inject: SerialRowInput['inject'];
  if (source.inject !== undefined && source.inject !== null) {
    inject = readSerialInject(source.inject) ?? undefined;
    if (inject === undefined) return fail('Hasil inject tidak valid');
  }
  // `stickers` tidak dikirim = semua stiker yang berlaku (diselesaikan service); `[]` = sengaja tanpa stiker.
  const stickersRaw = source.stickers === undefined ? [] : source.stickers;
  if (!Array.isArray(stickersRaw) || stickersRaw.length > SERIAL_PICKS_MAX) {
    return fail('Daftar stiker tidak valid');
  }
  const stickers: SerialRowInput['stickers'] = [];
  const seen = new Set<string>();
  for (const entry of stickersRaw) {
    const pick =
      typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {};
    const qty = pick.qty;
    if (
      !isText(pick.stickerId, 100) ||
      typeof qty !== 'number' ||
      !Number.isInteger(qty) ||
      qty < 1 ||
      qty > SERIAL_LIMITS.stickerQtyMax
    ) {
      return fail('Daftar stiker tidak valid');
    }
    if (seen.has(pick.stickerId)) return fail('Daftar stiker tidak valid');
    seen.add(pick.stickerId);
    stickers.push({ stickerId: pick.stickerId, qty });
  }
  let proofPhotoIds: string[] | undefined;
  if (source.proofPhotoIds !== undefined && source.proofPhotoIds !== null) {
    const ids = readProofPhotoIds(source.proofPhotoIds);
    if (ids === null) return fail('Daftar foto tidak valid');
    if (ids.length > 0) proofPhotoIds = ids;
  }
  let qcForm: SerialRowInput['qcForm'];
  if (source.qcForm !== undefined && source.qcForm !== null) {
    qcForm = readQcFormShape(source.qcForm) ?? undefined;
    if (qcForm === undefined) return fail('Form QC tidak valid');
  }
  const recorder = readRecorder(source.recorder);
  if (recorder === null) return fail(RECORDER_MESSAGE);
  const sameDate = source.sameDate ?? undefined;
  if (
    sameDate !== undefined &&
    (mode !== 'import' || (sameDate !== 'keep' && sameDate !== 'move'))
  ) {
    return fail('Pilihan BU untuk tanggal sama tidak valid');
  }
  return {
    ok: true,
    row: {
      clientId,
      serial,
      ...(serial2 === undefined ? {} : { serial2 }),
      itemId: source.itemId,
      buId: source.buId,
      testDate: source.testDate,
      locationId: source.locationId,
      sample: source.sample,
      note,
      ...(source.source === undefined ? {} : { source: source.source }),
      ...(inject === undefined ? {} : { inject }),
      ...(source.stickers === undefined ? {} : { stickers }),
      ...(proofPhotoIds === undefined ? {} : { proofPhotoIds }),
      ...(qcForm === undefined ? {} : { qcForm }),
      ...(recorder === undefined ? {} : { recorder }),
      ...(sameDate === undefined ? {} : { sameDate }),
    },
  };
}

/** Daftar pilihan stiker `{ stickerId, qty }` (maks. `SERIAL_PICKS_MAX`, tanpa ganda); `null` bila bentuk tak sah. */
export function readStickerPicks(value: unknown): SerialRowInput['stickers'] | null {
  if (!Array.isArray(value) || value.length > SERIAL_PICKS_MAX) return null;
  const stickers: NonNullable<SerialRowInput['stickers']> = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const pick =
      typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {};
    const qty = pick.qty;
    if (
      !isText(pick.stickerId, 100) ||
      typeof qty !== 'number' ||
      !Number.isInteger(qty) ||
      qty < 1 ||
      qty > SERIAL_LIMITS.stickerQtyMax
    ) {
      return null;
    }
    if (seen.has(pick.stickerId)) return null;
    seen.add(pick.stickerId);
    stickers.push({ stickerId: pick.stickerId, qty });
  }
  return stickers;
}

/** Bentuk `qcForm` saja (batas ukuran); isi dinilai terhadap versi form di `resolveQcResult`. */
export function readQcFormShape(value: unknown): SerialRowInput['qcForm'] | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  if (!isText(source.versionId, 100)) return null;
  if (source.verdict !== 'pass' && source.verdict !== 'fail') return null;
  const failNote = source.failNote === undefined || source.failNote === null ? '' : source.failNote;
  if (typeof failNote !== 'string' || failNote.length > QC_FORM_LIMITS.failNoteMax * 4) return null;
  const rawAnswers = source.answers;
  if (typeof rawAnswers !== 'object' || rawAnswers === null || Array.isArray(rawAnswers)) {
    return null;
  }
  const entries = Object.entries(rawAnswers as Record<string, unknown>);
  // Isian Yes/No dapat membawa satu catatan (`<key>__note`): kunci jawaban maksimal dua kali jumlah isian.
  if (entries.length > QC_FORM_LIMITS.fieldsMax * 2) return null;
  const textMax = QC_FORM_LIMITS.textareaMax * 4;
  const answers: QcAnswers = Object.create(null) as QcAnswers;
  for (const [key, answer] of entries) {
    if (key === '' || key.length > 100 || FORBIDDEN_QC_FIELD_KEYS.has(key)) return null;
    if (typeof answer === 'string') {
      if (answer.length > textMax) return null;
      answers[key] = answer;
    } else if (Array.isArray(answer)) {
      if (answer.length > QC_FORM_LIMITS.optionsMax) return null;
      if (answer.some((item) => typeof item !== 'string' || item.length > 400)) return null;
      if (new Set(answer).size !== answer.length) return null;
      answers[key] = answer as string[];
    } else {
      return null;
    }
  }
  return { versionId: source.versionId, answers, verdict: source.verdict, failNote };
}

/** Riwayat per serial: `limit` 1-100 (bawaan 50); kursor = `seq` terakhir (bilangan bulat tak negatif). */
export function validateSerialHistory(raw: unknown): SerialHistoryInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const group = reader.str('group', { max: 16 });
  if (group !== '' && group !== 'all' && group !== 'checks' && group !== 'changes') {
    reader.fail('group', 'Kelompok tidak valid');
  }
  const caseId = reader.str('caseId', { max: 100 });
  const cursor = reader.str('cursor', { max: 12 });
  if (cursor !== '' && !/^\d{1,12}$/.test(cursor)) reader.fail('cursor', 'Kursor tidak valid');
  const limit = reader.raw('limit');
  if (
    limit !== undefined &&
    limit !== null &&
    (typeof limit !== 'number' ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > SERIAL_LIMITS.historyMaxLimit)
  ) {
    reader.fail('limit', `Batas halaman harus 1-${SERIAL_LIMITS.historyMaxLimit}`);
  }
  reader.done();
  return {
    id,
    ...(group !== '' ? { group: group as SerialHistoryInput['group'] } : {}),
    ...(caseId !== '' ? { caseId } : {}),
    ...(cursor !== '' ? { cursor } : {}),
    ...(typeof limit === 'number' ? { limit } : {}),
  };
}

export function validateGetSerial(raw: unknown): GetSerialInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  reader.done();
  return { id };
}

/** Detail laporan: `id` laporan wajib. */
export function validateGetSerialCase(raw: unknown): GetSerialCaseInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  reader.done();
  return { id };
}

const LIST_STATUS: readonly string[] = SERIAL_STATUSES;
const LIST_CUSTODY: readonly string[] = SERIAL_CUSTODIES;

/** Daftar serial: semua filter opsional; `limit` 1-100; `serials` maks. `SERIAL_LIMITS.listSerialsMax` serial dan `listSerialsEncodedMax` karakter ter-encode (GET: URL harus muat). */
export function validateSerialList(raw: unknown): SerialListInput {
  const reader = readObject(raw ?? {});
  const query = reader.str('query', { max: 100 });
  const buId = reader.str('buId', { max: 100 });
  const itemId = reader.str('itemId', { max: 100 });
  const locationId = reader.str('locationId', { max: 100 });
  const createdBy = reader.str('createdBy', { max: 255 });
  const status = reader.str('status', { max: 32 });
  if (status !== '' && !LIST_STATUS.includes(status)) reader.fail('status', 'Status tidak valid');
  const custody = reader.str('custody', { max: 16 });
  if (custody !== '' && !LIST_CUSTODY.includes(custody))
    reader.fail('custody', 'Posisi tidak valid');
  const buIds = readFilterList(reader, 'buIds');
  const itemIds = readFilterList(reader, 'itemIds');
  const locationIds = readFilterList(reader, 'locationIds');
  const statuses = readFilterList(reader, 'statuses', { allowed: LIST_STATUS });
  const custodies = readFilterList(reader, 'custodies', { allowed: LIST_CUSTODY });
  const createdBys = readFilterList(reader, 'createdBys', { maxLength: 255 });
  const from = reader.str('from', { max: 10 });
  if (from !== '' && !isIsoDate(from)) reader.fail('from', 'Tanggal tidak valid');
  const to = reader.str('to', { max: 10 });
  if (to !== '' && !isIsoDate(to)) reader.fail('to', 'Tanggal tidak valid');
  const cursor = reader.str('cursor', { max: 200 });
  const deleted = reader.raw('deleted');
  if (deleted !== undefined && deleted !== null && typeof deleted !== 'boolean') {
    reader.fail('deleted', 'Harus berupa true atau false');
  }
  const whRecorded = reader.str('whRecorded', { max: 3 });
  if (whRecorded !== '' && whRecorded !== 'yes' && whRecorded !== 'no') {
    reader.fail('whRecorded', 'Nilai tidak valid');
  }
  const needsProof = reader.raw('needsProof');
  if (needsProof !== undefined && needsProof !== null && typeof needsProof !== 'boolean') {
    reader.fail('needsProof', 'Harus berupa true atau false');
  }
  const needsQcForm = reader.raw('needsQcForm');
  if (needsQcForm !== undefined && needsQcForm !== null && typeof needsQcForm !== 'boolean') {
    reader.fail('needsQcForm', 'Harus berupa true atau false');
  }
  const serialsRaw = reader.raw('serials');
  let serials = '';
  if (serialsRaw !== undefined && serialsRaw !== null) {
    if (typeof serialsRaw !== 'string') reader.fail('serials', 'Harus berupa teks');
    else if (
      serialsRaw.split(/\r\n|\r|\n/).filter((line) => line.trim() !== '').length >
      SERIAL_LIMITS.listSerialsMax
    ) {
      reader.fail('serials', `Maksimal ${SERIAL_LIMITS.listSerialsMax} serial per pencarian`);
    } else if (listSerialsTooLong(serialsRaw)) {
      reader.fail(
        'serials',
        'Daftar serial terlalu panjang (karakter khusus memakan lebih banyak ruang URL)',
      );
    } else serials = serialsRaw;
  }
  const limit = reader.raw('limit');
  if (
    limit !== undefined &&
    limit !== null &&
    (typeof limit !== 'number' ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > SERIAL_LIST_MAX_LIMIT)
  ) {
    reader.fail('limit', `Batas halaman harus 1-${SERIAL_LIST_MAX_LIMIT}`);
  }
  reader.done();
  return {
    ...(query !== '' ? { query } : {}),
    ...(serials.trim() !== '' ? { serials } : {}),
    ...(buId !== '' ? { buId } : {}),
    ...(itemId !== '' ? { itemId } : {}),
    ...(locationId !== '' ? { locationId } : {}),
    ...(status !== '' ? { status: status as SerialStatus } : {}),
    ...(custody !== '' ? { custody: custody as SerialCustody } : {}),
    ...(buIds ? { buIds } : {}),
    ...(itemIds ? { itemIds } : {}),
    ...(locationIds ? { locationIds } : {}),
    ...(statuses ? { statuses: statuses as SerialStatus[] } : {}),
    ...(custodies ? { custodies: custodies as SerialCustody[] } : {}),
    ...(from !== '' ? { from } : {}),
    ...(to !== '' ? { to } : {}),
    ...(createdBy !== '' ? { createdBy } : {}),
    ...(createdBys ? { createdBys } : {}),
    ...(deleted === true ? { deleted: true } : {}),
    ...(whRecorded === 'yes' || whRecorded === 'no' ? { whRecorded } : {}),
    ...(needsProof === true ? { needsProof: true } : {}),
    ...(needsQcForm === true ? { needsQcForm: true } : {}),
    ...(cursor !== '' ? { cursor } : {}),
    ...(typeof limit === 'number' ? { limit } : {}),
  };
}

export type ParsedEditable =
  | { ok: true; fields: Partial<SerialEditable> }
  | { ok: false; field: string; message: string };

const EDITABLE_KEYS = ['serial', 'itemId', 'testDate', 'sample', 'note', 'locationId'] as const;

/** Nomor ke-2 pada edit: `''` = permintaan menghapus (ditolak service bila unit sudah berpasangan). */
function parseSerial2(value: unknown): { ok: true; value: string } | { ok: false } {
  if (typeof value !== 'string') return { ok: false };
  if (value.trim() === '') return { ok: true, value: '' };
  const serial = normalizeSerial(value);
  return serialProblem(serial) === null ? { ok: true, value: serial } : { ok: false };
}

/**
 * Bidang yang boleh diubah. `requireAll` (PUT utuh) mewajibkan keenam bidang; selain itu hanya yang ada yang
 * diperiksa (massal). Serial dinormalisasi; tanggal uji tidak boleh di masa depan menurut `today` WIB.
 */
export function parseEditable(
  raw: unknown,
  today: string | undefined,
  requireAll: boolean,
): ParsedEditable {
  const source =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const fields: Partial<SerialEditable> = {};
  for (const key of EDITABLE_KEYS) {
    if (source[key] === undefined) {
      if (requireAll) return { ok: false, field: key, message: 'Wajib diisi' };
      continue;
    }
    const value = source[key];
    if (key === 'serial') {
      if (typeof value !== 'string')
        return { ok: false, field: key, message: 'Serial tidak valid' };
      const serial = normalizeSerial(value);
      if (serialProblem(serial) !== null) {
        return { ok: false, field: key, message: 'Serial tidak valid' };
      }
      fields.serial = serial;
    } else if (key === 'itemId' || key === 'locationId') {
      if (!isText(value, 100)) return { ok: false, field: key, message: 'Tidak valid' };
      fields[key] = value;
    } else if (key === 'testDate') {
      if (typeof value !== 'string' || !isIsoDate(value)) {
        return { ok: false, field: key, message: 'Tanggal uji tidak valid' };
      }
      if (today !== undefined && value > today) {
        return { ok: false, field: key, message: 'Tanggal uji tidak boleh di masa depan' };
      }
      fields.testDate = value;
    } else if (key === 'sample') {
      if (typeof value !== 'boolean') {
        return { ok: false, field: key, message: 'Harus true atau false' };
      }
      fields.sample = value;
    } else {
      if (
        typeof value !== 'string' ||
        [...value].length > SERIAL_LIMITS.noteMax ||
        hasControlChars(value)
      ) {
        return { ok: false, field: key, message: 'Catatan tidak valid' };
      }
      if (noteHasImages(value)) return { ok: false, field: key, message: NOTE_IMAGE_MESSAGE };
      fields.note = value;
    }
  }
  if (source.serial2 !== undefined) {
    const parsed = parseSerial2(source.serial2);
    if (!parsed.ok) return { ok: false, field: 'serial2', message: 'Serial ke-2 tidak valid' };
    fields.serial2 = parsed.value;
  }
  return { ok: true, fields };
}

/** `PUT /serials/{id}`: id, `expectedUpdatedAt`, dan keenam bidang wajib (bentuk saja; tanggal masa depan dinilai service dengan jam server). */
export function validateUpdateSerial(raw: unknown): UpdateSerialInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const expectedUpdatedAt = reader.str('expectedUpdatedAt', { required: true, max: 30 });
  const parsed = parseEditable(raw, undefined, true);
  if (!parsed.ok) reader.fail(parsed.field, parsed.message);
  reader.done();
  if (!parsed.ok) throw appError('VALIDATION', 'Input tidak valid');
  return { id, expectedUpdatedAt, ...(parsed.fields as SerialEditable) };
}

/** Bentuk permintaan massal saja: tiap baris dinilai sendiri oleh service (baris rusak = hasil `invalid`). */
export function validateUpdateSerialBatch(raw: unknown): UpdateSerialBatchInput {
  const reader = readObject(raw);
  const rows = reader.raw('rows');
  if (!Array.isArray(rows) || rows.length === 0) {
    reader.fail('rows', 'Minimal satu baris');
  } else if (rows.length > SERIAL_LIMITS.batchRows) {
    reader.fail('rows', `Maksimal ${SERIAL_LIMITS.batchRows} baris per permintaan`);
  }
  reader.done();
  if (!Array.isArray(rows)) throw appError('VALIDATION', 'Input tidak valid');
  return { rows: rows as UpdateSerialBatchRowInput[] };
}

/** Field tambahan yang boleh ada per aksi (selain id, expectedUpdatedAt, action, occurredOn, message). */
const ACT_EXTRA_KEYS: Record<SerialAction, readonly string[]> = {
  note: [],
  report_failure: ['photoIds'],
  declare_broken: ['photoIds'],
  send: ['toLocationId', 'shipmentNote'],
  receive: ['toLocationId'],
  service_diagnosis: ['stage', 'photoIds'],
  recheck: ['result', 'buId', 'stickerIds', 'proofPhotoIds', 'qcForm'],
  recheck_pass: ['buId', 'stickerIds', 'proofPhotoIds', 'qcForm'],
  recheck_fail: ['stickerIds', 'proofPhotoIds', 'qcForm'],
  apply_stickers: ['stickerIds'],
};
const ACT_ALL_EXTRA_KEYS = [
  'toLocationId',
  'shipmentNote',
  'stage',
  'result',
  'buId',
  'stickerIds',
  'proofPhotoIds',
  'photoIds',
  'qcForm',
] as const;

const ACT_EXTRA_MESSAGES: Record<string, string> = {
  stickerIds: 'Stiker hanya untuk cek ulang atau tempel stiker',
  proofPhotoIds: 'Foto bukti hanya untuk cek ulang',
  photoIds: 'Foto lampiran hanya untuk lapor rusak, diagnosis servis, atau nyatakan rusak',
  stage: 'Tahap hanya untuk diagnosis',
  toLocationId: 'Lokasi hanya untuk kirim atau terima',
  shipmentNote: 'Catatan pengiriman hanya untuk kirim',
  result: 'Hasil hanya untuk cek ulang',
  buId: 'BU hanya untuk cek ulang yang lolos',
  qcForm: 'Form QC hanya untuk cek ulang',
};

/** Catatan wajib per aksi (rancangan §3 butir b): lapor rusak, cek ulang gagal, dan Rusak; juga catatan biasa. */
const MESSAGE_REQUIRED_TEXT: Partial<Record<SerialAction, string>> = {
  note: 'Catatan wajib diisi',
  report_failure: 'Isi dulu catatan laporannya',
  declare_broken: 'Isi dulu catatan untuk menyatakan Rusak',
  recheck_fail: 'Isi dulu catatan hasil gagalnya',
};

/**
 * Catatan pengiriman: teks satu baris tanpa karakter kontrol/pengatur arah, dipangkas; kosong dikembalikan kosong
 * (opsional).
 */
function readShipmentNote(reader: ReturnType<typeof readObject>): string {
  const raw = reader.raw('shipmentNote');
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') {
    reader.fail('shipmentNote', 'Harus berupa teks');
    return '';
  }
  const text = raw.trim();
  if (text === '') return '';
  const max = SERIAL_LIMITS.shipmentNoteMax;
  if ([...text].length > max) reader.fail('shipmentNote', `Maksimal ${max} karakter`);
  else if (hasControlChars(text) || hasBidiControls(text))
    reader.fail('shipmentNote', 'Tulis dalam satu baris, tanpa karakter kontrol');
  return text;
}

/** Pesan kejadian (Markdown): panjang, pengatur arah teks, dan jumlah gambar dibatasi; kosong dikembalikan kosong. */
function readMessage(reader: ReturnType<typeof readObject>): string {
  const messageRaw = reader.raw('message');
  if (messageRaw === undefined || messageRaw === null) return '';
  if (typeof messageRaw !== 'string') {
    reader.fail('message', 'Harus berupa teks');
    return '';
  }
  if ([...messageRaw].length > SERIAL_LIMITS.messageMax) {
    reader.fail('message', `Maksimal ${SERIAL_LIMITS.messageMax} karakter`);
    return '';
  }
  if (hasBidiControls(messageRaw)) {
    reader.fail('message', 'Catatan memuat karakter pengatur arah teks yang tidak diizinkan');
    return '';
  }
  if (extractFileRefs(messageRaw).length > SERIAL_LIMITS.messageImagesMax) {
    reader.fail('message', `Maksimal ${SERIAL_LIMITS.messageImagesMax} gambar per pesan`);
    return '';
  }
  return messageRaw;
}

/**
 * `POST /serials/{id}/act`: semua aksi (rancangan laporan rusak §4.1). Bentuk salah, field wajib kosong, atau field yang
 * tak berlaku untuk aksi itu (mis. `stickerIds` pada `send`) = `VALIDATION`. Aturan keadaan dan izin dinilai server sesudahnya
 * (`CONFLICT`/`FORBIDDEN`).
 */
export function validateSerialAct(raw: unknown): SerialActInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const expectedUpdatedAt = reader.str('expectedUpdatedAt', { required: true, max: 30 });
  const action = reader.oneOf('action', SERIAL_ACTIONS);
  const occurredOn = reader.str('occurredOn', { required: true, max: 10 });
  if (occurredOn !== '' && !isIsoDate(occurredOn)) reader.fail('occurredOn', 'Tanggal tidak valid');
  const source = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const allowed = ACT_EXTRA_KEYS[action];
  for (const key of ACT_ALL_EXTRA_KEYS) {
    const value = source[key];
    if (value === undefined || value === null || allowed.includes(key)) continue;
    reader.fail(key, ACT_EXTRA_MESSAGES[key] ?? 'Field ini tidak berlaku untuk aksi ini');
  }
  const message = readMessage(reader);
  // Wajib bila aksinya mewajibkan, atau cek ulang `fail` (hasil gagal membuka laporan).
  const requiredText =
    action === 'recheck' && source.result === 'fail'
      ? 'Isi dulu catatan hasil gagalnya'
      : MESSAGE_REQUIRED_TEXT[action];
  if (requiredText !== undefined && message.trim() === '') reader.fail('message', requiredText);

  const out: Record<string, unknown> = { id, expectedUpdatedAt, action, occurredOn, message };

  if (action === 'recheck') {
    const resultRaw = source.result;
    if (resultRaw !== undefined && resultRaw !== null) {
      if (resultRaw !== 'pass' && resultRaw !== 'fail') {
        reader.fail('result', 'Hasil harus lolos atau gagal');
      } else out.result = resultRaw;
    }
  }
  if (allowed.includes('buId')) {
    // Memindahkan BU hanya pada cek ulang yang lolos; hasil gagal menolaknya.
    const rawBu = source.buId;
    if (action === 'recheck' && source.result === 'fail' && rawBu != null && rawBu !== '') {
      reader.fail('buId', ACT_EXTRA_MESSAGES.buId ?? '');
    } else {
      const buId = reader.str('buId', { max: 100 });
      if (buId !== '') out.buId = buId;
    }
  }
  if (action === 'service_diagnosis') {
    out.stage = reader.oneOf('stage', SERVICE_DIAGNOSIS_STAGES);
  }
  if (allowed.includes('toLocationId')) {
    const toLocationId = reader.str('toLocationId', { max: 100 });
    if (toLocationId !== '') out.toLocationId = toLocationId;
  }
  if (allowed.includes('shipmentNote')) {
    const shipmentNote = readShipmentNote(reader);
    if (shipmentNote !== '') out.shipmentNote = shipmentNote;
  }
  const stickerIdsRaw = source.stickerIds;
  if (allowed.includes('stickerIds') && stickerIdsRaw !== undefined && stickerIdsRaw !== null) {
    if (!Array.isArray(stickerIdsRaw) || stickerIdsRaw.length > SERIAL_PICKS_MAX) {
      reader.fail('stickerIds', 'Daftar stiker tidak valid');
    } else {
      const stickerIds: string[] = [];
      const seen = new Set<string>();
      for (const entry of stickerIdsRaw) {
        if (!isText(entry, 100) || seen.has(entry)) {
          reader.fail('stickerIds', 'Daftar stiker tidak valid');
          break;
        }
        seen.add(entry);
        stickerIds.push(entry);
      }
      if (stickerIds.length > 0) out.stickerIds = stickerIds;
    }
  }
  // Tempel stiker: minimal satu stiker (tanpa stiker = tidak ada yang ditempel).
  if (action === 'apply_stickers' && out.stickerIds === undefined) {
    reader.fail('stickerIds', 'Pilih minimal satu stiker');
  }
  const proofRaw = source.proofPhotoIds;
  if (allowed.includes('proofPhotoIds') && proofRaw !== undefined && proofRaw !== null) {
    const proofPhotoIds = readProofPhotoIds(proofRaw);
    if (proofPhotoIds === null) reader.fail('proofPhotoIds', 'Daftar foto tidak valid');
    else if (proofPhotoIds.length > 0) out.proofPhotoIds = proofPhotoIds;
  }
  const photoRaw = source.photoIds;
  if (allowed.includes('photoIds') && photoRaw !== undefined && photoRaw !== null) {
    const photoIds = readUnitPhotoIds(photoRaw, SERIAL_REPORT_LIMITS.unitPhotosMax);
    if (photoIds === null) reader.fail('photoIds', 'Daftar foto tidak valid');
    else if (photoIds.length > 0) out.photoIds = photoIds;
  }
  const qcFormRaw = source.qcForm;
  if (allowed.includes('qcForm') && qcFormRaw !== undefined && qcFormRaw !== null) {
    const qcForm = readQcFormShape(qcFormRaw);
    if (!qcForm) {
      reader.fail('qcForm', 'Form QC tidak valid');
    } else {
      const resultValid =
        action !== 'recheck' ||
        source.result === undefined ||
        source.result === null ||
        source.result === 'pass' ||
        source.result === 'fail';
      const expectedVerdict =
        action === 'recheck_pass'
          ? 'pass'
          : action === 'recheck_fail'
            ? 'fail'
            : source.result === 'fail'
              ? 'fail'
              : 'pass';
      if (resultValid && qcForm.verdict !== expectedVerdict) {
        reader.fail('qcForm', 'Hasil Form QC tidak cocok dengan hasil cek ulang');
      } else {
        out.qcForm = qcForm;
      }
    }
  }
  reader.done();
  return out as unknown as SerialActInput;
}

/** Panjang id serial maks. pada Tempel stiker massal: `client_id` kejadian = `<clientId 36>:<id>` harus muat di VARCHAR(100). */
const APPLY_STICKERS_ID_MAX = 60;

/**
 * `POST /serials/batch/stickers` (keputusan pemilik 2026-11-22, K2): `clientId` UUID huruf kecil, tanggal kejadian,
 * catatan opsional TANPA gambar (satu catatan dipakai semua baris; klaim berkas per serial tak berlaku), dan 1..`BATCH_MAX`
 * baris `{ id, stickerIds }` dengan id unik dan tiap baris minimal satu stiker unik (maks. `SERIAL_PICKS_MAX`).
 */
export function validateApplyStickersBatch(raw: unknown): ApplyStickersBatchInput {
  const reader = readObject(raw);
  const clientId = reader.str('clientId', { required: true, max: 36 });
  if (clientId !== '' && !isApplyStickersClientId(clientId)) {
    reader.fail('clientId', 'Pengenal permintaan tidak valid');
  }
  const occurredOn = reader.str('occurredOn', { required: true, max: 10 });
  if (occurredOn !== '' && !isIsoDate(occurredOn)) reader.fail('occurredOn', 'Tanggal tidak valid');
  const message = readMessage(reader);
  if (message !== '' && extractFileRefs(message).length > 0) {
    reader.fail('message', 'Catatan massal tidak boleh memuat gambar');
  }
  const rowsRaw = reader.raw('rows');
  const rows: ApplyStickersBatchInput['rows'] = [];
  if (!Array.isArray(rowsRaw) || rowsRaw.length === 0) {
    reader.fail('rows', 'Minimal satu baris');
  } else if (rowsRaw.length > BATCH_MAX) {
    reader.fail('rows', `Maksimal ${BATCH_MAX} baris per permintaan`);
  } else {
    const seen = new Set<string>();
    for (const entry of rowsRaw) {
      const source =
        typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {};
      const id = source.id;
      const stickers = source.stickerIds;
      if (
        typeof id !== 'string' ||
        id === '' ||
        id.length > APPLY_STICKERS_ID_MAX ||
        seen.has(id) ||
        !Array.isArray(stickers) ||
        stickers.length === 0 ||
        stickers.length > SERIAL_PICKS_MAX ||
        !stickers.every((stickerId) => isText(stickerId, 100)) ||
        new Set(stickers).size !== stickers.length
      ) {
        reader.fail('rows', 'Baris tidak valid');
        break;
      }
      seen.add(id);
      rows.push({ id, stickerIds: stickers as string[] });
    }
  }
  reader.done();
  return { clientId, occurredOn, message, rows };
}

/**
 * Pengaturan surel Serial Number rusak: `expectedUpdatedAt` boleh kosong (penyimpanan pertama); penerima maks.
 * `alertRecipientsMax`, tiap entri SATU alamat polos (`isPostelRecipient`, tanpa beda huruf besar/kecil), tanpa ganda.
 */
export function validateSaveSerialSettings(raw: unknown): SaveSerialSettingsInput {
  const reader = readObject(raw);
  const expectedUpdatedAt = reader.optionalId('expectedUpdatedAt') ?? '';
  const value = reader.raw('alert');
  let lists: MailLists = { recipients: [], cc: [], bcc: [] };
  let enabled = false;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    reader.fail('alert', 'Pengaturan peringatan harus berupa objek');
  } else {
    const source = value as Record<string, unknown>;
    if (typeof source.enabled !== 'boolean')
      reader.fail('enabled', 'Sakelar harus true atau false');
    enabled = source.enabled === true;
    lists = readMailLists(source, {
      max: SERIAL_LIMITS.alertRecipientsMax,
      isValid: isPostelRecipient,
      fail: (field, message) => reader.fail(field, message),
    });
  }
  reader.done();
  return { expectedUpdatedAt, alert: { enabled, ...lists } };
}

/** Maks. lokasi pada konfigurasi lokasi tim servis (jauh di atas jumlah lokasi nyata). */
export const SERVICE_LOCATIONS_MAX = 500;

/** Konfigurasi lokasi servis: `expectedUpdatedAt` boleh kosong (simpan pertama); id lokasi unik; kosong = semua lokasi aktif. */
export function validateSaveSerialServiceSettings(raw: unknown): SaveSerialServiceSettingsInput {
  const reader = readObject(raw);
  const expectedUpdatedAt = reader.optionalId('expectedUpdatedAt') ?? '';
  const value = reader.raw('locationIds');
  const locationIds: string[] = [];
  if (!Array.isArray(value)) {
    reader.fail('locationIds', 'Lokasi harus berupa daftar');
  } else if (value.length > SERVICE_LOCATIONS_MAX) {
    reader.fail('locationIds', `Maksimal ${SERVICE_LOCATIONS_MAX} lokasi`);
  } else {
    const seen = new Set<string>();
    for (const entry of value) {
      if (!isText(entry, 100)) {
        reader.fail('locationIds', 'Ada lokasi yang tidak valid');
        break;
      }
      const id = entry.trim();
      if (seen.has(id)) {
        reader.fail('locationIds', 'Ada lokasi yang ganda');
        break;
      }
      seen.add(id);
      locationIds.push(id);
    }
  }
  reader.done();
  return { expectedUpdatedAt, locationIds };
}

/** Pencarian Serial Number untuk Lapor Rusak: serial dinormalisasi (MAC menjadi satu bentuk); bentuk tak sah = VALIDATION. */
export function validateSerialLookup(raw: unknown): SerialLookupInput {
  const reader = readObject(raw);
  const text = reader.str('serial', { required: true, max: 100 });
  const serial = normalizeSerial(text);
  if (text !== '' && serialProblem(serial) !== null) reader.fail('serial', 'Serial tidak valid');
  reader.done();
  return { serial };
}

/** Hasil inject susulan: hanya yang sukses; bentuknya sama dengan `data.inject` kejadian lain. */
export function validateUpdateSerialInject(raw: unknown): UpdateSerialInjectInput {
  const reader = readObject(raw);
  const text = reader.str('serial', { required: true, max: 100 });
  const serial = normalizeSerial(text);
  if (text !== '' && serialProblem(serial) !== null) reader.fail('serial', 'Serial tidak valid');
  const inject = readSerialInject(reader.raw('inject'));
  if (inject === null) reader.fail('inject', 'Hasil inject tidak valid');
  else if (inject.outcome !== 'success') {
    reader.fail('inject', 'Hanya hasil inject yang berhasil');
  }
  const recorder = readRecorder(reader.raw('recorder'));
  if (recorder === null) reader.fail('recorder', RECORDER_MESSAGE);
  reader.done();
  return { serial, inject: inject as SerialInject, ...(recorder ? { recorder } : {}) };
}

/**
 * Pencarian banyak serial untuk draft Catat: tiap entri dinormalisasi, yang tak sah dan yang ganda dibuang diam-diam
 * (draft sudah menyaringnya); maks. `SERIAL_LIMITS.batchRows` serial.
 */
export function validateSerialLookupMany(raw: unknown): SerialLookupManyInput {
  const reader = readObject(raw);
  const list = reader.raw('serials');
  if (!Array.isArray(list)) {
    reader.fail('serials', 'Daftar serial wajib');
  } else if (list.length > SERIAL_LIMITS.batchRows) {
    reader.fail('serials', `Maksimal ${SERIAL_LIMITS.batchRows} serial per permintaan`);
  }
  reader.done();
  const serials: string[] = [];
  if (Array.isArray(list)) {
    for (const entry of list) {
      if (typeof entry !== 'string' || entry.length > 100) continue;
      const serial = normalizeSerial(entry);
      if (serialProblem(serial) === null && !serials.includes(serial)) serials.push(serial);
    }
  }
  return { serials };
}

/** Lapor Rusak untuk Serial Number yang belum tercatat: semua field wajib; catatan wajib (Markdown, gambar maks. 10). */
export function validateSerialReportNew(raw: unknown): SerialReportNewInput {
  const reader = readObject(raw);
  const text = reader.str('serial', { required: true, max: 100 });
  const serial = normalizeSerial(text);
  if (text !== '' && serialProblem(serial) !== null) reader.fail('serial', 'Serial tidak valid');
  const text2 = reader.str('serial2', { max: 100 });
  const serial2 = text2 === '' ? '' : normalizeSerial(text2);
  if (serial2 !== '' && serialProblem(serial2) !== null) {
    reader.fail('serial2', 'Serial ke-2 tidak valid');
  } else if (serial2 !== '' && serial2 === serial) {
    reader.fail('serial2', SAME_SERIAL_MESSAGE);
  }
  const itemId = reader.str('itemId', { required: true, max: 100 });
  const buId = reader.str('buId', { required: true, max: 100 });
  const locationId = reader.str('locationId', { required: true, max: 100 });
  const occurredOn = reader.str('occurredOn', { required: true, max: 10 });
  if (occurredOn !== '' && !isIsoDate(occurredOn)) reader.fail('occurredOn', 'Tanggal tidak valid');
  const message = readMessage(reader);
  if (message.trim() === '') reader.fail('message', 'Isi dulu catatan laporannya');
  const photoRaw = reader.raw('photoIds');
  let photoIds: string[] | undefined;
  if (photoRaw !== undefined && photoRaw !== null) {
    const parsed = readUnitPhotoIds(photoRaw, SERIAL_REPORT_LIMITS.unitPhotosMax);
    if (parsed === null) reader.fail('photoIds', 'Daftar foto tidak valid');
    else if (parsed.length > 0) photoIds = parsed;
  }
  reader.done();
  return {
    serial,
    ...(serial2 === '' ? {} : { serial2 }),
    itemId,
    buId,
    locationId,
    message,
    ...(photoIds === undefined ? {} : { photoIds }),
    occurredOn,
  };
}

/** Daftar Laporan: semua filter opsional; `status` `active`/`closed`; `statuses` filter status unit; `limit` 1-100; kursor = `created_at|number`. */
export function validateSerialCaseList(raw: unknown): SerialCaseListInput {
  const reader = readObject(raw ?? {});
  const status = reader.str('status', { max: 16 });
  if (status !== '' && status !== 'active' && status !== 'closed') {
    reader.fail('status', 'Status laporan tidak valid');
  }
  const buId = reader.str('buId', { max: 100 });
  const buIds = readFilterList(reader, 'buIds');
  const statuses = readFilterList(reader, 'statuses', { allowed: LIST_STATUS });
  const query = reader.str('query', { max: 100 });
  // `<0|1>|<aktivitas terakhir>|<nomor>` (nomor maks. 64 karakter + waktu ISO 24 karakter).
  const cursor = reader.str('cursor', { max: 120 });
  if (cursor !== '' && !/^[01]\|[^|]+\|[^|]+$/.test(cursor))
    reader.fail('cursor', 'Kursor tidak valid');
  const limit = reader.raw('limit');
  if (
    limit !== undefined &&
    limit !== null &&
    (typeof limit !== 'number' ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > SERIAL_LIST_MAX_LIMIT)
  ) {
    reader.fail('limit', `Batas halaman harus 1-${SERIAL_LIST_MAX_LIMIT}`);
  }
  reader.done();
  return {
    ...(status !== '' ? { status: status as SerialCaseListInput['status'] } : {}),
    ...(buId !== '' ? { buId } : {}),
    ...(buIds ? { buIds } : {}),
    ...(statuses ? { statuses: statuses as SerialStatus[] } : {}),
    ...(query !== '' ? { query } : {}),
    ...(cursor !== '' ? { cursor } : {}),
    ...(typeof limit === 'number' ? { limit } : {}),
  };
}
