import type {
  CreateSerialReportInput,
  SerialExistingDto,
  SerialItemQcFormDto,
  SerialRowQcForm,
} from '@shared/contract';
import {
  carryAnswers,
  QC_FORM_LIMITS,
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

export type QcStepId = 'form' | 'photos' | 'stickers' | 'result';

export const QC_STEPS: readonly { id: QcStepId; label: string }[] = [
  { id: 'form', label: 'Form QC' },
  { id: 'photos', label: 'Foto bukti' },
  { id: 'stickers', label: 'Stiker' },
  { id: 'result', label: 'Hasil' },
];

/** Dialog penuh = empat langkah; mode ubah (dari "Ubah baris") hanya Form QC dan Hasil (foto dan stiker diubah di dialog itu). */
export function stepsFor(mode: 'full' | 'edit'): readonly { id: QcStepId; label: string }[] {
  return mode === 'full'
    ? QC_STEPS
    : QC_STEPS.filter((step) => step.id === 'form' || step.id === 'result');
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

/** Satu baris draf baru "Tidak lolos" yang wajib dibuatkan laporan rusak sebelum disimpan. */
export interface PendingFailedUnit {
  clientId: string;
  serial: string;
  serial2?: string;
  buId: string;
  buLabel: string;
  itemLabel: string;
  testDate: string;
  failNote: string;
}

/** Baris draf BARU dengan verdict Form QC "Tidak lolos" (cek ulang tidak termasuk jalur pembuatan baru ini). */
export function collectPendingFailedRows(rows: readonly StagingRow[]): StagingRow[] {
  return rows.filter((row) => row.existing === undefined && row.qcForm?.verdict === 'fail');
}

/** Ringkasan tampilan unit "Tidak lolos" untuk dialog laporan wajib sebelum kirim. */
export function toPendingFailedUnits(rows: readonly StagingRow[]): PendingFailedUnit[] {
  const units: PendingFailedUnit[] = [];
  for (const row of rows) {
    if (row.existing !== undefined || row.qcForm?.verdict !== 'fail') continue;
    units.push({
      clientId: row.clientId,
      serial: row.serial,
      ...(row.serial2 !== undefined && row.serial2 !== '' ? { serial2: row.serial2 } : {}),
      buId: row.buId,
      buLabel: row.buLabel,
      itemLabel: row.itemLabel,
      testDate: row.testDate,
      failNote: row.qcForm.failNote,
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
 * Mengelompokkan baris draf baru "Tidak lolos" per Business Unit dan memecahnya per batas unit laporan
 * (`SERIAL_REPORT_LIMITS.unitsMax` = 100) menjadi kiriman `serialReports.create` (`kind: 'new'`) yang membawa
 * `clientId`, stiker, foto bukti, dan `qcForm` secara atomik. Foto tambahan hanya menempel pada laporan pertama.
 */
export function buildNewReportChunks(
  rows: readonly StagingRow[],
  data: QcReportFormData,
  reportClientIdFor: (key: string) => string,
): NewReportChunk[] {
  const byBu = new Map<string, StagingRow[]>();
  for (const row of rows) {
    if (row.existing !== undefined || row.qcForm?.verdict !== 'fail') continue;
    const list = byBu.get(row.buId);
    if (list) list.push(row);
    else byBu.set(row.buId, [row]);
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
          units: slice.map((row) => {
            const qcForm = row.qcForm as StagingQcForm;
            return {
              kind: 'new' as const,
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
              qcForm: toRowQcForm(qcForm),
              unitNote: qcForm.failNote,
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
