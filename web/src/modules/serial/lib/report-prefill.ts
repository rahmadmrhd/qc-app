import { SERIAL_REPORT_LIMITS } from '@shared/serials';

/** Aksi massal "Buat laporan" di daftar Serial: nomor serial terpilih dibawa ke /serial/report lewat sessionStorage. */
const KEY = 'qc.serial.report-prefill';

export interface ReportPrefillEntry {
  id: string;
  serial: string;
}

/** Serial yang boleh masuk laporan baru: Lolos di QC, tanpa laporan terbuka, belum terhapus. */
export function isReportableRow(row: {
  status: string;
  custody: string;
  openCaseNumber: string | null;
  openReportId?: string | null | undefined;
  deleted?: unknown;
}): boolean {
  return (
    row.status === 'good' &&
    row.custody === 'qc' &&
    row.openCaseNumber === null &&
    !row.openReportId &&
    row.deleted === undefined
  );
}

/** Alasan "Buat laporan" tak bisa dijalankan untuk baris yang lolos syarat, atau `undefined` bila boleh. */
export function reportBlocker(eligible: { buId: string }[]): string | undefined {
  if (eligible.length === 0) return 'Tidak ada serial terpilih yang memenuhi syarat dilaporkan';
  if (new Set(eligible.map((row) => row.buId)).size > 1)
    return 'Pilih serial dari satu Business Unit saja';
  if (eligible.length > SERIAL_REPORT_LIMITS.unitsMax)
    return `Maksimal ${SERIAL_REPORT_LIMITS.unitsMax} serial per laporan`;
  return undefined;
}

export function saveReportPrefill(entries: ReportPrefillEntry[]): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(entries));
  } catch {
    // penyimpanan penuh/dimatikan: halaman laporan terbuka kosong
  }
}

/** Nomor serial untuk id yang diminta (urut `ids`); id tanpa data tersimpan dilewati. */
export function loadReportPrefill(ids: readonly string[]): string[] {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    const byId = new Map<string, string>();
    for (const entry of raw) {
      if (
        entry &&
        typeof entry === 'object' &&
        typeof (entry as ReportPrefillEntry).id === 'string' &&
        typeof (entry as ReportPrefillEntry).serial === 'string'
      )
        byId.set((entry as ReportPrefillEntry).id, (entry as ReportPrefillEntry).serial);
    }
    return ids.flatMap((id) => byId.get(id) ?? []);
  } catch {
    return [];
  }
}
