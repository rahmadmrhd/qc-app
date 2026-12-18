import type {
  CreateSerialReportInput,
  SerialItemQcFormDto,
  SerialRowQcForm,
  SerialRowResult,
} from '@shared/contract';
import {
  carryAnswers,
  QC_FORM_LIMITS,
  type QcAnswers,
  type QcFormField,
  validateQcAnswers,
} from '@shared/qc-form';
import type { StagingRow } from './draft';

// Logika murni alur Catat Serial berform: bentuk draf, validasi tiap langkah dialog, dan bahan laporan rusak untuk
// baris "Tidak lolos". Tanpa React, jadi dapat diuji sendiri.

export type QcVerdict = 'pass' | 'fail';

/** Hasil form QC satu baris draf: kiriman server (`SerialRowQcForm`) + keterangan tampilan (nama dan nomor versi). */
export interface StagingQcForm extends SerialRowQcForm {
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
  const { versionId, version, formName, answers, verdict, failNote } = raw;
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
  return { versionId, version, formName, answers: kept, verdict, failNote };
}

/**
 * Jawaban awal untuk mengubah hasil lama terhadap definisi TERBARU: bila versinya sudah berganti, jawaban untuk isian
 * yang tak ada lagi atau pilihan yang tak dikenal dibuang diam-diam (tak pernah salah-isi); versi sama = apa adanya.
 */
export function adaptAnswers(qcForm: StagingQcForm, definition: SerialItemQcFormDto): QcAnswers {
  if (qcForm.versionId === definition.versionId) return qcForm.answers;
  return carryAnswers(qcForm.answers, definition.fields, definition.fields).answers;
}

/** Satu unit "Tidak lolos" yang sudah tersimpan (id serial dari hasil `saveBatch`), bahan laporan rusak. */
export interface FailedUnit {
  serialId: string;
  serial: string;
  serial2?: string;
  buId: string;
  buLabel: string;
  itemLabel: string;
  failNote: string;
}

/** Baris "Tidak lolos" yang berhasil disimpan (`created` atau `rechecked`) pada satu batch hasil `saveBatch`. */
export function collectFailedUnits(
  rows: readonly StagingRow[],
  results: readonly SerialRowResult[],
): FailedUnit[] {
  const byClientId = new Map(results.map((entry) => [entry.clientId, entry]));
  const units: FailedUnit[] = [];
  for (const row of rows) {
    if (row.qcForm?.verdict !== 'fail') continue;
    const entry = byClientId.get(row.clientId);
    if (!entry || (entry.result !== 'created' && entry.result !== 'rechecked')) continue;
    if (entry.id === undefined || entry.id === '') continue;
    units.push({
      serialId: entry.id,
      serial: entry.serial ?? row.serial,
      ...(row.serial2 !== undefined && row.serial2 !== '' ? { serial2: row.serial2 } : {}),
      buId: row.buId,
      buLabel: row.buLabel,
      itemLabel: row.itemLabel,
      failNote: row.qcForm.failNote,
    });
  }
  return units;
}

export interface ReportDialogResult {
  note: string;
  openedOn: string;
  /** Id foto tambahan (milik laporan, bukan unit); dilampirkan ke laporan pertama saja. */
  photoIds: string[];
  newClientId: () => string;
}

/**
 * Kiriman `serialReports.create`: satu laporan per Business Unit (aturan laporan banyak unit: satu BU per laporan),
 * catatan unit = catatan tidak lolos form. Foto tambahan hanya menempel pada laporan pertama (satu foto tak boleh
 * dipakai dua laporan).
 */
export function buildReportInputs(
  units: readonly FailedUnit[],
  result: ReportDialogResult,
): CreateSerialReportInput[] {
  const byBu = new Map<string, FailedUnit[]>();
  for (const unit of units) {
    const list = byBu.get(unit.buId);
    if (list) list.push(unit);
    else byBu.set(unit.buId, [unit]);
  }
  return [...byBu.entries()].map(([buId, list], index) => ({
    clientId: result.newClientId(),
    buId,
    openedOn: result.openedOn,
    note: result.note,
    photoIds: index === 0 ? result.photoIds : [],
    units: list.map((unit) => ({
      kind: 'existing' as const,
      serialId: unit.serialId,
      serial: unit.serial,
      ...(unit.serial2 !== undefined ? { serial2: unit.serial2 } : {}),
      unitNote: unit.failNote,
      unitPhotoIds: [],
    })),
  }));
}
