import { readFilterList, readObject } from '@server/core/validate';
import type {
  AddSerialReportNoteInput,
  AddSerialReportUnitsInput,
  CreateSerialReportInput,
  GetSerialReportInput,
  RemoveSerialReportUnitsInput,
  SerialReportActBatchInput,
  SerialReportListInput,
  SerialReportServiceBatchInput,
  SerialReportServiceBatchRowInput,
  SerialReportUnitInput,
  SerialRowQcForm,
  UpdateSerialReportInput,
  UpdateSerialReportUnitInput,
} from '@shared/contract';
import { extractFileRefs } from '@shared/items';
import { hasBidiControls, hasControlChars } from '@shared/postel';
import {
  isApplyStickersClientId,
  isIsoDate,
  normalizeSerial,
  SERIAL_LIMITS,
  SERIAL_PROOF_LIMITS,
  SERIAL_REPORT_LIMITS,
  SERIAL_STATUSES,
  SERVICE_BATCH_STAGES,
  type SerialStatus,
  type ServiceBatchStage,
  serialProblem,
} from '@shared/serials';
import {
  ROW_CLIENT_ID,
  readQcFormShape,
  readStickerPicks,
  readUnitPhotoIds,
  SAME_SERIAL_MESSAGE,
  SERIAL_LIST_MAX_LIMIT,
  SERIAL_PICKS_MAX,
} from './validate';

const REPORT_BATCH_ACTIONS = ['send', 'receive', 'recheck_pass', 'recheck_fail'] as const;
const LIST_STATUS: readonly string[] = SERIAL_STATUSES;
const STAGE_SET: readonly string[] = SERVICE_BATCH_STAGES;

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max;

function readMarkdownNoImages(
  reader: ReturnType<typeof readObject>,
  field: string,
  rawValue: unknown,
  options: { max: number; requiredMessage?: string },
): string {
  if (rawValue === undefined || rawValue === null) {
    if (options.requiredMessage) reader.fail(field, options.requiredMessage);
    return '';
  }
  if (typeof rawValue !== 'string') {
    reader.fail(field, 'Harus berupa teks');
    return '';
  }
  if ([...rawValue].length > options.max) {
    reader.fail(field, `Maksimal ${options.max} karakter`);
    return '';
  }
  if (hasBidiControls(rawValue)) {
    reader.fail(field, 'Teks memuat karakter pengatur arah yang tidak diizinkan');
    return '';
  }
  if (extractFileRefs(rawValue).length > 0) {
    reader.fail(field, 'Catatan tidak boleh memuat gambar; lampirkan lewat kolom foto.');
    return '';
  }
  if (options.requiredMessage && rawValue.trim() === '') {
    reader.fail(field, options.requiredMessage);
  }
  return rawValue;
}

function readPhotoIdArray(
  reader: ReturnType<typeof readObject>,
  field: string,
  rawValue: unknown,
  max: number,
): string[] {
  if (rawValue === undefined || rawValue === null) return [];
  if (!Array.isArray(rawValue) || rawValue.length > max) {
    reader.fail(field, `Maksimal ${max} foto`);
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of rawValue) {
    if (!isText(entry, 100) || seen.has(entry)) {
      reader.fail(field, 'Daftar foto tidak valid');
      return [];
    }
    seen.add(entry);
    out.push(entry);
  }
  return out;
}

function readClientUuid(reader: ReturnType<typeof readObject>): string {
  const clientId = reader.str('clientId', { required: true, max: 36 });
  if (clientId !== '' && !isApplyStickersClientId(clientId)) {
    reader.fail('clientId', 'Pengenal permintaan tidak valid');
  }
  return clientId;
}

function readOccurredDate(reader: ReturnType<typeof readObject>, field: string): string {
  const date = reader.str(field, { required: true, max: 10 });
  if (date !== '' && !isIsoDate(date)) reader.fail(field, 'Tanggal tidak valid');
  return date;
}

function readReportUnits(
  reader: ReturnType<typeof readObject>,
  rawValue: unknown,
): SerialReportUnitInput[] {
  if (!Array.isArray(rawValue) || rawValue.length === 0) {
    reader.fail('units', 'Minimal satu unit');
    return [];
  }
  if (rawValue.length > SERIAL_REPORT_LIMITS.unitsMax) {
    reader.fail('units', `Maksimal ${SERIAL_REPORT_LIMITS.unitsMax} unit per laporan`);
    return [];
  }
  const seenSerials = new Set<string>();
  const seenSerialIds = new Set<string>();
  const seenClientIds = new Set<string>();
  const seenProofIds = new Set<string>();
  const units: SerialReportUnitInput[] = [];

  for (let i = 0; i < rawValue.length; i++) {
    const entry = rawValue[i];
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      reader.fail('units', `Baris unit #${i + 1} tidak valid`);
      return [];
    }
    const obj = entry as Record<string, unknown>;
    const kind = obj.kind;
    if (kind !== 'existing' && kind !== 'new') {
      reader.fail('units', `Jenis unit baris #${i + 1} tidak valid`);
      return [];
    }
    if (typeof obj.serial !== 'string' || obj.serial.length > 100) {
      reader.fail('units', `Serial baris #${i + 1} tidak valid`);
      return [];
    }
    const serial = normalizeSerial(obj.serial);
    if (serialProblem(serial) !== null) {
      reader.fail('units', `Serial baris #${i + 1} tidak valid`);
      return [];
    }
    if (seenSerials.has(serial)) {
      reader.fail('units', `Serial ganda pada daftar unit: ${serial}`);
      return [];
    }
    seenSerials.add(serial);

    let serial2: string | undefined;
    if (obj.serial2 !== undefined && obj.serial2 !== null && obj.serial2 !== '') {
      if (typeof obj.serial2 !== 'string' || obj.serial2.length > 100) {
        reader.fail('units', `Serial ke-2 baris #${i + 1} tidak valid`);
        return [];
      }
      serial2 = normalizeSerial(obj.serial2);
      if (serialProblem(serial2) !== null) {
        reader.fail('units', `Serial ke-2 baris #${i + 1} tidak valid`);
        return [];
      }
      if (serial2 === serial) {
        reader.fail('units', SAME_SERIAL_MESSAGE);
        return [];
      }
      if (seenSerials.has(serial2)) {
        reader.fail('units', `Serial ke-2 ganda pada daftar unit: ${serial2}`);
        return [];
      }
      seenSerials.add(serial2);
    }

    const unitNote = readMarkdownNoImages(reader, 'units', obj.unitNote, {
      max: SERIAL_REPORT_LIMITS.unitNoteMax,
    });
    const unitPhotoIds = readPhotoIdArray(
      reader,
      'units',
      obj.unitPhotoIds,
      SERIAL_REPORT_LIMITS.unitPhotosMax,
    );

    if (kind === 'existing') {
      if (!isText(obj.serialId, 100)) {
        reader.fail('units', `ID serial baris #${i + 1} wajib diisi`);
        return [];
      }
      const serialId = obj.serialId.trim();
      if (seenSerialIds.has(serialId)) {
        reader.fail('units', `Unit ganda pada daftar unit`);
        return [];
      }
      seenSerialIds.add(serialId);
      let testDate: string | undefined;
      if (obj.testDate !== undefined && obj.testDate !== null && obj.testDate !== '') {
        if (typeof obj.testDate !== 'string' || !isIsoDate(obj.testDate)) {
          reader.fail('units', `Tanggal uji baris #${i + 1} tidak valid`);
          return [];
        }
        testDate = obj.testDate;
      }
      let locationId: string | undefined;
      if (obj.locationId !== undefined && obj.locationId !== null && obj.locationId !== '') {
        if (!isText(obj.locationId, 100)) {
          reader.fail('units', `Lokasi baris #${i + 1} tidak valid`);
          return [];
        }
        locationId = obj.locationId.trim();
      }
      let stickerIds: string[] | undefined;
      if (obj.stickerIds !== undefined && obj.stickerIds !== null) {
        if (
          !Array.isArray(obj.stickerIds) ||
          obj.stickerIds.length > SERIAL_PICKS_MAX ||
          !obj.stickerIds.every((s) => isText(s, 100))
        ) {
          reader.fail('units', `Daftar stiker baris #${i + 1} tidak valid`);
          return [];
        }
        const trimmed = (obj.stickerIds as string[]).map((s) => s.trim());
        if (new Set(trimmed).size !== trimmed.length) {
          reader.fail('units', `Daftar stiker baris #${i + 1} tidak valid`);
          return [];
        }
        if (trimmed.length > 0) stickerIds = trimmed;
      }
      let note: string | undefined;
      if (obj.note !== undefined && obj.note !== null) {
        if (
          typeof obj.note !== 'string' ||
          [...obj.note].length > SERIAL_LIMITS.noteMax ||
          hasControlChars(obj.note)
        ) {
          reader.fail('units', `Catatan baris #${i + 1} tidak valid`);
          return [];
        }
        if (extractFileRefs(obj.note).length > 0) {
          reader.fail('units', `Catatan baris #${i + 1} tidak boleh memuat gambar.`);
          return [];
        }
        if (obj.note !== '') note = obj.note;
      }
      let proofPhotoIds: string[] | undefined;
      if (obj.proofPhotoIds !== undefined && obj.proofPhotoIds !== null) {
        const parsedProofs = readUnitPhotoIds(obj.proofPhotoIds, SERIAL_PROOF_LIMITS.perEntryMax);
        if (parsedProofs === null) {
          reader.fail('units', `Daftar foto bukti baris #${i + 1} tidak valid`);
          return [];
        }
        for (const proofId of parsedProofs) {
          if (seenProofIds.has(proofId)) {
            reader.fail('units', `Foto bukti ganda pada baris #${i + 1}`);
            return [];
          }
          seenProofIds.add(proofId);
        }
        if (parsedProofs.length > 0) proofPhotoIds = parsedProofs;
      }
      let qcForm: Extract<SerialReportUnitInput, { kind: 'existing' }>['qcForm'];
      if (obj.qcForm !== undefined && obj.qcForm !== null) {
        const parsedQc = readQcFormShape(obj.qcForm);
        if (!parsedQc) {
          reader.fail('units', `Form QC baris #${i + 1} tidak valid`);
          return [];
        }
        if (parsedQc.verdict !== 'fail') {
          reader.fail('units', `Hasil Form QC baris #${i + 1} harus Tidak lolos`);
          return [];
        }
        qcForm = parsedQc;
      }
      units.push({
        kind: 'existing',
        serialId,
        serial,
        ...(serial2 === undefined ? {} : { serial2 }),
        ...(testDate === undefined ? {} : { testDate }),
        ...(locationId === undefined ? {} : { locationId }),
        ...(stickerIds === undefined ? {} : { stickerIds }),
        ...(note === undefined ? {} : { note }),
        ...(proofPhotoIds === undefined ? {} : { proofPhotoIds }),
        ...(qcForm === undefined ? {} : { qcForm }),
        unitNote,
        unitPhotoIds,
      });
    } else {
      if (!isText(obj.itemId, 100) || !isText(obj.locationId, 100)) {
        reader.fail('units', `Item dan lokasi wajib diisi untuk unit baru #${i + 1}`);
        return [];
      }
      let clientId: string | undefined;
      if (obj.clientId !== undefined && obj.clientId !== null && obj.clientId !== '') {
        if (typeof obj.clientId !== 'string' || !ROW_CLIENT_ID.test(obj.clientId)) {
          reader.fail('units', `clientId baris #${i + 1} tidak valid`);
          return [];
        }
        if (seenClientIds.has(obj.clientId)) {
          reader.fail('units', `clientId ganda pada baris #${i + 1}`);
          return [];
        }
        seenClientIds.add(obj.clientId);
        clientId = obj.clientId;
      }
      let testDate: string | undefined;
      if (obj.testDate !== undefined && obj.testDate !== null && obj.testDate !== '') {
        if (typeof obj.testDate !== 'string' || !isIsoDate(obj.testDate)) {
          reader.fail('units', `Tanggal uji baris #${i + 1} tidak valid`);
          return [];
        }
        testDate = obj.testDate;
      }
      let sample: boolean | undefined;
      if (obj.sample !== undefined && obj.sample !== null) {
        if (typeof obj.sample !== 'boolean') {
          reader.fail('units', `Sample baris #${i + 1} harus true atau false`);
          return [];
        }
        sample = obj.sample;
      }
      let serialNote: string | undefined;
      if (obj.serialNote !== undefined && obj.serialNote !== null) {
        if (
          typeof obj.serialNote !== 'string' ||
          [...obj.serialNote].length > SERIAL_LIMITS.noteMax ||
          hasControlChars(obj.serialNote)
        ) {
          reader.fail('units', `Catatan serial baris #${i + 1} tidak valid`);
          return [];
        }
        if (extractFileRefs(obj.serialNote).length > 0) {
          reader.fail('units', `Catatan serial baris #${i + 1} tidak boleh memuat gambar.`);
          return [];
        }
        if (obj.serialNote !== '') serialNote = obj.serialNote;
      }
      let stickers: Extract<SerialReportUnitInput, { kind: 'new' }>['stickers'];
      if (obj.stickers !== undefined && obj.stickers !== null) {
        const parsedStickers = readStickerPicks(obj.stickers);
        if (parsedStickers === null) {
          reader.fail('units', `Daftar stiker baris #${i + 1} tidak valid`);
          return [];
        }
        stickers = parsedStickers;
      }
      let proofPhotoIds: string[] | undefined;
      if (obj.proofPhotoIds !== undefined && obj.proofPhotoIds !== null) {
        const parsedProofs = readUnitPhotoIds(obj.proofPhotoIds, SERIAL_PROOF_LIMITS.perEntryMax);
        if (parsedProofs === null) {
          reader.fail('units', `Daftar foto bukti baris #${i + 1} tidak valid`);
          return [];
        }
        for (const proofId of parsedProofs) {
          if (seenProofIds.has(proofId)) {
            reader.fail('units', `Foto bukti ganda pada baris #${i + 1}`);
            return [];
          }
          seenProofIds.add(proofId);
        }
        if (parsedProofs.length > 0) proofPhotoIds = parsedProofs;
      }
      let qcForm: Extract<SerialReportUnitInput, { kind: 'new' }>['qcForm'];
      if (obj.qcForm !== undefined && obj.qcForm !== null) {
        const parsedQc = readQcFormShape(obj.qcForm);
        if (!parsedQc) {
          reader.fail('units', `Form QC baris #${i + 1} tidak valid`);
          return [];
        }
        if (parsedQc.verdict !== 'fail') {
          reader.fail('units', `Hasil Form QC baris #${i + 1} harus Tidak lolos`);
          return [];
        }
        qcForm = parsedQc;
      }
      units.push({
        kind: 'new',
        ...(clientId === undefined ? {} : { clientId }),
        serial,
        ...(serial2 === undefined ? {} : { serial2 }),
        itemId: obj.itemId.trim(),
        locationId: obj.locationId.trim(),
        ...(testDate === undefined ? {} : { testDate }),
        ...(sample === undefined ? {} : { sample }),
        ...(serialNote === undefined ? {} : { serialNote }),
        ...(stickers === undefined ? {} : { stickers }),
        ...(proofPhotoIds === undefined ? {} : { proofPhotoIds }),
        ...(qcForm === undefined ? {} : { qcForm }),
        unitNote,
        unitPhotoIds,
      });
    }
  }
  return units;
}

export function validateSerialReportList(raw: unknown): SerialReportListInput {
  const reader = readObject(raw ?? {});
  const status = reader.str('status', { max: 16 });
  if (status !== '' && status !== 'active' && status !== 'closed') {
    reader.fail('status', 'Status laporan tidak valid');
  }
  const buId = reader.str('buId', { max: 100 });
  const buIds = readFilterList(reader, 'buIds');
  const statuses = readFilterList(reader, 'statuses', { allowed: LIST_STATUS });
  const query = reader.str('query', { max: 100 });
  const cursor = reader.str('cursor', { max: 120 });
  if (cursor !== '' && !/^[01]\|[^|]+\|[^|]+$/.test(cursor)) {
    reader.fail('cursor', 'Kursor tidak valid');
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
    ...(status !== '' ? { status: status as SerialReportListInput['status'] } : {}),
    ...(buId !== '' ? { buId } : {}),
    ...(buIds ? { buIds } : {}),
    ...(statuses ? { statuses: statuses as SerialStatus[] } : {}),
    ...(query !== '' ? { query } : {}),
    ...(cursor !== '' ? { cursor } : {}),
    ...(typeof limit === 'number' ? { limit } : {}),
  };
}

export function validateCreateSerialReport(raw: unknown): CreateSerialReportInput {
  const reader = readObject(raw);
  const clientId = readClientUuid(reader);
  const buId = reader.str('buId', { required: true, max: 100 });
  const openedOn = readOccurredDate(reader, 'openedOn');
  const note = readMarkdownNoImages(reader, 'note', reader.raw('note'), {
    max: SERIAL_LIMITS.messageMax,
    requiredMessage: 'Isi dulu catatan laporan',
  });
  const photoIds = readPhotoIdArray(
    reader,
    'photoIds',
    reader.raw('photoIds'),
    SERIAL_REPORT_LIMITS.reportPhotosMax,
  );
  const units = readReportUnits(reader, reader.raw('units'));
  reader.done();
  return { clientId, buId, openedOn, note, photoIds, units };
}

export function validateGetSerialReport(raw: unknown): GetSerialReportInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  reader.done();
  return { id };
}

export function validateUpdateSerialReport(raw: unknown): UpdateSerialReportInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const expectedUpdatedAt = reader.str('expectedUpdatedAt', { required: true, max: 30 });
  const note = readMarkdownNoImages(reader, 'note', reader.raw('note'), {
    max: SERIAL_LIMITS.messageMax,
    requiredMessage: 'Catatan laporan tidak boleh kosong',
  });
  const photoIds = readPhotoIdArray(
    reader,
    'photoIds',
    reader.raw('photoIds'),
    SERIAL_REPORT_LIMITS.reportPhotosMax,
  );
  reader.done();
  return { id, expectedUpdatedAt, note, photoIds };
}

export function validateAddSerialReportNote(raw: unknown): AddSerialReportNoteInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const clientId = readClientUuid(reader);
  const occurredOn = readOccurredDate(reader, 'occurredOn');
  const message = readMarkdownNoImages(reader, 'message', reader.raw('message'), {
    max: SERIAL_LIMITS.messageMax,
    requiredMessage: 'Catatan wajib diisi',
  });
  reader.done();
  return { id, clientId, occurredOn, message };
}

export function validateAddSerialReportUnits(raw: unknown): AddSerialReportUnitsInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const clientId = readClientUuid(reader);
  const occurredOn = readOccurredDate(reader, 'occurredOn');
  const note = readMarkdownNoImages(reader, 'note', reader.raw('note'), {
    max: SERIAL_LIMITS.messageMax,
  });
  const units = readReportUnits(reader, reader.raw('units'));
  reader.done();
  return { id, clientId, occurredOn, note, units };
}

export function validateRemoveSerialReportUnits(raw: unknown): RemoveSerialReportUnitsInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const clientId = readClientUuid(reader);
  const occurredOn = readOccurredDate(reader, 'occurredOn');
  const rawReason = reader.raw('reason');
  let reason = '';
  if (typeof rawReason !== 'string') {
    reader.fail('reason', 'Alasan wajib diisi');
  } else {
    reason = rawReason.trim();
    if (reason === '') reader.fail('reason', 'Alasan wajib diisi');
    else if ([...reason].length > SERIAL_REPORT_LIMITS.removeReasonMax) {
      reader.fail('reason', `Maksimal ${SERIAL_REPORT_LIMITS.removeReasonMax} karakter`);
    } else if (hasBidiControls(reason) || extractFileRefs(reason).length > 0) {
      reader.fail('reason', 'Alasan tidak valid');
    }
  }
  const serialIdsRaw = reader.raw('serialIds');
  const serialIds: string[] = [];
  if (!Array.isArray(serialIdsRaw) || serialIdsRaw.length === 0) {
    reader.fail('serialIds', 'Pilih minimal satu unit');
  } else if (serialIdsRaw.length > SERIAL_REPORT_LIMITS.unitsMax) {
    reader.fail('serialIds', `Maksimal ${SERIAL_REPORT_LIMITS.unitsMax} unit`);
  } else {
    const seen = new Set<string>();
    for (const entry of serialIdsRaw) {
      if (!isText(entry, 100) || seen.has(entry.trim())) {
        reader.fail('serialIds', 'Daftar unit tidak valid');
        break;
      }
      seen.add(entry.trim());
      serialIds.push(entry.trim());
    }
  }
  reader.done();
  return { id, clientId, occurredOn, reason, serialIds };
}

export function validateUpdateSerialReportUnit(raw: unknown): UpdateSerialReportUnitInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const caseId = reader.str('caseId', { required: true, max: 100 });
  const expectedUpdatedAt = reader.str('expectedUpdatedAt', { required: true, max: 30 });
  const unitNote = readMarkdownNoImages(reader, 'unitNote', reader.raw('unitNote'), {
    max: SERIAL_REPORT_LIMITS.unitNoteMax,
  });
  const unitPhotoIds = readPhotoIdArray(
    reader,
    'unitPhotoIds',
    reader.raw('unitPhotoIds'),
    SERIAL_REPORT_LIMITS.unitPhotosMax,
  );
  reader.done();
  return { id, caseId, expectedUpdatedAt, unitNote, unitPhotoIds };
}

export function validateSerialReportActBatch(raw: unknown): SerialReportActBatchInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const clientId = readClientUuid(reader);
  const action = reader.oneOf('action', REPORT_BATCH_ACTIONS);
  const occurredOn = readOccurredDate(reader, 'occurredOn');
  const message = readMarkdownNoImages(reader, 'message', reader.raw('message'), {
    max: SERIAL_LIMITS.messageMax,
    ...(action === 'recheck_fail' ? { requiredMessage: 'Isi dulu catatan hasil gagalnya' } : {}),
  });

  const toLocationIdRaw = reader.str('toLocationId', { max: 100 });
  if (toLocationIdRaw !== '' && action !== 'send' && action !== 'receive') {
    reader.fail('toLocationId', 'Lokasi hanya untuk kirim atau terima');
  }
  const shipmentRaw = reader.raw('shipmentNote');
  let shipmentNote = '';
  if (shipmentRaw !== undefined && shipmentRaw !== null && shipmentRaw !== '') {
    if (action !== 'send') {
      reader.fail('shipmentNote', 'Catatan pengiriman hanya untuk kirim');
    } else if (typeof shipmentRaw !== 'string') {
      reader.fail('shipmentNote', 'Harus berupa teks');
    } else {
      shipmentNote = shipmentRaw.trim();
      if ([...shipmentNote].length > SERIAL_LIMITS.shipmentNoteMax) {
        reader.fail('shipmentNote', `Maksimal ${SERIAL_LIMITS.shipmentNoteMax} karakter`);
      } else if (hasControlChars(shipmentNote) || hasBidiControls(shipmentNote)) {
        reader.fail('shipmentNote', 'Tulis dalam satu baris, tanpa karakter kontrol');
      }
    }
  }
  const buId = reader.str('buId', { max: 100 });
  if (buId !== '' && action !== 'recheck_pass') {
    reader.fail('buId', 'BU hanya untuk cek ulang yang lolos');
  }

  const rowsRaw = reader.raw('rows');
  const rows: SerialReportActBatchInput['rows'] = [];
  if (!Array.isArray(rowsRaw) || rowsRaw.length === 0) {
    reader.fail('rows', 'Pilih minimal satu unit');
  } else if (rowsRaw.length > SERIAL_REPORT_LIMITS.unitsMax) {
    reader.fail('rows', `Maksimal ${SERIAL_REPORT_LIMITS.unitsMax} unit`);
  } else {
    const seen = new Set<string>();
    const seenProofIds = new Set<string>();
    const allowStickers = action === 'recheck_pass' || action === 'recheck_fail';
    for (const entry of rowsRaw) {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        reader.fail('rows', 'Daftar unit tidak valid');
        break;
      }
      const obj = entry as Record<string, unknown>;
      if (!isText(obj.serialId, 100) || seen.has(obj.serialId.trim())) {
        reader.fail('rows', 'Daftar unit tidak valid');
        break;
      }
      const serialId = obj.serialId.trim();
      seen.add(serialId);
      let stickerIds: string[] | undefined;
      if (obj.stickerIds !== undefined && obj.stickerIds !== null) {
        if (!allowStickers) {
          reader.fail('rows', 'Stiker hanya untuk cek ulang');
          break;
        }
        if (
          !Array.isArray(obj.stickerIds) ||
          obj.stickerIds.length > SERIAL_PICKS_MAX ||
          !obj.stickerIds.every((s) => isText(s, 100)) ||
          new Set(obj.stickerIds).size !== obj.stickerIds.length
        ) {
          reader.fail('rows', 'Daftar stiker tidak valid');
          break;
        }
        if (obj.stickerIds.length > 0) stickerIds = obj.stickerIds as string[];
      }
      let qcForm: SerialRowQcForm | undefined;
      if (obj.qcForm !== undefined && obj.qcForm !== null) {
        if (!allowStickers) {
          reader.fail('rows', 'Form QC hanya untuk cek ulang');
          break;
        }
        const parsedQc = readQcFormShape(obj.qcForm);
        if (!parsedQc) {
          reader.fail('rows', 'Form QC tidak valid');
          break;
        }
        qcForm = parsedQc;
      }
      let proofPhotoIds: string[] | undefined;
      if (obj.proofPhotoIds !== undefined && obj.proofPhotoIds !== null) {
        if (!allowStickers) {
          reader.fail('rows', 'Foto bukti hanya untuk cek ulang');
          break;
        }
        const parsedProofs = readUnitPhotoIds(obj.proofPhotoIds, SERIAL_PROOF_LIMITS.perEntryMax);
        if (parsedProofs === null) {
          reader.fail('rows', 'Daftar foto bukti tidak valid');
          break;
        }
        let dupProof = false;
        for (const proofId of parsedProofs) {
          if (seenProofIds.has(proofId)) {
            reader.fail('rows', 'Foto bukti ganda pada daftar unit');
            dupProof = true;
            break;
          }
          seenProofIds.add(proofId);
        }
        if (dupProof) break;
        if (parsedProofs.length > 0) proofPhotoIds = parsedProofs;
      }
      rows.push({
        serialId,
        ...(stickerIds === undefined ? {} : { stickerIds }),
        ...(qcForm === undefined ? {} : { qcForm }),
        ...(proofPhotoIds === undefined ? {} : { proofPhotoIds }),
      });
    }
  }

  reader.done();
  return {
    id,
    clientId,
    action,
    occurredOn,
    message,
    ...(toLocationIdRaw !== '' ? { toLocationId: toLocationIdRaw } : {}),
    ...(shipmentNote !== '' ? { shipmentNote } : {}),
    ...(buId !== '' ? { buId } : {}),
    rows,
  };
}

export function validateSerialReportServiceBatch(raw: unknown): SerialReportServiceBatchInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const clientId = readClientUuid(reader);
  const occurredOn = readOccurredDate(reader, 'occurredOn');
  const message = readMarkdownNoImages(reader, 'message', reader.raw('message'), {
    max: SERIAL_LIMITS.messageMax,
  });

  const rowsRaw = reader.raw('rows');
  const rows: SerialReportServiceBatchRowInput[] = [];
  if (!Array.isArray(rowsRaw) || rowsRaw.length === 0) {
    reader.fail('rows', 'Pilih minimal satu unit');
  } else if (rowsRaw.length > SERIAL_REPORT_LIMITS.unitsMax) {
    reader.fail('rows', `Maksimal ${SERIAL_REPORT_LIMITS.unitsMax} unit`);
  } else {
    const seen = new Set<string>();
    for (let i = 0; i < rowsRaw.length; i++) {
      const entry = rowsRaw[i];
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        reader.fail('rows', `Baris #${i + 1} tidak valid`);
        break;
      }
      const obj = entry as Record<string, unknown>;
      if (!isText(obj.serialId, 100) || seen.has(obj.serialId.trim())) {
        reader.fail('rows', `Baris #${i + 1} memiliki serial tidak valid atau ganda`);
        break;
      }
      const serialId = obj.serialId.trim();
      seen.add(serialId);
      if (typeof obj.stage !== 'string' || !STAGE_SET.includes(obj.stage)) {
        reader.fail('rows', `Tahap servis baris #${i + 1} tidak valid`);
        break;
      }
      const stage = obj.stage as ServiceBatchStage;
      const rowMsg = readMarkdownNoImages(reader, 'rows', obj.message, {
        max: SERIAL_REPORT_LIMITS.unitNoteMax,
      });
      if (stage === 'broken' && rowMsg.trim() === '' && message.trim() === '') {
        reader.fail(
          'rows',
          'Unit yang dinyatakan Rusak wajib memiliki catatan (per baris atau catatan bersama)',
        );
        break;
      }
      const photoIds = readPhotoIdArray(
        reader,
        'rows',
        obj.photoIds,
        SERIAL_REPORT_LIMITS.unitPhotosMax,
      );
      rows.push({ serialId, stage, message: rowMsg, photoIds });
    }
  }

  reader.done();
  return { id, clientId, occurredOn, message, rows };
}
