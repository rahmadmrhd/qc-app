import { hasBidiControls, hasControlChars } from './text';
import { WIB_OFFSET_MS } from './wib';

export const SERIAL_STATUSES = [
  'good',
  'reported',
  'at_service',
  'diagnosis',
  'service_repair',
  'recheck',
  'broken',
] as const;
export type SerialStatus = (typeof SERIAL_STATUSES)[number];

export const SERIAL_CUSTODIES = ['qc', 'transit', 'service'] as const;
export type SerialCustody = (typeof SERIAL_CUSTODIES)[number];

/** Label status/posisi untuk chip perubahan di riwayat (server) dan tampilan (web memakai teks yang sama). */
export const SERIAL_STATUS_LABELS: Record<SerialStatus, string> = {
  good: 'Lolos',
  reported: 'Dilaporkan',
  at_service: 'Di servis',
  diagnosis: 'Diagnosis',
  service_repair: 'Sedang diperbaiki',
  recheck: 'Menunggu cek ulang',
  broken: 'Rusak',
};
export const SERIAL_CUSTODY_LABELS: Record<SerialCustody, string> = {
  qc: 'Di QC',
  transit: 'Dalam pengiriman',
  service: 'Di servis',
};

export const SERIAL_EVENT_TYPES = [
  'recorded',
  'data_changed',
  'recheck',
  'note',
  'report_failure',
  'identify_damage',
  'attempt_repair',
  'send',
  'receive',
  'service_diagnosis',
  'declare_broken',
  'recheck_pass',
  'recheck_fail',
  'stickers_applied',
  'removed_from_report',
  /** Hasil inject Country Lock terverifikasi yang menyusul (`serials.updateInject`). */
  'inject_updated',
] as const;
export type SerialEventType = (typeof SERIAL_EVENT_TYPES)[number];

/** Kejadian tingkat LP pada tabel append-only `serial_report_events`. */
export const SERIAL_REPORT_EVENT_TYPES = [
  'note',
  'units_added',
  'units_removed',
  'report_updated',
] as const;
export type SerialReportEventType = (typeof SERIAL_REPORT_EVENT_TYPES)[number];

export const SERIAL_LIMITS = {
  serialMax: 64,
  noteMax: 1000,
  messageMax: 5000,
  /** Catatan pengiriman (ekspedisi, nomor resi, atau nama pengantar) pada aksi `send`: satu baris, opsional. */
  shipmentNoteMax: 200,
  inputLines: 1000,
  tableRows: 1000,
  batchRows: 200,
  /** Maks. baris per berkas di halaman impor (keputusan pemilik 2026-12-28). */
  importRows: 10_000,
  stickerQtyMax: 99,
  /** Maks. pilihan stiker per baris (server `saveBatch`/`act` dan berkas `.qcsn` memakai batas yang sama). */
  picksMax: 20,
  /**
   * Pencarian banyak serial lewat `serials.list` (GET, jadi masuk URL): maks. serial dan maks. panjang teks setelah
   * percent-encode (`listSerialsEncodedMax`, lihat `listSerialsTooLong`). Menjaga URL di bawah ~4 KB (nginx bawaan
   * `large_client_header_buffers 4 8k`); lebih banyak = paginasi/ekspor.
   */
  listSerialsMax: 50,
  listSerialsEncodedMax: 4000,
  /** Maks. gambar yang boleh disisipkan pada satu pesan kejadian (5b; default perancang OQ-11). */
  messageImagesMax: 10,
  /** Riwayat per serial (`serials.history`): bawaan dan maks. kejadian per halaman. */
  historyDefaultLimit: 50,
  historyMaxLimit: 100,
  /** Maks. penerima surel "rusak" (satu daftar global). */
  alertRecipientsMax: 20,
  /**
   * Tautan bertanda tangan ke halaman publik laporan berlaku sampai tanggal (WIB) saat laporan ditutup (waktu SERVER, bukan
   * tanggal kejadian pilihan pengguna) + hari ini; keputusan pemilik 2026-11-23: 60 hari (sebelumnya 30).
   */
  publicLinkDays: 60,
  /** Maks. panjang ringkasan laporan (baris pertama catatan laporan) pada daftar Laporan. */
  reportSummaryMax: 120,
} as const;

/** Batas Laporan Rusak banyak unit (`serial_reports` & `serial_cases` anggota LP). */
export const SERIAL_REPORT_LIMITS = {
  unitsMax: 100,
  reportPhotosMax: 10,
  unitPhotosMax: 5,
  unitNoteMax: 2000,
  removeReasonMax: 500,
} as const;

/** Pilihan tahap/hasil per baris pada dialog bertabel Update Servis massal. */
export const SERVICE_BATCH_STAGES = ['diagnosis', 'repairing', 'done', 'broken'] as const;
export type ServiceBatchStage = (typeof SERVICE_BATCH_STAGES)[number];

/** Nomor unik kasus anak `serial_cases.number` pada LP banyak unit: `<Nomor LP>#<urutan>`. */
export function serialReportUnitNumber(reportNumber: string, seq: number): string {
  return `${reportNumber}#${seq}`;
}

/**
 * Bukti foto QC (bagian 2; rancangan 2026-11-16): maks. foto per entri (Tambah baris / Cek ulang), maks. foto `draft`
 * (belum disimpan) per pengguna, dan umur foto `draft` sebelum disapu penjadwal.
 */
export const SERIAL_PROOF_LIMITS = {
  perEntryMax: 5,
  draftPerUserMax: 150,
  draftSweepDays: 7,
  /** Total ukuran berkas draft per pengguna (byte): 300 MB = 150 x 2 MB. Batas per berkas (10 MB) tidak berubah. */
  draftBytesPerUser: 300 * 1024 * 1024,
  /** Foto `failed` dibuang otomatis (baris, berkas sementara, dengan entri audit sistem) sesudah sekian hari sejak gagal. */
  failedRetentionDays: 14,
} as const;

/** Status foto bukti: `draft` (diunggah, belum disimpan) -> `queued` -> `processing` -> `done` | `failed`. */
export const SERIAL_PROOF_STATES = ['draft', 'queued', 'processing', 'done', 'failed'] as const;
export type SerialProofState = (typeof SERIAL_PROOF_STATES)[number];

/** Aksi pada `serials.act` (spek §5.3). */
export const SERIAL_ACTIONS = [
  'note',
  'recheck',
  'report_failure',
  'send',
  'receive',
  'service_diagnosis',
  'declare_broken',
  'recheck_pass',
  'recheck_fail',
  'apply_stickers',
] as const;
export type SerialAction = (typeof SERIAL_ACTIONS)[number];

const APPLY_STICKERS_CLIENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** `clientId` Tempel stiker massal: UUID huruf kecil 36 karakter (`crypto.randomUUID()`), dibuat sekali per permintaan. */
export function isApplyStickersClientId(value: string): boolean {
  return APPLY_STICKERS_CLIENT_ID.test(value);
}

/** Tahap pada aksi `service_diagnosis`: pilihan status dialog Diagnosis (Rusak memakai aksi `declare_broken`). */
export const SERVICE_DIAGNOSIS_STAGES = ['diagnosis', 'repairing', 'done'] as const;
export type ServiceDiagnosisStage = (typeof SERVICE_DIAGNOSIS_STAGES)[number];

/**
 * Kedaluwarsa tautan bertanda tangan: akhir hari WIB (23:59:59.999, UTC+7) pada `closedOn` (`YYYY-MM-DD`, tanggal WIB
 * laporan ditutup menurut waktu server) + `SERIAL_LIMITS.publicLinkDays` hari, sebagai epoch milidetik. `NaN` bila `closedOn` bukan tanggal sah.
 */
export function reportLinkExpiresAt(closedOn: string): number {
  if (!isIsoDate(closedOn)) return Number.NaN;
  const [year, month, day] = closedOn.split('-').map(Number) as [number, number, number];
  const endOfDayUtc = Date.UTC(
    year,
    month - 1,
    day + SERIAL_LIMITS.publicLinkDays,
    23,
    59,
    59,
    999,
  );
  return endOfDayUtc - WIB_OFFSET_MS;
}

/** Tim pelaku kejadian (`actor_team`): QC atau tim servis. */
export type SerialTeam = 'qc' | 'service';

/**
 * Nomor kasus tidak lolos: `LP/<kode BU>/YYMM-iiii` (keputusan pemilik 2026-11-18; spek serial unik se-sistem §5.5).
 * `period` = `YYMM` bulan WIB hari dibuat (`caseNumberPeriod`); urutan per (BU, bulan), minimal 4 digit (lebih dari
 * 9999 menjadi lebih panjang). Kode BU tak dapat diubah dan berpola `^[A-Z0-9-]+$`. Nomor lama (`LP-YYYYMMDD-NNN`)
 * tetap sah dan tidak dinomori ulang.
 */
export function serialCaseNumber(buCode: string, period: string, sequence: number): string {
  return `LP/${buCode}/${period}-${String(sequence).padStart(4, '0')}`;
}

/** `YYMM` dari tanggal WIB `YYYY-MM-DD` (periode urutan nomor kasus). */
export function caseNumberPeriod(isoDate: string): string {
  return `${isoDate.slice(2, 4)}${isoDate.slice(5, 7)}`;
}

/** Kelompok jenis kejadian untuk tab linimasa (`serials.history` `group`). */
export const SERIAL_HISTORY_GROUPS: {
  checks: readonly SerialEventType[];
  changes: readonly SerialEventType[];
} = {
  checks: ['recorded', 'recheck', 'recheck_pass', 'recheck_fail', 'removed_from_report'],
  changes: ['data_changed', 'stickers_applied', 'inject_updated'],
};

/**
 * Panjang `serials` setelah di-encode untuk URL melebihi batas: karakter non-ASCII/tanda baca membengkak 3-9x.
 * Dihitung KONSERVATIF mengikuti pengirim web (`URLSearchParams`), yang juga meng-encode `! ' ( ) ~` (3 karakter,
 * tidak seperti `encodeURIComponent`) dan spasi/baris baru (3 karakter di sini). Satu sumber untuk server dan web.
 */
export function listSerialsTooLong(text: string): boolean {
  const normalized = text.replace(/\r\n|\r/g, '\n');
  const extra = (normalized.match(/[!'()~]/g) ?? []).length * 2;
  return encodeURIComponent(normalized).length + extra > SERIAL_LIMITS.listSerialsEncodedMax;
}

const MAC_COLON_DASH = /^[0-9A-F]{2}([:-])(?:[0-9A-F]{2}\1){4}[0-9A-F]{2}$/;
const MAC_DOTTED = /^[0-9A-F]{4}\.[0-9A-F]{4}\.[0-9A-F]{4}$/;

/**
 * Bentuk kanonis serial: dipangkas dan huruf besar; alamat MAC lengkap (pemisah seragam `:` atau `-`, atau
 * format titik 4-4-4) kehilangan pemisahnya. Selain itu tidak diubah.
 */
export function normalizeSerial(raw: string): string {
  const upper = raw.trim().toUpperCase();
  if (MAC_COLON_DASH.test(upper)) return upper.replace(/[:-]/g, '');
  if (MAC_DOTTED.test(upper)) return upper.replace(/\./g, '');
  return upper;
}

export function serialProblem(normalized: string): 'empty' | 'too_long' | 'control_chars' | null {
  if (normalized === '') return 'empty';
  if (hasControlChars(normalized)) return 'control_chars';
  if ([...normalized].length > SERIAL_LIMITS.serialMax) return 'too_long';
  return null;
}

export interface SplitResult {
  serials: string[];
  duplicates: number;
  rejected: string[];
  truncated: boolean;
}

/** Memecah teks per baris menjadi serial ternormalisasi (urutan pertama dipertahankan), dipotong di `max`. */
export function splitSerialInput(
  text: string,
  max: number = SERIAL_LIMITS.inputLines,
): SplitResult {
  const serials: string[] = [];
  const seen = new Set<string>();
  const rejected: string[] = [];
  let duplicates = 0;
  let truncated = false;
  for (const line of text.split(/\r\n|\r|\n/)) {
    const normalized = normalizeSerial(line);
    if (normalized === '') continue;
    if (serialProblem(normalized) !== null) {
      rejected.push(line.trim());
      continue;
    }
    if (seen.has(normalized)) {
      duplicates++;
      continue;
    }
    if (serials.length >= max) {
      truncated = true;
      continue;
    }
    seen.add(normalized);
    serials.push(normalized);
  }
  return { serials, duplicates, rejected, truncated };
}

/** Serial pair: satu unit maksimal memuat dua nomor serial setara (slot 1 dan 2). */
export const SERIAL_PER_UNIT_MAX = 2;

/** Cara scan mengisi slot: `pairwise` = A1, B1, A2, B2; `columns` = semua SN 1 lalu semua SN 2. */
export type SerialPairMode = 'pairwise' | 'columns';

/** Mode Catat Serial: `new` menolak serial yang sudah tercatat, `recheck` menjadikannya cek ulang. */
export type SerialRecordMode = 'new' | 'recheck';
/** Panjang maks. bukti pencatat pada baris (`recorder`). */
export const SERIAL_RECORDER_TOKEN_MAX = 300;
/** Penolakan server pada mode `new`; web memakai teks yang sama untuk membuang tanda basi saat mode diganti. */
export const SERIAL_ALREADY_RECORDED_MESSAGE =
  'Serial Number sudah tercatat. Pakai mode Cek Ulang bila ingin mengeceknya lagi.';

/** Satu unit hasil pemecahan tempelan; `explicit` = berasal dari baris dua sel (unit lengkap sekali masuk). */
export interface PairUnit {
  serial: string;
  serial2?: string;
  explicit: boolean;
}

export type PairRejectReason = 'too_many_cells' | 'same_serial' | 'invalid';

export interface PairSplitResult {
  units: PairUnit[];
  duplicates: number;
  rejected: { line: string; reason: PairRejectReason }[];
  warnings: 'two_columns_not_pair'[];
  truncated: boolean;
}

function pairCell(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return normalizeSerial(trimmed.slice(1, -1));
  }
  return normalizeSerial(trimmed);
}

/**
 * Memecah teks tempelan (mis. dari Excel: sel dipisah TAB, baris dipisah baris baru) menjadi unit. Baris dua sel =
 * satu unit lengkap pada item pair (`serialCount` 2); baris satu sel = satu unit tidak eksplisit (slot diisi menurut
 * mode scan). Baris bermasalah (lebih dari dua sel, dua sel sama, sel kosong di tengah, nomor tak sah) ditolak UTUH.
 * Untuk item bukan pair, baris dua sel menjadi dua unit terpisah dengan peringatan. Duplikat terhadap nomor yang sudah
 * lolos di tempelan yang sama membuang seluruh baris. `splitSerialInput` tidak berubah.
 */
export function splitSerialPairInput(
  text: string,
  serialCount: 1 | 2,
  max: number = SERIAL_LIMITS.inputLines,
): PairSplitResult {
  const units: PairUnit[] = [];
  const seen = new Set<string>();
  const rejected: PairSplitResult['rejected'] = [];
  const warnings: PairSplitResult['warnings'] = [];
  let duplicates = 0;
  let truncated = false;
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (line.trim() === '') continue;
    const cells = line.split('\t').map(pairCell);
    while (cells.length > 0 && cells[cells.length - 1] === '') cells.pop();
    if (cells.length === 0) continue;
    const reject = (reason: PairRejectReason) => rejected.push({ line: line.trim(), reason });
    if (cells.some((cell) => serialProblem(cell) !== null)) {
      reject('invalid');
      continue;
    }
    if (cells.length > SERIAL_PER_UNIT_MAX) {
      reject('too_many_cells');
      continue;
    }
    const [first, second] = cells as [string, string | undefined];
    if (second === undefined) {
      if (seen.has(first)) {
        duplicates++;
        continue;
      }
      if (units.length >= max) {
        truncated = true;
        continue;
      }
      seen.add(first);
      units.push({ serial: first, explicit: false });
      continue;
    }
    if (serialCount === 1) {
      if (!warnings.includes('two_columns_not_pair')) warnings.push('two_columns_not_pair');
      for (const cell of [first, second]) {
        if (seen.has(cell)) {
          duplicates++;
          continue;
        }
        if (units.length >= max) {
          truncated = true;
          continue;
        }
        seen.add(cell);
        units.push({ serial: cell, explicit: false });
      }
      continue;
    }
    if (first === second) {
      reject('same_serial');
      continue;
    }
    if (seen.has(first) || seen.has(second)) {
      duplicates++;
      continue;
    }
    if (units.length >= max) {
      truncated = true;
      continue;
    }
    seen.add(first);
    seen.add(second);
    units.push({ serial: first, serial2: second, explicit: true });
  }
  return { units, duplicates, rejected, warnings, truncated };
}

/** Nomor tak kosong sebuah unit, urut slot. */
export function serialsOf(unit: { serial: string; serial2?: string | null }): string[] {
  const out: string[] = [];
  if (unit.serial !== '') out.push(unit.serial);
  if (unit.serial2 !== undefined && unit.serial2 !== null && unit.serial2 !== '') {
    out.push(unit.serial2);
  }
  return out;
}

/**
 * Slot kosong berikutnya untuk scan item pair menurut mode. `null` = tak ada slot kosong yang berlaku (semua baris
 * lengkap, atau pada `columns` fase 1 semua SN 1 terisi): pemanggil menambah baris baru atau berganti fase.
 */
export function nextPairSlot(
  rows: readonly { serial: string; serial2?: string }[],
  mode: SerialPairMode,
  columnPhase: 1 | 2,
): { row: number; slot: 1 | 2 } | null {
  for (let row = 0; row < rows.length; row++) {
    const item = rows[row] as { serial: string; serial2?: string };
    if (mode === 'pairwise') {
      if (item.serial === '') return { row, slot: 1 };
      if (item.serial2 === undefined || item.serial2 === '') return { row, slot: 2 };
    } else if (columnPhase === 1) {
      if (item.serial === '') return { row, slot: 1 };
    } else if (item.serial2 === undefined || item.serial2 === '') {
      return { row, slot: 2 };
    }
  }
  return null;
}

export const INVALID_DATE_RANGE_MESSAGE = 'Tanggal awal tidak boleh setelah tanggal akhir';

/** `YYYY-MM-DD` yang merupakan tanggal kalender sah. */
export function isIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/**
 * Nama pelaku yang aman ditampilkan di surel dan halaman publik (tanpa alamat surel pengguna, rancangan §4.7/§4.8):
 * akun tanpa nama tersimpan tercatat dengan alamat surelnya sebagai nama, jadi nilai yang memuat "@" diganti bagian
 * lokal sebelum "@". Nama kosong (atau bagian lokal kosong) menjadi "Admin".
 */
export function publicActorName(name: string): string {
  const trimmed = name.trim();
  const shown = trimmed.includes('@') ? (trimmed.split('@')[0] ?? '').trim() : trimmed;
  return shown === '' ? 'Admin' : shown;
}

/**
 * Jumlah foto bukti minimum yang wajib dipasang pada baris Catat Serial untuk item ini (spek 2026-11-18 §6.1):
 * 0 bila item tidak wajib foto, selain itu `proofMin` item.
 */
export function proofMinimumOf(item: { proofRequired: boolean; proofMin: number }): number {
  return item.proofRequired ? item.proofMin : 0;
}

/**
 * BU yang boleh dipilih pada cek ulang lolos (spek serial unik se-sistem §1 butir 4): BU tulis pengguna yang sama
 * dengan BU saat ini atau BU yang belum pernah terlibat pada serial itu. BU yang pernah dilewati dan sudah
 * ditinggalkan (A lalu B: A) tidak boleh. Urutan `writableBuIds` dipertahankan, duplikat dibuang.
 */
export function recheckBuCandidates(input: {
  currentBuId: string;
  involvedBuIds: readonly string[];
  writableBuIds: readonly string[];
}): string[] {
  const involved = new Set(input.involvedBuIds);
  const out: string[] = [];
  for (const buId of input.writableBuIds) {
    if (out.includes(buId)) continue;
    if (buId === input.currentBuId || !involved.has(buId)) out.push(buId);
  }
  return out;
}

/** Hasil inject Country Lock terakhir satu perangkat, disimpan di `data.inject` kejadian `recorded`/`recheck`. */
export interface SerialInject {
  outcome: 'success' | 'failed' | 'cancelled';
  /** Waktu hasil diterima (ISO UTC). */
  at: string;
  model: string;
  /** Negara yang terbaca dari perangkat; '' = tidak terbaca. */
  country: string;
  firmware: string;
  /** Port router jump; '' = tidak diketahui (mode Multi). */
  interface: string;
}

const INJECT_TEXT_MAX = 100;

/** Bentuk yang tak sah = `null`; kunci asing dibuang. Dipakai server, draft, dan riwayat. */
export function readSerialInject(value: unknown): SerialInject | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { outcome, at, ...rest } = value as Record<string, unknown>;
  if (outcome !== 'success' && outcome !== 'failed' && outcome !== 'cancelled') return null;
  if (typeof at !== 'string' || at.length > 40 || Number.isNaN(Date.parse(at))) return null;
  const { model, country, firmware, interface: port } = rest;
  const valid = (entry: unknown): entry is string =>
    typeof entry === 'string' &&
    entry.length <= INJECT_TEXT_MAX &&
    !hasControlChars(entry) &&
    !hasBidiControls(entry);
  if (!valid(model) || !valid(country) || !valid(firmware) || !valid(port)) return null;
  return { outcome, at, model, country, firmware, interface: port };
}

/** Memotong nilai dari perangkat agar selalu lolos `readSerialInject`. */
export function injectText(value: string): string {
  return [...value]
    .filter((char) => !hasControlChars(char) && !hasBidiControls(char))
    .join('')
    .slice(0, INJECT_TEXT_MAX);
}
