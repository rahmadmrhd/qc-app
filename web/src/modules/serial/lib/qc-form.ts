import { formatBuLabel } from '@shared/business-units';
import type {
  CreateSerialReportInput,
  SerialExistingDto,
  SerialItemQcFormDto,
  SerialReportUnitInput,
  SerialRowQcForm,
} from '@shared/contract';
import {
  carryAnswers,
  hasNote,
  isQcNoteKey,
  QC_FORM_LIMITS,
  QC_NOTE_SUFFIX,
  type QcAnswers,
  type QcFormField,
  validateQcAnswers,
} from '@shared/qc-form';
import { isIsoDate, SERIAL_REPORT_LIMITS } from '@shared/serials';
import type { StagingRow } from './draft';

// Logika murni alur Catat Serial berform: bentuk draf, validasi tiap langkah dialog, dan bahan laporan rusak untuk
// baris "Tidak lolos". Tanpa React, jadi dapat diuji sendiri.

export type QcVerdict = 'pass' | 'fail';

/** Hasil form QC satu baris draf: kiriman server (`SerialRowQcForm`) + keterangan tampilan (nama dan nomor versi). */
export interface StagingQcForm extends SerialRowQcForm {
  /** ID form (opsional di draf lama; ikut ekspor `.qcsn` agar asal form terlacak). */
  formId?: string;
  /** Nama form saat diisi (tampilan; tidak dikirim ke server). */
  formName: string;
  /** Nomor versi form saat diisi (tampilan; tidak dikirim ke server). */
  version: number;
}

export const VERDICT_LABEL: Record<QcVerdict, string> = { pass: 'Lolos', fail: 'Tidak lolos' };

export type QcStepId = 'form' | 'verify';

/** Dua langkah semua mode: (1) isi Form QC, (2) Verifikasi (foto bukti, stiker, serial, dan keputusan akhir Lolos/Tidak lolos). */
export const QC_STEPS: readonly { id: QcStepId; label: string }[] = [
  { id: 'form', label: 'Isi Form QC' },
  { id: 'verify', label: 'Verifikasi' },
];

export function stepsFor(): readonly { id: QcStepId; label: string }[] {
  return QC_STEPS;
}

/** Hasil baris draf: dari Form QC bila ada, selain itu dari tombol Lolos/Tidak lolos baris (bawaan Lolos). */
export function rowVerdict(row: Pick<StagingRow, 'qcForm' | 'verdict'>): QcVerdict {
  return row.qcForm?.verdict ?? row.verdict ?? 'pass';
}

/** Catatan "Tidak lolos" baris (kosong bila Lolos). */
export function rowFailNote(row: Pick<StagingRow, 'qcForm' | 'verdict' | 'failNote'>): string {
  if (rowVerdict(row) !== 'fail') return '';
  return row.qcForm ? row.qcForm.failNote : (row.failNote ?? '');
}

/** Baris "Tidak lolos" tanpa catatan: menahan Simpan (catatan wajib). */
export function rowFailNoteMissing(row: StagingRow): boolean {
  return rowVerdict(row) === 'fail' && rowFailNote(row).trim() === '';
}

/**
 * Mengubah hasil satu baris. Baris berform: verdict Form QC ikut berubah (sumber tunggal); baris tanpa form: field
 * `verdict`/`failNote` baris. Cek ulang Tidak lolos tidak memindahkan BU: BU dikembalikan ke BU serial saat ini.
 */
export function applyRowVerdict(row: StagingRow, verdict: QcVerdict, failNote: string): StagingRow {
  const note = verdict === 'fail' ? failNote.trim() : '';
  const { verdict: _v, failNote: _n, ...rest } = row;
  const base: StagingRow = row.qcForm
    ? { ...rest, qcForm: { ...row.qcForm, verdict, failNote: note } }
    : { ...rest, ...(verdict === 'fail' ? { verdict, failNote: note } : {}) };
  const existing = row.mode === 'recheck' ? row.existing : undefined;
  if (verdict === 'fail' && existing !== undefined && row.buId !== existing.buId) {
    return existing.recheckBuIds.includes(existing.buId)
      ? {
          ...base,
          buId: existing.buId,
          buLabel: formatBuLabel({ code: existing.buCode, name: existing.buName }),
          stickers: null,
        }
      : { ...base, stickers: null };
  }
  return base;
}

/** Pesan isian yang belum beres (isian wajib kosong atau nilai tak sah); `null` = Lanjut boleh. */
export function answersProblem(fields: readonly QcFormField[], answers: QcAnswers): string | null {
  return validateQcAnswers(fields, answers, 'pass');
}

/** "Tidak lolos" wajib catatan (tak kosong, maks. `failNoteMax`); Lolos tidak memakai catatan. */
export function failNoteProblem(verdict: QcVerdict, failNote: string): string | null {
  if (verdict !== 'fail') return null;
  if (failNote.trim() === '') return 'Catatan tidak lolos wajib diisi';
  if (failNote.length > QC_FORM_LIMITS.failNoteMax) {
    return `Catatan tidak lolos maksimal ${QC_FORM_LIMITS.failNoteMax} karakter`;
  }
  return null;
}

/** Foto bukti: `proofMin` 0 = opsional. Pesan bila foto belum cukup. */
export function photosProblem(proofMin: number, count: number): string | null {
  const needed = proofMin - count;
  return needed > 0 ? `Butuh ${needed} foto lagi` : null;
}

export function toRowQcForm(qcForm: StagingQcForm): SerialRowQcForm {
  return {
    versionId: qcForm.versionId,
    answers: qcForm.answers,
    verdict: qcForm.verdict,
    failNote: qcForm.failNote,
  };
}

/** Ringkasan satu baris untuk kolom/kartu "Form QC". */
export function qcFormSummary(qcForm: StagingQcForm): {
  name: string;
  verdictLabel: string;
  pass: boolean;
} {
  return {
    name: qcForm.version > 0 ? `${qcForm.formName} v${qcForm.version}` : qcForm.formName,
    verdictLabel: VERDICT_LABEL[qcForm.verdict],
    pass: qcForm.verdict === 'pass',
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Memulihkan hasil form dari draf tersimpan. Bentuk rusak = `undefined` (baris dipulihkan tanpa hasil; server menolak
 * baris itu dengan pesan jelas dan pengguna mengisi ulang). Draf lama tanpa field ini = tetap baris biasa.
 */
export function parseStagingQcForm(raw: unknown): StagingQcForm | undefined {
  if (!isRecord(raw)) return undefined;
  const { formId, versionId, version, formName, answers, verdict, failNote } = raw;
  if (typeof versionId !== 'string' || versionId === '') return undefined;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) return undefined;
  if (typeof formName !== 'string') return undefined;
  if (verdict !== 'pass' && verdict !== 'fail') return undefined;
  if (typeof failNote !== 'string' || failNote.length > QC_FORM_LIMITS.failNoteMax)
    return undefined;
  if (!isRecord(answers)) return undefined;
  const kept: QcAnswers = {};
  for (const [key, value] of Object.entries(answers)) {
    if (typeof value === 'string') kept[key] = value;
    else if (Array.isArray(value) && value.every((entry) => typeof entry === 'string')) {
      kept[key] = [...(value as string[])];
    } else return undefined;
  }
  return {
    ...(typeof formId === 'string' && formId !== '' ? { formId } : {}),
    versionId,
    version,
    formName,
    answers: kept,
    verdict,
    failNote,
  };
}

const NUMBER_RE = /^-?\d+(\.\d+)?$/;

/**
 * Membawa jawaban dari sumber tanpa definisi versi lama (mis. impor `.qcsn` versi berbeda atau ubah draf): memakai
 * `carryAnswers` untuk kecocokan `key`/pilihan, lalu menyaring nilai yang tak sesuai jenis isian terbaru (mis. angka
 * non-numerik, tanggal tak sah, atau daftar pilihan ke isian teks) agar tak pernah salah-isi.
 */
export function carryImportedAnswers(
  previous: QcAnswers,
  nextFields: readonly QcFormField[],
): { answers: QcAnswers; dropped: string[] } {
  const base = carryAnswers(previous, nextFields, nextFields);
  const byKey = new Map(nextFields.map((field) => [field.key, field]));
  const answers: QcAnswers = {};
  const dropped = [...base.dropped];
  for (const [key, value] of Object.entries(base.answers)) {
    if (isQcNoteKey(key)) {
      // Catatan Yes/No ikut isian induknya selama induk itu masih menyediakan catatan.
      const owner = byKey.get(key.slice(0, -QC_NOTE_SUFFIX.length));
      if (owner && hasNote(owner) && typeof value === 'string') answers[key] = value;
      else dropped.push(key);
      continue;
    }
    const field = byKey.get(key);
    if (!field || field.type === 'section') {
      dropped.push(key);
      continue;
    }
    if (field.type === 'multi') {
      answers[key] = value;
      continue;
    }
    if (typeof value !== 'string') {
      dropped.push(key);
      continue;
    }
    if (field.type === 'number' && !NUMBER_RE.test(value.trim())) {
      dropped.push(key);
      continue;
    }
    if (field.type === 'passfail' && value !== 'Lulus' && value !== 'Gagal') {
      dropped.push(key);
      continue;
    }
    if (field.type === 'date' && !isIsoDate(value)) {
      dropped.push(key);
      continue;
    }
    answers[key] = value;
  }
  return { answers, dropped };
}

/**
 * Menurunkan nilai awal cek ulang dari hasil terakhir serial (`SerialExistingDto.qcResult`) terhadap definisi form
 * TERBARU: jawaban cocok-`key` + tipe sama terbawa (ditandai `carriedKeys`), sisanya masuk `droppedLabels` untuk
 * diumumkan lewat Alert. Verdict dan catatan tidak lolos sengaja tidak dikembalikan (selalu diisi ulang).
 */
export function carryRecheckSeed(
  seed: Pick<NonNullable<SerialExistingDto['qcResult']>, 'answers' | 'fields'>,
  nextFields: readonly QcFormField[],
): { answers: QcAnswers; carriedKeys: Set<string>; droppedLabels: string[] } {
  const carried = carryAnswers(seed.answers, seed.fields, nextFields);
  const labelByKey = new Map(seed.fields.map((field) => [field.key, field.label]));
  return {
    answers: carried.answers,
    carriedKeys: new Set(Object.keys(carried.answers)),
    droppedLabels: carried.dropped.map((key) => labelByKey.get(key)?.trim() || key),
  };
}

/**
 * Jawaban awal untuk mengubah hasil lama terhadap definisi TERBARU: bila versinya sudah berganti, jawaban untuk isian
 * yang tak ada lagi, jenisnya berubah, atau pilihan yang tak dikenal dibuang diam-diam (tak pernah salah-isi); versi
 * sama = apa adanya.
 */
export function adaptAnswers(qcForm: StagingQcForm, definition: SerialItemQcFormDto): QcAnswers {
  if (qcForm.versionId === definition.versionId) return qcForm.answers;
  return carryImportedAnswers(qcForm.answers, definition.fields).answers;
}

/** Satu baris draf "Tidak lolos" (baru maupun cek ulang) yang wajib dibuatkan laporan rusak sebelum disimpan. */
export interface PendingFailedUnit {
  clientId: string;
  serial: string;
  serial2?: string;
  buId: string;
  buLabel: string;
  itemLabel: string;
  /** Tanggal uji baris (baru maupun cek ulang; dipakai menjaga tanggal laporan >= tanggal uji). */
  testDate: string;
  failNote: string;
  /** True bila unit berasal dari baris Cek ulang (serial sudah tercatat). */
  isExisting?: boolean;
  /** Label BU tujuan yang sempat dipilih pengguna tetapi diabaikan karena hasil Tidak lolos tetap di BU saat ini. */
  ignoredTargetBuLabel?: string;
}

/** Baris draf (baru maupun cek ulang) dengan verdict Form QC "Tidak lolos" yang wajib dibuatkan laporan rusak. */
export function collectPendingFailedRows(rows: readonly StagingRow[]): StagingRow[] {
  return rows.filter((row) => rowVerdict(row) === 'fail');
}

/** Ringkasan tampilan unit "Tidak lolos" untuk dialog laporan wajib sebelum kirim. */
export function toPendingFailedUnits(rows: readonly StagingRow[]): PendingFailedUnit[] {
  const units: PendingFailedUnit[] = [];
  for (const row of rows) {
    if (rowVerdict(row) !== 'fail') continue;
    const existing = row.mode === 'recheck' ? row.existing : undefined;
    const serial = existing?.serials?.[0] ?? row.serial;
    const serial2 = existing
      ? existing.serials?.[1]
      : row.serial2 !== undefined && row.serial2 !== ''
        ? row.serial2
        : undefined;
    const ignoredTargetBuLabel =
      existing && row.buId !== '' && row.buId !== existing.buId && row.buLabel !== ''
        ? row.buLabel
        : undefined;
    units.push({
      clientId: row.clientId,
      serial,
      ...(serial2 !== undefined && serial2 !== '' ? { serial2 } : {}),
      buId: existing ? existing.buId : row.buId,
      buLabel: existing
        ? formatBuLabel({ code: existing.buCode, name: existing.buName })
        : row.buLabel,
      itemLabel: row.itemLabel,
      testDate: row.testDate,
      failNote: rowFailNote(row),
      ...(existing ? { isExisting: true } : {}),
      ...(ignoredTargetBuLabel ? { ignoredTargetBuLabel } : {}),
    });
  }
  return units;
}

export interface QcReportFormData {
  note: string;
  openedOn: string;
  /** Id foto tambahan (milik laporan, bukan unit); dilampirkan ke laporan pertama saja. */
  photoIds: string[];
}

export interface NewReportChunk {
  /** Kunci stabil kelompok baris (`clientId` terurut) untuk mempertahankan `clientId` laporan saat coba lagi. */
  key: string;
  rows: StagingRow[];
  input: CreateSerialReportInput;
}

/**
 * Mengelompokkan baris draf "Tidak lolos" (baru maupun cek ulang) per Business Unit dan memecahnya per batas unit
 * laporan (`SERIAL_REPORT_LIMITS.unitsMax` = 100) menjadi kiriman `serialReports.create`: baris baru sebagai
 * `kind: 'new'` dan baris cek ulang sebagai `kind: 'existing'` (keduanya membawa `qcForm` dan `proofPhotoIds` secara
 * atomik). Foto tambahan hanya menempel pada laporan pertama.
 */
export function buildNewReportChunks(
  rows: readonly StagingRow[],
  data: QcReportFormData,
  reportClientIdFor: (key: string) => string,
): NewReportChunk[] {
  const byBu = new Map<string, StagingRow[]>();
  for (const row of rows) {
    if (rowVerdict(row) !== 'fail') continue;
    // Baris cek ulang selalu memakai BU serial saat ini (laporan rusak tidak memindahkan BU).
    const buId = row.mode === 'recheck' && row.existing ? row.existing.buId : row.buId;
    const list = byBu.get(buId);
    if (list) list.push(row);
    else byBu.set(buId, [row]);
  }
  const chunks: NewReportChunk[] = [];
  let chunkIndex = 0;
  for (const [buId, list] of byBu.entries()) {
    for (let at = 0; at < list.length; at += SERIAL_REPORT_LIMITS.unitsMax) {
      const slice = list.slice(at, at + SERIAL_REPORT_LIMITS.unitsMax);
      const key = slice
        .map((row) => row.clientId)
        .sort()
        .join('|');
      chunks.push({
        key,
        rows: slice,
        input: {
          clientId: reportClientIdFor(key),
          buId,
          openedOn: data.openedOn,
          note: data.note,
          photoIds: chunkIndex === 0 ? data.photoIds : [],
          units: slice.map((row): SerialReportUnitInput => {
            const qcForm = row.qcForm;
            const failNote = rowFailNote(row);
            const qcFormPart = qcForm ? { qcForm: toRowQcForm(qcForm) } : {};
            if (row.mode === 'recheck' && row.existing !== undefined) {
              const existing = row.existing;
              const serial = existing.serials?.[0] ?? row.serial;
              const serial2 = existing.serials?.[1];
              const stickerIds = (row.stickers ?? [])
                .filter((sticker) => sticker.qty > 0)
                .map((sticker) => sticker.stickerId);
              const note = row.note.trim();
              return {
                kind: 'existing',
                serialId: existing.id,
                serial,
                ...(serial2 !== undefined && serial2 !== '' ? { serial2 } : {}),
                ...(row.testDate !== '' ? { testDate: row.testDate } : {}),
                ...(row.locationId !== '' ? { locationId: row.locationId } : {}),
                ...(stickerIds.length > 0 ? { stickerIds } : {}),
                ...(note !== '' ? { note } : {}),
                ...(row.proofPhotos.length > 0
                  ? { proofPhotoIds: row.proofPhotos.map((photo) => photo.id) }
                  : {}),
                ...qcFormPart,
                unitNote: failNote,
                unitPhotoIds: [],
              };
            }
            return {
              kind: 'new',
              clientId: row.clientId,
              serial: row.serial,
              ...(row.serial2 !== undefined && row.serial2 !== '' ? { serial2: row.serial2 } : {}),
              itemId: row.itemId,
              locationId: row.locationId,
              testDate: row.testDate,
              sample: row.sample,
              ...(row.note !== '' ? { serialNote: row.note } : {}),
              ...(row.stickers !== null
                ? {
                    stickers: row.stickers.map((sticker) => ({
                      stickerId: sticker.stickerId,
                      qty: sticker.qty,
                    })),
                  }
                : {}),
              ...(row.proofPhotos.length > 0
                ? { proofPhotoIds: row.proofPhotos.map((photo) => photo.id) }
                : {}),
              ...qcFormPart,
              unitNote: failNote,
              unitPhotoIds: [],
            };
          }),
        },
      });
      chunkIndex += 1;
    }
  }
  return chunks;
}
