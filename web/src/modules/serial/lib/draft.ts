import { formatBuLabel } from '@shared/business-units';
import type {
  MeDto,
  SerialExistingDto,
  SerialItemQcFormDto,
  SerialRowInput,
  SerialRowResult,
} from '@shared/contract';
import type { QcsnRow } from '@shared/serial-file';
import {
  nextPairSlot,
  normalizeSerial,
  SERIAL_LIMITS,
  type SerialInject,
  type SerialPairMode,
  type SerialRecordMode,
  type SerialStatus,
  serialsOf,
  splitSerialInput,
  splitSerialPairInput,
} from '@shared/serials';
import { newUuid } from '@/lib/uuid';
import type { ProofPhotoRef } from './proof-source';
import { applyRowVerdict, rowVerdict, type StagingQcForm, toRowQcForm } from './qc-form';
import type { DraftProofUploads } from './use-draft-proof-uploads';

/** Pesan bila draft sudah memuat `SERIAL_LIMITS.tableRows` baris (jalur item wajib foto menolak dari awal). */
export const DRAFT_FULL_NOTE = `Draft sudah penuh (maks. ${SERIAL_LIMITS.tableRows} baris). Simpan dulu atau hapus beberapa baris sebelum menambah serial.`;

export interface StagingSticker {
  stickerId: string;
  name: string;
  qty: number;
}

/** Pesan baris Cek ulang yang serialnya sedang punya laporan aktif (tidak dapat disimpan dari Catat). */
export const EXISTING_OPEN_CASE_MESSAGE =
  'Serial ini sedang ada laporan aktif; selesaikan lewat halaman laporannya.';
/** Pesan baris Cek ulang yang unitnya sudah dinyatakan Rusak (tidak dapat disimpan dari Catat). */
export const EXISTING_BROKEN_MESSAGE = 'Unit ini sudah dinyatakan rusak.';

/** Akun yang masuk saat baris draft desktop dibuat beserta bukti dari `auth.me` (izin simpan baris itu). */
export interface RowRecorder {
  name: string;
  email: string;
  proof: string;
}

/** Baris dibuat akun lain: izinnya dinilai server dengan bukti pencatat, bukan dengan hak akun yang sekarang masuk. */
export function isForeignRow(
  row: Pick<StagingRow, 'recorder'>,
  ownEmail: string | undefined,
): boolean {
  return !!row.recorder && row.recorder.email !== ownEmail;
}

/** Serial sudah tercatat di BU lain: menyimpan baris ini memindahkannya ke BU baris. */
export function movesBu(row: Pick<StagingRow, 'existing' | 'buId'>): boolean {
  return row.existing !== undefined && row.buId !== '' && row.buId !== row.existing.buId;
}

/** Baris yang menulis ke unit yang sudah tercatat (Cek ulang, atau Catat Baru yang memindahkan BU). */
export function writesExisting(row: Pick<StagingRow, 'existing' | 'mode' | 'buId'>): boolean {
  return row.existing !== undefined && (row.mode === 'recheck' || movesBu(row));
}

/** Cek ulang yang laporannya dibuka atas unit di tempatnya; lintas BU dikirim sebagai unit baru di BU baris. */
export function reportsAsExisting(row: Pick<StagingRow, 'existing' | 'mode' | 'buId'>): boolean {
  return row.mode === 'recheck' && row.existing !== undefined && !movesBu(row);
}

/**
 * Serial yang sudah tercatat (hasil `serials.lookupMany`): baris draft-nya menjadi baris Cek ulang. Hanya info yang
 * diungkap server lintas BU (item, BU saat ini, status) dan pilihan BU target; bukan kebenaran akhir (server menilai
 * ulang saat Simpan).
 */
export interface StagingExisting {
  id: string;
  itemId: string;
  itemLabel: string;
  /** BU saat ini serial itu. */
  buId: string;
  buCode: string;
  /** Nama BU (opsional: draf lama tidak memilikinya); bersama `buCode` membentuk label `<kode> - <nama>`. */
  buName?: string | undefined;
  status: SerialStatus;
  hasOpenCase: boolean;
  /** Tanggal uji dan Sample tersimpan (hanya bila diungkap server); pembanding peringatan baris Cek ulang. */
  testDate?: string | undefined;
  sample?: boolean | undefined;
  /** BU yang boleh dipilih pengguna sebagai BU target cek ulang. */
  recheckBuIds: string[];
  /** Minimum foto bukti item (0 = tidak wajib foto). */
  proofMin: number;
  /** Lokasi unit saat ini, kejadian terbaru, dan pelakunya (hanya bila server mengungkapkannya; peringatan scan ulang). */
  unitLocationId?: string | undefined;
  lastEventAt?: string | undefined;
  lastActorName?: string | undefined;
  /**
   * Semua nomor unit itu (ternormalisasi), bila unit berpasangan. Dipakai agar nomor pasangan yang dipindai belakangan
   * terhitung duplikat (bukan baris Cek ulang kedua untuk unit yang sama). Metadata: tak membuat Simpan dibatalkan.
   */
  serials?: string[] | undefined;
  /**
   * Hasil Form QC terbaru serial ini (nilai awal cek ulang: versi, jawaban, isian versi itu, verdict). Hanya ada bila
   * server mengungkapkannya dan unit pernah punya hasil form. Metadata: tak membuat Simpan dibatalkan.
   */
  qcResult?: SerialExistingDto['qcResult'] | undefined;
  /**
   * Definisi Form QC aktif terbaru milik Tipe serial ini dari `serials.lookupMany` (cadangan bagi item nonaktif atau
   * di luar BU pengguna yang tidak kembali dari `serials.itemOptions`). Metadata: tak membuat Simpan dibatalkan.
   */
  qcForm?: SerialItemQcFormDto | undefined;
}

export interface StagingRow {
  clientId: string;
  /** Pencatat baris (hanya draft desktop); `null` = dibuat tanpa akun masuk; tiada = tidak pernah dicap. */
  recorder?: RowRecorder | null;
  serial: string;
  /** Mode Catat saat baris ditambahkan (tiada = `new`); menentukan perlakuan serial yang sudah tercatat. */
  mode?: SerialRecordMode;
  /** Nomor ke-2 unit berpasangan (item `serialCount` 2); kosong/tidak ada = belum diisi atau item bernomor satu. */
  serial2?: string;
  /** Jumlah nomor per unit item baris ini (2 = berpasangan); draf lama tanpa nilai = 1 (server tetap menegakkan). */
  serialCount?: 1 | 2;
  itemId: string;
  itemLabel: string;
  buId: string;
  buLabel: string;
  testDate: string;
  locationId: string;
  locationLabel: string;
  sample: boolean;
  note: string;
  /** Waktu baris ditambahkan (ISO); ikut ke berkas `.qcsn`. */
  capturedAt: string;
  source: 'manual' | 'countrylock';
  /** Hasil inject Country Lock terakhir perangkat ini; ikut disimpan ke riwayat Serial Number. */
  inject?: SerialInject;
  /** Percobaan inject yang terakhir menentukan Item/BU/lokasi baris; peristiwa yang lebih lama tidak boleh menimpanya. */
  injectTarget?: { id: string; at: string };
  /** `null` = bawaan semua stiker yang berlaku; diisi klien saat opsi stiker dimuat. */
  stickers: StagingSticker[] | null;
  /**
   * Minimum foto bukti item baris ini (0 atau tidak ada = item tidak wajib foto). Diisi dari opsi item saat baris
   * dibuat atau item diganti; draft lama tanpa nilai ini berarti 0 (server tetap menegakkan aturan saat Simpan).
   */
  proofMin?: number;
  /**
   * Data tersimpan bila serial ini sudah tercatat. Isian baris TIDAK ditimpa: pada baris `recheck` nilai baris menimpa
   * data tersimpan saat Simpan (BU dibatasi `recheckBuIds`); baris `new` dilewati sebagai duplikat.
   */
  existing?: StagingExisting;
  /** Foto bukti QC yang sudah diunggah (`draft` di server); hanya id yang dikirim saat Simpan. Tidak ikut `.qcsn`. */
  proofPhotos: ProofPhotoRef[];
  /**
   * Hasil Form QC (Tipe berform): jawaban, versi form saat diisi, dan hasil Lolos/Tidak lolos. Draf lama tanpa field ini =
   * baris biasa. Ikut dikirim `saveBatch`; baris "Tidak lolos" memicu dialog laporan rusak saat Simpan semua.
   */
  qcForm?: StagingQcForm;
  /**
   * Hasil baris TANPA Form QC (tombol Lolos/Tidak lolos); tiada = Lolos. Baris berform memakai `qcForm.verdict`.
   * "Tidak lolos" memicu laporan rusak saat Simpan dan wajib `failNote`.
   */
  verdict?: 'pass' | 'fail';
  /** Catatan "Tidak lolos" baris tanpa Form QC. */
  failNote?: string;
  /**
   * Form QC berubah sejak berkas `.qcsn` diekspor (versi berbeda atau form diganti/dilepas): baris menahan Simpan
   * semua sampai pengguna membuka dan mengonfirmasi ulang isian formnya.
   */
  needsFormRefill?: boolean;
  /**
   * Tipe baris ini mewajibkan Form QC (diketahui saat impor `.qcsn`, Ubah massal, atau penyegaran item). Baris tanpa
   * `qcForm` ditandai "Form belum diisi" dan menahan Simpan semua.
   */
  qcFormRequired?: boolean;
  /**
   * Baris ini sedang dikirim saat galat tak pasti (jaringan, 5xx): server mungkin sudah menyimpannya. Di mode Catat Baru
   * baris tidak ditanyakan "sudah tercatat?" supaya dikirim ulang apa adanya dan dikenali server lewat `clientId`.
   */
  attempted?: true;
  /** `sendKeyOf` isi yang terkirim saat server mungkin menyimpannya; beda saat Simpan = baris sudah disunting. */
  sentKey?: string;
  /**
   * Baris dilepas dari kiriman yang mungkin sudah disimpan server (`recheck`: cek ulang; `new`: Catat Baru berstiker).
   * Cek ulang berikutnya mencatat lagi dan memotong stok lagi, jadi Simpan meminta konfirmasi.
   */
  maybeSaved?: 'new' | 'recheck';
  /** Nomor unit milik `maybeSaved`. */
  maybeSavedUnit?: string[];
  result?: 'duplicate' | 'invalid' | 'error';
  message?: string;
  selected: boolean;
  /** Rujukan hasil impor yang tidak ditemukan; wajib dipilih ulang sebelum simpan. */
  unresolved?: ('item' | 'location' | 'stickers')[];
}

/** Perubahan tabel draft, dihitung atas daftar TERBARU (bukan salinan render yang bisa sudah basi). */
export type RowsUpdate = (current: StagingRow[]) => StagingRow[];

/** `row` = keadaan terkini; `mayDiffer` = server mungkin menyimpan isi yang lain. */
export interface SavedRow {
  row: StagingRow;
  mayDiffer: boolean;
}

/**
 * Draft yang dimiliki pemanggil (mode terkontrol `RecordPage`): tabel dan penyimpanannya diatur dari luar, mis. draft
 * SQLite di aplikasi desktop. Tanpa ini `RecordPage` memakai state sendiri dan `localStorage` per pengguna.
 */
export interface DraftControl {
  rows: StagingRow[];
  /**
   * Mengganti tabel (pemanggil menyimpannya). Bentuk fungsi dijalankan sinkron atas daftar terbaru: wajib dipakai oleh
   * penulis yang berangkat dari daftar lama (jawaban async, hasil unggahan), agar baris hasil inject tak tertimpa.
   */
  replace(next: StagingRow[] | RowsUpdate): void;
  /** Baris yang baru tersimpan di server (bukan yang dihapus operator); dipanggil sesudah dibuang dari tabel. */
  saved?(rows: SavedRow[]): void;
  /** Antrean foto bukti milik pemilik draft; tiada = halaman memakai antreannya sendiri. */
  proof?: DraftProofUploads | undefined;
  /** Penyimpanan terakhir gagal: peringatan "Draft tidak tersimpan otomatis" tampil. */
  saveFailed?: boolean;
}

/** Nilai bawaan "rombongan" yang dipakai baris-baris baru. */
export interface Defaults {
  /** Mode Catat saat ini; disalin ke tiap baris (tiada = `new`). */
  mode?: SerialRecordMode;
  itemId: string;
  itemLabel: string;
  buId: string;
  buLabel: string;
  testDate: string;
  locationId: string;
  locationLabel: string;
  sample: boolean;
  note: string;
  /** Pilihan stiker bawaan; `null`/tidak ada = semua yang berlaku (diselesaikan saat simpan). Disalin ke tiap baris. */
  stickers?: StagingSticker[] | null;
  /** Minimum foto bukti item bawaan (0/tidak ada = tidak wajib); disalin ke tiap baris. */
  proofMin?: number;
  /** Jumlah nomor per unit item bawaan (1 atau 2); tidak ada = 1. */
  serialCount?: 1 | 2;
}

/** Label field Default yang masih kosong (menurut urutan form); kosong = Default siap dipakai untuk scan. */
export function missingDefaults(d: {
  itemId: string;
  buId: string;
  locationId: string;
  testDate: string;
}): string[] {
  const missing: string[] = [];
  if (d.locationId === '') missing.push('Lokasi');
  if (d.testDate === '') missing.push('Tanggal uji');
  if (d.itemId === '') missing.push('Tipe');
  if (d.buId === '') missing.push('Business Unit');
  return missing;
}

export interface AddReport {
  added: number;
  duplicates: number;
  rejected: string[];
  truncated: boolean;
}

export type BulkPatch = Partial<
  Pick<
    StagingRow,
    | 'itemId'
    | 'itemLabel'
    | 'buId'
    | 'buLabel'
    | 'testDate'
    | 'locationId'
    | 'locationLabel'
    | 'sample'
    | 'note'
    | 'proofMin'
    | 'serialCount'
    | 'qcFormRequired'
  >
> & {
  /** Hasil massal (Lolos/Tidak lolos); `failNote` wajib bila `fail`. Baris berform memakai Form QC-nya (verdict disinkronkan). */
  verdict?: 'pass' | 'fail';
  failNote?: string;
};

/** Semua nomor (slot 1 dan 2, ternormalisasi) yang sudah ada di tabel. */
export function allNumbers(rows: readonly StagingRow[]): Set<string> {
  const numbers = new Set<string>();
  for (const row of rows) {
    for (const number of serialsOf(row)) numbers.add(normalizeSerial(number));
    // Baris Cek ulang memegang unit yang punya nomor lain (pasangan): nomor itu juga sudah "ada" di tabel.
    for (const number of row.existing?.serials ?? []) numbers.add(normalizeSerial(number));
  }
  return numbers;
}

/**
 * Menambah baris dari teks (satu serial per baris; tempelan atau isi QR yang memuat banyak serial dipecah pada baris
 * baru). Serial yang sudah ada di tabel (bentuk ternormalisasi, termasuk varian MAC) dilewati dan dihitung sebagai
 * duplikat; tabel dibatasi `SERIAL_LIMITS.tableRows`.
 */
export function addSerials(
  rows: readonly StagingRow[],
  text: string,
  defaults: Defaults,
  newId: () => string,
  nowIso: () => string,
): { rows: StagingRow[]; report: AddReport } {
  const split = splitSerialInput(text);
  const existing = allNumbers(rows);
  const next = [...rows];
  let duplicates = split.duplicates;
  let truncated = split.truncated;
  let added = 0;
  for (const serial of split.serials) {
    if (existing.has(serial)) {
      duplicates++;
      continue;
    }
    if (next.length >= SERIAL_LIMITS.tableRows) {
      truncated = true;
      continue;
    }
    existing.add(serial);
    next.push({
      clientId: newId(),
      serial,
      mode: defaults.mode ?? 'new',
      itemId: defaults.itemId,
      itemLabel: defaults.itemLabel,
      buId: defaults.buId,
      buLabel: defaults.buLabel,
      testDate: defaults.testDate,
      locationId: defaults.locationId,
      locationLabel: defaults.locationLabel,
      sample: defaults.sample,
      note: defaults.note,
      capturedAt: nowIso(),
      source: 'manual',
      stickers: defaults.stickers ? defaults.stickers.map((sticker) => ({ ...sticker })) : null,
      ...(defaults.proofMin ? { proofMin: defaults.proofMin } : {}),
      proofPhotos: [],
      selected: false,
    });
    added++;
  }
  return { rows: next, report: { added, duplicates, rejected: split.rejected, truncated } };
}

/**
 * Baris dan slot yang diisi scan tunggal berikutnya pada item pair `itemId` menurut mode (sama dengan yang dipakai
 * `addSerialsPair`); `null` = tak ada slot kosong yang berlaku (baris baru ditambahkan, atau fase kolom berganti).
 * Hanya baris pair biasa (bukan Cek ulang) dengan item yang sama yang menjadi sasaran.
 */
export function pairSlotTarget(
  rows: readonly StagingRow[],
  itemId: string,
  mode: SerialPairMode,
  columnPhase: 1 | 2,
): { index: number; slot: 1 | 2 } | null {
  const targets = rows
    .map((row, index) => ({ row, index }))
    .filter(
      ({ row }) => row.serialCount === 2 && row.existing === undefined && row.itemId === itemId,
    );
  const slot = nextPairSlot(
    targets.map(({ row }) => ({ serial: row.serial, serial2: row.serial2 ?? '' })),
    mode,
    columnPhase,
  );
  const target = slot === null ? undefined : targets[slot.row];
  return slot === null || !target ? null : { index: target.index, slot: slot.slot };
}

const TWO_COLUMNS_WARNING =
  'Baris dua kolom diperlakukan sebagai dua serial terpisah karena tipe ini tidak berpasangan.';
const NO_SLOT_MESSAGE = 'Semua baris sudah terisi nomor ke-2';

/** Baris baru dari satu unit hasil pemecahan, dengan bawaan rombongan. */
function newRow(
  defaults: Defaults,
  unit: { serial: string; serial2?: string },
  newId: () => string,
  nowIso: () => string,
  serialCount: 1 | 2,
): StagingRow {
  return {
    clientId: newId(),
    serial: unit.serial,
    mode: defaults.mode ?? 'new',
    ...(unit.serial2 === undefined ? {} : { serial2: unit.serial2 }),
    ...(serialCount === 2 ? { serialCount: 2 as const } : {}),
    itemId: defaults.itemId,
    itemLabel: defaults.itemLabel,
    buId: defaults.buId,
    buLabel: defaults.buLabel,
    testDate: defaults.testDate,
    locationId: defaults.locationId,
    locationLabel: defaults.locationLabel,
    sample: defaults.sample,
    note: defaults.note,
    capturedAt: nowIso(),
    source: 'manual',
    stickers: defaults.stickers ? defaults.stickers.map((sticker) => ({ ...sticker })) : null,
    ...(defaults.proofMin ? { proofMin: defaults.proofMin } : {}),
    proofPhotos: [],
    selected: false,
  };
}

/**
 * Seperti `addSerials` tetapi sadar unit berpasangan. Item bukan pair (`serialCount` 1) memakai jalur lama (baris dua
 * sel = dua serial terpisah + peringatan). Item pair: baris dua sel = satu unit lengkap; baris satu sel mengisi slot
 * kosong berikutnya menurut mode (`nextPairSlot`: berpasangan = SN 1 lalu SN 2 per baris, per kolom = semua SN 1 dulu
 * lalu SN 2 setelah fase 2 dimulai). Duplikat dicek terhadap SEMUA nomor di tabel; baris dua sel yang salah satu
 * nomornya sudah ada ditolak utuh.
 */
export function addSerialsPair(
  rows: readonly StagingRow[],
  text: string,
  defaults: Defaults,
  serialCount: 1 | 2,
  mode: SerialPairMode,
  columnPhase: 1 | 2,
  newId: () => string,
  nowIso: () => string,
): { rows: StagingRow[]; report: AddReport & { warnings: string[] } } {
  if (serialCount === 1) {
    // Tab bukan pemisah `splitSerialInput`: pecahkan dulu per sel supaya baris dua sel menjadi dua serial terpisah.
    const split = splitSerialPairInput(text, 1);
    const out = addSerials(
      rows,
      split.units.map((unit) => unit.serial).join('\n'),
      defaults,
      newId,
      nowIso,
    );
    return {
      rows: out.rows,
      report: {
        ...out.report,
        duplicates: out.report.duplicates + split.duplicates,
        rejected: [...split.rejected.map((entry) => entry.line), ...out.report.rejected],
        truncated: out.report.truncated || split.truncated,
        warnings: split.warnings.map(() => TWO_COLUMNS_WARNING),
      },
    };
  }
  const split = splitSerialPairInput(text, 2);
  const known = allNumbers(rows);
  const next = [...rows];
  let duplicates = split.duplicates;
  let truncated = split.truncated;
  let added = 0;
  const rejected = split.rejected.map((entry) => entry.line);
  for (const unit of split.units) {
    const numbers = serialsOf(unit);
    if (numbers.some((number) => known.has(number))) {
      duplicates++;
      continue;
    }
    if (unit.explicit) {
      if (next.length >= SERIAL_LIMITS.tableRows) {
        truncated = true;
        continue;
      }
      for (const number of numbers) known.add(number);
      next.push(newRow(defaults, unit, newId, nowIso, 2));
      added++;
      continue;
    }
    // Satu sel: isi slot kosong berikutnya. Hanya baris pair biasa (bukan Cek ulang) yang menjadi sasaran.
    const target = pairSlotTarget(next, defaults.itemId, mode, columnPhase);
    if (target === null && mode === 'columns' && columnPhase === 2) {
      rejected.push(`${unit.serial} (${NO_SLOT_MESSAGE})`);
      continue;
    }
    if (target !== null) {
      const current = next[target.index] as StagingRow;
      known.add(unit.serial);
      next[target.index] = {
        ...current,
        ...(target.slot === 1 ? { serial: unit.serial } : { serial2: unit.serial }),
      };
      added++;
      continue;
    }
    if (next.length >= SERIAL_LIMITS.tableRows) {
      truncated = true;
      continue;
    }
    known.add(unit.serial);
    next.push(newRow(defaults, { serial: unit.serial }, newId, nowIso, 2));
    added++;
  }
  return {
    rows: next,
    report: { added, duplicates, rejected, truncated, warnings: [] },
  };
}

/**
 * Banyak baris pair yang nomor ke-2-nya belum diisi (Simpan tertahan). `serialCount` = bawaan bila baris tak membawa
 * nilainya sendiri; baris Cek ulang tidak dihitung (unit sudah tercatat lengkap).
 */
export function incompleteCount(rows: readonly StagingRow[], serialCount: 1 | 2 = 1): number {
  return rows.filter((row) => isIncomplete(row, serialCount)).length;
}

/** Unit tercatat sudah punya dua nomor. */
export function unitHasTwo(existing: StagingExisting | undefined): boolean {
  return (existing?.serials?.length ?? 0) > 1;
}

/** Menulis ke unit tercatat bernomor satu sambil memindahnya ke Item pair: SN 2 wajib diisi (keputusan pemilik 2026-12-28). */
export function completesPair(row: StagingRow): boolean {
  return (
    writesExisting(row) &&
    !unitHasTwo(row.existing) &&
    row.serialCount === 2 &&
    row.itemId !== row.existing?.itemId
  );
}

/** Baris pair yang belum punya nomor ke-2 (unit tercatat hanya dihitung bila `completesPair`). */
export function isIncomplete(row: StagingRow, serialCount: 1 | 2 = 1): boolean {
  if (row.existing !== undefined && !completesPair(row)) return false;
  const count = row.serialCount ?? serialCount;
  return count === 2 && (row.serial2 ?? '') === '';
}

/**
 * Banyak baris terpilih yang nomor ke-2-nya terisi (baris Cek ulang tidak dihitung: item mereka tak diganti massal).
 * Dipakai bersama `losesSerial2(patch)` untuk memutuskan perlu tidaknya konfirmasi; 0 = tak ada yang perlu dikonfirmasi.
 */
export function serial2HolderCount(rows: readonly StagingRow[], ids: ReadonlySet<string>): number {
  return rows.filter(
    (row) =>
      ids.has(row.clientId) &&
      (row.existing === undefined || (writesExisting(row) && !unitHasTwo(row.existing))) &&
      (row.serial2 ?? '') !== '',
  ).length;
}

/** Apakah `patch` mengganti Item ke item bernomor satu (SN 2 baris pair akan hilang). Satu definisi untuk dialog dan `applyBulk`. */
export function losesSerial2(patch: BulkPatch): boolean {
  return patch.itemId !== undefined && patch.serialCount !== 2;
}

/** Mengubah baris terpilih saja; mengganti item atau BU mengosongkan pilihan stiker (`null`, dimuat ulang). */
export function applyBulk(
  rows: readonly StagingRow[],
  ids: ReadonlySet<string>,
  patch: BulkPatch,
): StagingRow[] {
  const { verdict: patchVerdict, failNote: patchFailNote, ...fieldPatch } = patch;
  return rows.map((row) => {
    if (!ids.has(row.clientId)) return row;
    const effective: BulkPatch = fieldPatch;
    // Item bernomor satu: nomor ke-2 baris dikosongkan (pemanggil sudah meminta konfirmasi; keputusan 2026-12-14). Baris
    // Cek ulang atas unit dua nomor dikecualikan: nomor unitnya dari catatan.
    const dropSerial2 =
      !(writesExisting(row) && unitHasTwo(row.existing)) && losesSerial2(effective);
    // Item/BU yang sama dipilih ulang bukan perubahan, kecuali untuk melunasi pilihan stiker yang belum jelas.
    const resetStickers =
      (effective.itemId !== undefined && effective.itemId !== row.itemId) ||
      (effective.buId !== undefined && effective.buId !== row.buId) ||
      ((effective.itemId !== undefined || effective.buId !== undefined) &&
        row.unresolved?.includes('stickers') === true);
    const unresolved = row.unresolved?.filter(
      (key) =>
        !(
          (key === 'item' && effective.itemId !== undefined) ||
          (key === 'location' && effective.locationId !== undefined) ||
          (key === 'stickers' && resetStickers)
        ),
    );
    const {
      unresolved: _drop,
      serial2: oldSerial2,
      qcForm: oldQcForm,
      needsFormRefill: oldNeedsFormRefill,
      qcFormRequired: oldQcFormRequired,
      verdict: oldVerdict,
      failNote: oldFailNote,
      ...withoutSerial2
    } = row;
    // Hasil form milik Tipe lamanya: Tipe diganti = hasil & tanda isi-ulang dibuang (jawaban tak berlaku bagi form lain).
    const itemChanged = effective.itemId !== undefined && effective.itemId !== row.itemId;
    const keptQcForm = oldQcForm !== undefined && !itemChanged ? { qcForm: oldQcForm } : {};
    const keptRefill =
      oldNeedsFormRefill === true && !itemChanged ? { needsFormRefill: true as const } : {};
    const nextRequired =
      effective.itemId !== undefined
        ? effective.qcFormRequired === true
        : oldQcFormRequired === true;
    const { qcFormRequired: _effReq, ...effectiveRest } = effective;
    const keptVerdict =
      oldVerdict !== undefined && !itemChanged
        ? { verdict: oldVerdict, ...(oldFailNote !== undefined ? { failNote: oldFailNote } : {}) }
        : {};
    const rest =
      dropSerial2 || oldSerial2 === undefined
        ? { ...withoutSerial2, ...keptQcForm, ...keptRefill, ...keptVerdict }
        : { ...withoutSerial2, ...keptQcForm, ...keptRefill, ...keptVerdict, serial2: oldSerial2 };
    const built: StagingRow = {
      ...rest,
      ...effectiveRest,
      ...(nextRequired ? { qcFormRequired: true as const } : {}),
      ...(resetStickers ? { stickers: null } : {}),
      ...(unresolved && unresolved.length > 0 ? { unresolved } : {}),
    };
    // Hasil massal: baris yang Form QC-nya wajib tetapi belum diisi tidak disentuh (hasilnya diputuskan lewat form).
    if (
      patchVerdict === undefined ||
      (built.qcForm === undefined && built.qcFormRequired === true)
    ) {
      return built;
    }
    return applyRowVerdict(built, patchVerdict, patchFailNote ?? '');
  });
}

/** Bentuk `StagingExisting` dari jawaban `serials.lookupMany` (minimum foto 0 bila item tidak wajib foto). */
export function toExisting(dto: SerialExistingDto): StagingExisting {
  return {
    id: dto.id,
    itemId: dto.itemId,
    itemLabel: dto.itemLabel,
    buId: dto.buId,
    buCode: dto.buCode,
    ...(dto.buName === undefined ? {} : { buName: dto.buName }),
    status: dto.status,
    hasOpenCase: dto.hasOpenCase,
    ...(dto.testDate === undefined ? {} : { testDate: dto.testDate }),
    ...(dto.sample === undefined ? {} : { sample: dto.sample }),
    recheckBuIds: [...dto.recheckBuIds],
    proofMin: dto.proofRequired ? dto.proofMin : 0,
    ...(dto.unitLocationId === undefined ? {} : { unitLocationId: dto.unitLocationId }),
    ...(dto.lastEventAt === undefined ? {} : { lastEventAt: dto.lastEventAt }),
    ...(dto.lastActorName === undefined ? {} : { lastActorName: dto.lastActorName }),
    ...(dto.serials !== undefined && dto.serials.length > 1
      ? { serials: dto.serials.map(normalizeSerial) }
      : {}),
    ...(dto.qcResult !== undefined ? { qcResult: dto.qcResult } : {}),
    ...(dto.qcForm !== undefined ? { qcForm: dto.qcForm } : {}),
  };
}

/** Baris Cek ulang atas unit yang sudah tercatat. */
export function isRecheck(row: StagingRow): boolean {
  return row.mode === 'recheck' && row.existing !== undefined;
}

/**
 * Baris Catat Baru yang ternyata sudah tercatat di BU baris (ditambah saat offline, atau dicatat orang lain): dilewati saat Simpan
 * sebagai duplikat. Baris asal Country Lock ditahan (`modeProblem`), dan baris yang mungkin sudah tersimpan oleh kiriman
 * sendiri (`attempted`) dikirim ulang apa adanya.
 */
export function isDuplicateNew(row: StagingRow): boolean {
  return (
    row.mode !== 'recheck' &&
    row.existing !== undefined &&
    row.existing.buId === row.buId &&
    !row.attempted &&
    row.source !== 'countrylock'
  );
}

/** Nama field baris Cek ulang yang berbeda dari data tersimpan (yang akan ditimpa saat Simpan). */
export function storedDifferences(
  row: Pick<
    StagingRow,
    'existing' | 'mode' | 'itemId' | 'buId' | 'locationId' | 'testDate' | 'sample'
  >,
): string[] {
  const existing = row.existing;
  if (!existing || row.mode !== 'recheck') return [];
  const differs = (value: string, stored: string | undefined) =>
    value !== '' && stored !== undefined && stored !== '' && value !== stored;
  return [
    differs(row.itemId, existing.itemId) ? 'Tipe' : null,
    differs(row.buId, existing.buId) ? 'Business Unit' : null,
    differs(row.locationId, existing.unitLocationId) ? 'Lokasi' : null,
    differs(row.testDate, existing.testDate) ? 'Tanggal uji' : null,
    existing.sample !== undefined && row.sample !== existing.sample ? 'Sample' : null,
  ].filter((name): name is string => name !== null);
}

/** Baris Catat Baru yang memindahkan BU diperlakukan seperti menulis ke unit tercatat (kiriman ulang dikecualikan). */
function touchesExisting(
  row: Pick<StagingRow, 'existing' | 'mode' | 'buId' | 'attempted'>,
): boolean {
  return row.mode === 'recheck' ? row.existing !== undefined : movesBu(row) && !row.attempted;
}

/** Alasan baris tidak dapat disimpan dari Catat (laporan aktif, atau Rusak di BU yang sama); `null` = tidak ada. */
export function existingProblem(
  row: Pick<StagingRow, 'existing' | 'mode' | 'buId' | 'attempted'>,
): string | null {
  const existing = row.existing;
  if (!existing || !touchesExisting(row)) return null;
  if (existing.hasOpenCase) return EXISTING_OPEN_CASE_MESSAGE;
  if (existing.status === 'broken' && !movesBu(row)) return EXISTING_BROKEN_MESSAGE;
  return null;
}

/** BU baris yang tidak sah menurut `recheckBuIds` (BU kosong ditangani pemeriksaan kolom wajib); `null` = sah. */
export function existingBuProblem(
  row: Pick<StagingRow, 'existing' | 'mode' | 'buId' | 'attempted' | 'recorder'>,
  ownEmail?: string,
): string | null {
  const existing = row.existing;
  if (!existing || !touchesExisting(row) || isForeignRow(row, ownEmail)) return null;
  if (existing.recheckBuIds.length === 0) {
    return 'Kamu belum punya akses ke Business Unit yang boleh dipakai untuk cek ulang serial ini';
  }
  if (row.buId !== '' && !existing.recheckBuIds.includes(row.buId)) {
    return 'Business Unit ini tidak bisa dipakai untuk cek ulang serial ini';
  }
  return null;
}

/**
 * Alasan baris Cek ulang ber-verdict "Tidak lolos" tidak bisa dilaporkan dari halaman Catat (pengguna tak punya hak
 * tulis `serial: edit` di BU serial saat ini, atau BU itu nonaktif/terhapus); `null` = boleh dilaporkan.
 */
export function existingFailReportProblem(
  row: StagingRow,
  me?: Pick<MeDto, 'isSuperAdmin' | 'businessUnits' | 'deletedBusinessUnitIds'> &
    Partial<Pick<MeDto, 'email'>>,
): string | null {
  const existing = row.existing;
  // Lintas BU dikirim sebagai unit baru: aturan di bawah hanya untuk laporan atas unit di tempatnya.
  if (!existing || !reportsAsExisting(row) || rowVerdict(row) !== 'fail') return null;
  // Lapor Rusak tidak mengubah Item (spek revisi UI §8).
  if (row.itemId !== existing.itemId) {
    return 'Tipe berbeda dari data tersimpan: samakan tipe lewat Ubah data dulu';
  }
  if (isForeignRow(row, me?.email)) return null;
  const buId = existing.buId;
  const buLabel = formatBuLabel({ code: existing.buCode, name: existing.buName }) || buId;
  const buInfo = me?.businessUnits.find((bu) => bu.id === buId);
  const buDeleted =
    buInfo?.deleted === true || (me?.deletedBusinessUnitIds?.includes(buId) ?? false);
  const buInactive = buInfo !== undefined && buInfo.status !== 'active';
  if (buDeleted || buInactive) {
    return `Unit ini di BU ${buLabel} yang tidak aktif, jadi hasil Tidak lolos tidak bisa dilaporkan dari sini; minta tim BU itu atau lapor lewat detail Serial`;
  }
  const canWrite =
    existing.recheckBuIds.includes(buId) &&
    (me === undefined ||
      me.isSuperAdmin ||
      me.businessUnits.length === 0 ||
      (buInfo !== undefined &&
        (buInfo.permissions.serial === 'edit' || buInfo.permissions.serial === 'manage')));
  if (!canWrite) {
    return `Unit ini di BU ${buLabel} yang tak bisa kamu tulis, jadi hasil Tidak lolos tidak bisa dilaporkan dari sini; minta tim BU itu atau lapor lewat detail Serial`;
  }
  return null;
}

/** Baris yang tidak boleh dikirim saat Simpan karena serialnya sudah tercatat dan tidak dapat dicek ulang dari Catat. */
export function isExistingBlocked(row: StagingRow, ownEmail?: string): boolean {
  return existingProblem(row) !== null || existingBuProblem(row, ownEmail) !== null;
}

/**
 * Perbandingan STRUKTURAL (memblokir: item, BU, status, laporan, foto, pilihan BU). Metadata peringatan scan ulang
 * (`unitLocationId`, `lastEventAt`, `lastActorName`) sengaja tidak dibandingkan: kejadian apa pun pada serial tidak
 * boleh membuat Simpan dibatalkan; metadata itu hanya disegarkan.
 */
function sameExisting(a: StagingExisting, b: StagingExisting): boolean {
  return (
    a.id === b.id &&
    a.itemId === b.itemId &&
    a.itemLabel === b.itemLabel &&
    a.buId === b.buId &&
    a.buCode === b.buCode &&
    a.buName === b.buName &&
    a.status === b.status &&
    a.hasOpenCase === b.hasOpenCase &&
    a.testDate === b.testDate &&
    a.sample === b.sample &&
    a.proofMin === b.proofMin &&
    a.recheckBuIds.length === b.recheckBuIds.length &&
    a.recheckBuIds.every((id, index) => id === b.recheckBuIds[index])
  );
}

/**
 * Menempelkan (atau menyegarkan) data tersimpan pada baris. Isian baris (Item, BU, tanggal, stiker, Sample) tidak diubah;
 * minimum foto Item catatan dipakai selama Item baris sama.
 */
function withExisting(row: StagingRow, existing: StagingExisting): StagingRow {
  return {
    ...row,
    existing,
    ...(row.itemId === existing.itemId && existing.proofMin > 0
      ? { proofMin: existing.proofMin }
      : {}),
  };
}

/** Pesan baris yang nomor-nomornya milik dua unit berbeda (sama dengan penolakan server). */
export const SPLIT_UNITS_MESSAGE = 'Dua nomor ini milik unit berbeda';
/** Nomor ke-2 baris bukan milik unit yang ditemukan lewat nomor pertama (sama dengan penolakan server). */
export const PAIR_MISMATCH_MESSAGE = 'Nomor tidak cocok dengan unit yang sudah ada';
/** Pesan baris Cek ulang kedua untuk unit yang sudah ada di baris lain tabel. */
export const SAME_UNIT_MESSAGE = 'Unit ini sudah ada di baris lain; hapus salah satu';
const OWNED_BY_OTHER_SUFFIX = ' sudah dipakai unit lain';

/**
 * Pasangan nomor satu baris yang tidak mungkin diterima server: nomor-nomornya milik unit berbeda, atau nomor pertama
 * baru tetapi nomor ke-2 sudah dipakai unit lain. `null` = tidak ada masalah yang terlihat dari hasil pencarian.
 */
function lookupConflict(
  keys: readonly string[],
  found: readonly (StagingExisting | undefined)[],
): { result: 'error' | 'duplicate'; message: string } | null {
  const ids = new Set(found.flatMap((entry) => (entry ? [entry.id] : [])));
  if (ids.size > 1) return { result: 'error', message: SPLIT_UNITS_MESSAGE };
  // Nomor pertama milik sebuah unit tetapi nomor ke-2 bukan miliknya (unit belum punya, atau nomor lain): ditolak,
  // unit lama dilengkapi lewat Ubah data.
  if (keys.length === 2 && found[0] !== undefined && found[1] === undefined) {
    return { result: 'error', message: PAIR_MISMATCH_MESSAGE };
  }
  if (keys.length === 2 && found[0] === undefined && found[1] !== undefined) {
    return { result: 'duplicate', message: `Serial ${keys[1]}${OWNED_BY_OTHER_SUFFIX}` };
  }
  return null;
}

function isConflictFlag(row: StagingRow): boolean {
  return (
    (row.result === 'error' || row.result === 'duplicate') &&
    (row.message === SPLIT_UNITS_MESSAGE ||
      row.message === PAIR_MISMATCH_MESSAGE ||
      row.message?.endsWith(OWNED_BY_OTHER_SUFFIX) === true)
  );
}

/**
 * Dua baris Cek ulang untuk unit yang sama (mis. nomor ke-2 dipindai sesudah nomor pertama sudah menjadi Cek ulang)
 * menulis dua kejadian dan memotong stok dua kali: baris kedua dan seterusnya ditandai duplikat; tanda dicabut bila
 * saudaranya sudah tidak ada. Mengembalikan larik yang SAMA bila tidak ada yang berubah.
 */
export function markSameUnit(rows: readonly StagingRow[]): StagingRow[] {
  const seen = new Set<string>();
  let changed = false;
  const next = rows.map((row) => {
    const flagged = row.message === SAME_UNIT_MESSAGE;
    const id = row.existing?.id;
    if (id !== undefined && seen.has(id)) {
      if (flagged && row.result === 'duplicate') return row;
      changed = true;
      return { ...row, result: 'duplicate' as const, message: SAME_UNIT_MESSAGE };
    }
    if (id !== undefined) seen.add(id);
    if (flagged) {
      changed = true;
      const { result: _result, message: _message, ...rest } = row;
      return rest;
    }
    return row;
  });
  return changed ? next : (rows as StagingRow[]);
}

/**
 * Menerapkan hasil `serials.lookupMany` atas serial yang ditanyakan (`queried`, bentuk ternormalisasi): serial yang
 * sudah ada ditempeli data tersimpannya (atau disegarkan); serial yang tak ada lagi membuang penanda
 * `existing`. Baris yang nomor-nomornya bertentangan (milik unit berbeda, atau hanya nomor ke-2 yang sudah dipakai)
 * ditandai gagal dan tidak menjadi Cek ulang; dua baris untuk unit yang sama ditandai duplikat. `changed` = banyak
 * baris yang berubah SECARA STRUKTURAL; baris yang hanya metadata peringatannya berubah disegarkan tanpa dihitung.
 * Mengembalikan larik yang SAMA bila tak ada yang berubah sama sekali.
 */
export function applyLookupCounted(
  rows: readonly StagingRow[],
  queried: ReadonlySet<string>,
  found: readonly SerialExistingDto[],
): { rows: StagingRow[]; changed: number } {
  const byKey = new Map<string, StagingExisting>();
  for (const dto of found) {
    const existing = toExisting(dto);
    for (const number of dto.serials ?? [dto.serial]) byKey.set(normalizeSerial(number), existing);
  }
  let changed = 0;
  let touched = false;
  const next = rows.map((row) => {
    const keys = serialsOf(row).map(normalizeSerial);
    if (!keys.some((key) => queried.has(key))) return row;
    const hits = keys.map((key) => byKey.get(key));
    const existing = hits.find((entry) => entry !== undefined);
    // Hanya dinilai bila semua nomor baris ikut ditanyakan (nomor di potongan lain belum bisa dibandingkan).
    // Unit bernomor satu yang dipindah ke Item pair: SN 2 baru pada baris Cek ulang bukan pertentangan.
    const completing =
      (row.mode === 'recheck' || (row.buId !== '' && row.buId !== hits[0]?.buId)) &&
      row.serialCount === 2 &&
      hits[0] !== undefined &&
      hits[1] === undefined &&
      !unitHasTwo(hits[0]) &&
      row.itemId !== hits[0].itemId;
    const conflict =
      !completing && keys.every((key) => queried.has(key)) ? lookupConflict(keys, hits) : null;
    if (conflict) {
      if (!row.existing && row.result === conflict.result && row.message === conflict.message) {
        return row;
      }
      touched = true;
      changed++;
      const { existing: _gone, ...rest } = row;
      return {
        ...rest,
        result: conflict.result,
        message: conflict.message,
      };
    }
    // Tanda pertentangan lama tak berlaku lagi (mis. unit lain sudah dihapus): dicabut.
    const base = isConflictFlag(row) ? clearOutcome(row) : row;
    if (base !== row) touched = true;
    if (!existing) {
      if (!base.existing) return base;
      if (base.mode === 'recheck') changed++;
      touched = true;
      const { existing: _gone, ...rest } = base;
      return rest;
    }
    if (base.existing && sameExisting(base.existing, existing)) {
      // Struktur sama: segarkan metadata peringatan & nilai awal cek ulang saja (tanpa menghitung sebagai perubahan).
      if (
        base.existing.unitLocationId === existing.unitLocationId &&
        base.existing.lastEventAt === existing.lastEventAt &&
        base.existing.lastActorName === existing.lastActorName &&
        sameNumbers(base.existing.serials, existing.serials) &&
        sameQcResultSeed(base.existing.qcResult, existing.qcResult) &&
        base.existing.qcForm?.versionId === existing.qcForm?.versionId
      ) {
        return base;
      }
      touched = true;
      return { ...base, existing };
    }
    // Baris Catat Baru tidak dihitung "berubah" dan tidak membatalkan Simpan: di BU baris ia dilewati sebagai duplikat,
    // dari BU lain ia dipindahkan.
    if (base.mode === 'recheck') changed++;
    touched = true;
    return withExisting(base, existing);
  });
  const marked = markSameUnit(next);
  const final = touched || marked !== next ? marked : (rows as StagingRow[]);
  return { rows: final, changed };
}

/**
 * Isi baris yang menentukan apa yang disimpan server. Urutan `mode`, stiker, serial, SN 2 di depan dibaca
 * `sentPartsOf`; jangan digeser.
 */
export function sendKeyOf(row: StagingRow): string {
  return JSON.stringify([
    row.mode ?? 'new',
    row.stickers?.map((sticker) => `${sticker.stickerId}×${sticker.qty}`).sort() ?? null,
    row.serial,
    row.serial2 ?? '',
    row.itemId,
    row.buId,
    row.testDate,
    row.locationId,
    row.sample,
    row.note,
    row.proofPhotos.map((photo) => photo.id),
    row.qcForm ? toRowQcForm(row.qcForm) : null,
    row.verdict ?? 'pass',
    row.verdict === 'fail' ? (row.failNote ?? '') : '',
  ]);
}

/** Baris yang disunting (jalur apa pun) sesudah terkirim: dilepas dari kiriman itu; selain itu apa adanya. */
export function detachEditedRow(row: StagingRow): StagingRow {
  if (row.sentKey === undefined || row.sentKey === sendKeyOf(row)) return row;
  return detachSentRow(row, sentPartsOf(row.sentKey));
}

/** Mode, stiker, dan nomor isi yang terkirim, dibaca dari `sendKeyOf`: baris kini mungkin sudah disunting. */
export function sentPartsOf(key: string): {
  mode: 'new' | 'recheck';
  stickers: true[];
  serial: string;
  serial2: string;
} {
  let parts: unknown[] = [];
  try {
    const parsed: unknown = JSON.parse(key);
    if (Array.isArray(parsed)) parts = parsed;
  } catch {
    // Kunci dari penyimpanan yang rusak: dianggap tanpa isi.
  }
  const [mode, stickers, serial, serial2] = parts;
  return {
    mode: mode === 'recheck' ? 'recheck' : 'new',
    stickers: mode !== 'recheck' && Array.isArray(stickers) && stickers.length > 0 ? [true] : [],
    serial: typeof serial === 'string' ? serial : '',
    serial2: typeof serial2 === 'string' ? serial2 : '',
  };
}

/**
 * Baris yang tak lagi sama dengan kiriman sebelumnya. `clientId` baru: server hanya membandingkan serial dan BU, jadi
 * `clientId` lama dianggap kiriman ulang dan isi barunya terbuang diam-diam.
 * `sent`: isi yang terkirim bila server mungkin sudah menyimpannya.
 */
export function detachSentRow(
  row: StagingRow,
  sent?: {
    mode?: StagingRow['mode'];
    stickers?: readonly unknown[] | null;
    serial: string;
    serial2?: string;
  },
): StagingRow {
  const { attempted: _sent, sentKey: _key, ...rest } = clearOutcome(row);
  const maybeSaved =
    sent?.mode === 'recheck'
      ? 'recheck'
      : (row.maybeSaved ?? (sent?.stickers?.length ? 'new' : undefined));
  // Unit yang mungkin tersimpan dicatat bersama penandanya: serial baris masih bisa diganti lalu dikembalikan.
  const maybeSavedUnit =
    sent && (sent.mode === 'recheck' || sent.stickers?.length)
      ? [...new Set([...(row.maybeSavedUnit ?? []), sent.serial, sent.serial2 ?? ''])].filter(
          Boolean,
        )
      : row.maybeSavedUnit;
  return {
    ...rest,
    clientId: newUuid(),
    ...(maybeSaved ? { maybeSaved } : {}),
    ...(maybeSavedUnit ? { maybeSavedUnit } : {}),
  };
}

/** Jawaban server atas `sent`; tanpa `failed` = tersimpan, dengan `failed` = mungkin tersimpan (jaringan/5xx). */
export interface SentAnswer {
  sent: StagingRow;
  failed?: { message: string; attempted: boolean };
}

/**
 * Terapkan jawaban pada salinan draft mana pun; `null` = baris dibuang. Yang dibandingkan isi kirimannya (`sendKeyOf`):
 * baris yang sudah diganti tidak dibuang, hanya dilepas dari kiriman itu.
 */
export function settleRow(row: StagingRow, { sent, failed }: SentAnswer): StagingRow | null {
  // Sudah ditandai: perubahan sesudahnya ditangani `detachEditedRow` saat Simpan.
  if (failed && row.sentKey !== undefined) return row;
  const sentKey = sendKeyOf(sent);
  // `stickers: null` = pilihan bawaan yang belum disentuh, jadi sama dengan yang terkirim.
  const filled = row.stickers === null ? { ...row, stickers: sent.stickers } : row;
  if (sendKeyOf(filled) === sentKey) {
    if (!failed) return null;
    return {
      ...filled,
      sentKey,
      result: 'error',
      message: failed.message,
      ...(failed.attempted ? { attempted: true } : {}),
    };
  }
  const detached = detachSentRow(row, sent);
  if (failed) return { ...detached, result: 'error', message: failed.message };
  // Foto yang ikut terkirim sudah dipakai server.
  const used = new Set(sent.proofPhotos.map((photo) => photo.id));
  return {
    ...detached,
    proofPhotos: row.proofPhotos.filter((photo) => !used.has(photo.id)),
    result: 'error',
    message: RETARGETED_SAVED_MESSAGE,
  };
}

/** Baris Cek ulang yang Simpan-nya dapat mencatat dan memotong stok dua kali. */
export function isRepeatRecheck(row: StagingRow): boolean {
  return (
    isRecheck(row) &&
    // Kirim ulang dengan `clientId` yang sama dikenali server, bukan cek ulang baru.
    !row.attempted &&
    // Penanda tanpa catatan unit (draf lama) dianggap milik unit baris ini.
    (row.maybeSavedUnit === undefined ||
      [...serialsOf(row), ...(row.existing?.serials ?? [])].some((number) =>
        row.maybeSavedUnit?.includes(number),
      )) &&
    (row.maybeSaved === 'recheck' || (row.maybeSaved === 'new' && (row.stickers?.length ?? 0) > 0))
  );
}

/** Isian yang menentukan apa yang disimpan server dan dapat diganti dari luar halaman (inject ulang Country Lock). */
export function sameSendTarget(a: StagingRow, b: StagingRow): boolean {
  return (
    a.itemId === b.itemId &&
    a.buId === b.buId &&
    a.locationId === b.locationId &&
    (a.serialCount ?? 1) === (b.serialCount ?? 1) &&
    a.verdict === b.verdict &&
    a.failNote === b.failNote &&
    JSON.stringify(a.qcForm) === JSON.stringify(b.qcForm)
  );
}

export const RETARGETED_SAVED_MESSAGE =
  'Baris berubah selagi disimpan: yang tersimpan isi lama. Periksa di daftar Serial.';

/** Penolakan server atas `sent`; bila baris sudah berganti, disebut milik isi lama. */
export function rejectionFor(
  sent: StagingRow | undefined,
  row: StagingRow,
  reason: string,
): string {
  return sent && !sameSendTarget(sent, row)
    ? `Baris berubah selagi dikirim. Isi lama ditolak: ${reason}`
    : reason;
}

/**
 * Baris yang targetnya berganti selagi `sent` dikirim dilepas dari kiriman itu (tetap di tabel). `saved`: server sudah
 * memakai foto buktinya.
 */
export function detachRetargeted(
  rows: readonly StagingRow[],
  sent: readonly StagingRow[],
  message: string,
  saved: boolean,
  mayBeStored = saved,
): StagingRow[] {
  const before = new Map(sent.map((row) => [row.clientId, row]));
  return rows.map((row) => {
    const was = before.get(row.clientId);
    if (!was || sameSendTarget(was, row)) return row;
    return {
      ...detachSentRow(row, mayBeStored ? was : undefined),
      result: 'error',
      message,
      ...(saved ? { proofPhotos: [] } : {}),
    };
  });
}

/** Baris tanpa hasil Simpan sebelumnya (isinya berubah). */
export function clearOutcome(row: StagingRow): StagingRow {
  const { result: _result, message: _message, ...rest } = row;
  return rest;
}

function sameNumbers(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const left = a ?? [];
  const right = b ?? [];
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

function sameQcResultSeed(
  a: SerialExistingDto['qcResult'],
  b: SerialExistingDto['qcResult'],
): boolean {
  if (a === undefined && b === undefined) return true;
  if (a === undefined || b === undefined) return false;
  return (
    a.versionId === b.versionId &&
    a.version === b.version &&
    a.verdict === b.verdict &&
    JSON.stringify(a.answers) === JSON.stringify(b.answers) &&
    a.fields.length === b.fields.length
  );
}

/** Seperti `applyLookupCounted`, hanya mengembalikan barisnya. */
export function applyLookup(
  rows: readonly StagingRow[],
  queried: ReadonlySet<string>,
  found: readonly SerialExistingDto[],
): StagingRow[] {
  return applyLookupCounted(rows, queried, found).rows;
}

/** Kunci "baris + serialnya": baris baru (id baru) atau serial yang diganti = pasangan baru yang perlu ditanyakan. */
export function lookupKeyOf(row: StagingRow): string {
  return `${row.clientId}\u0000${serialsOf(row).map(normalizeSerial).join('\u0001')}`;
}

/** Baris yang pasangan (id, serial)-nya belum ada di `done` (belum ditanyakan ke `serials.lookupMany`). */
export function rowsToLookup(rows: readonly StagingRow[], done: ReadonlySet<string>): StagingRow[] {
  return rows.filter((row) => serialsOf(row).length > 0 && !done.has(lookupKeyOf(row)));
}

export function removeRows(rows: readonly StagingRow[], ids: ReadonlySet<string>): StagingRow[] {
  // Saudara yang tadinya ditandai "unit sama" tak lagi bermasalah bila baris pemiliknya dibuang.
  return markSameUnit(rows.filter((row) => !ids.has(row.clientId)));
}

/**
 * Penolakan foto oleh server saat Simpan (foto sudah disapu, milik orang lain, atau sudah dipakai entri lain): foto
 * baris tak berguna lagi dan dibuang dari baris; pesan server dipertahankan agar pengguna tahu harus mengunggah ulang.
 */
export function isProofRejection(message: string): boolean {
  return (
    message.startsWith('Foto sudah kedaluwarsa') ||
    message.startsWith('Ada foto yang tidak dikenal')
  );
}

/** Id semua foto bukti pada baris-baris ini (untuk dibuang di server saat baris atau draft dibuang). */
export function proofIdsOf(rows: readonly StagingRow[]): string[] {
  return rows.flatMap((row) => row.proofPhotos.map((photo) => photo.id));
}

export const RECORDED_ROW_MESSAGE =
  'Serial sudah tercatat. Ubah mode baris ke Cek Ulang lewat Ubah data, atau hapus baris ini.';

/** Alasan baris ditahan: serial hasil inject Country Lock yang sudah tercatat pada baris Catat Baru; `null` = boleh. */
export function modeProblem(row: StagingRow): string | null {
  return row.source === 'countrylock' &&
    row.mode !== 'recheck' &&
    row.existing !== undefined &&
    row.existing.buId === row.buId &&
    !row.attempted
    ? RECORDED_ROW_MESSAGE
    : null;
}

/** `created` dan `rechecked` (sudah tersimpan) dibuang dari tabel; hasil lain ditandai pada barisnya; urutan dipertahankan. */
export function applyResults(
  rows: readonly StagingRow[],
  results: readonly SerialRowResult[],
): StagingRow[] {
  const byId = new Map(results.map((entry) => [entry.clientId, entry]));
  const next: StagingRow[] = [];
  for (const row of rows) {
    const entry = byId.get(row.clientId);
    if (!entry) {
      next.push(row);
      continue;
    }
    if (entry.result === 'created' || entry.result === 'rechecked') continue;
    // Server sudah menjawab pasti: baris tak lagi "mungkin tersimpan".
    const { attempted: _answered, sentKey: _key, ...kept } = row;
    next.push({
      ...kept,
      result: entry.result,
      message: entry.message,
      ...(entry.result === 'invalid' && isProofRejection(entry.message) ? { proofPhotos: [] } : {}),
    });
  }
  return next;
}

/** Bentuk kiriman server; pemanggil harus sudah mengisi `stickers` (tidak boleh `null`). */
export function toRowInput(row: StagingRow): SerialRowInput {
  if (row.stickers === null) {
    throw new Error('Pilihan stiker baris belum dimuat');
  }
  return {
    clientId: row.clientId,
    serial: row.serial,
    ...(row.serial2 !== undefined && row.serial2 !== '' ? { serial2: row.serial2 } : {}),
    itemId: row.itemId,
    buId: row.buId,
    testDate: row.testDate,
    locationId: row.locationId,
    sample: row.sample,
    note: row.note,
    // `countrylock` ikut dicatat (bawaan `manual` tak perlu dikirim).
    ...(row.source === 'countrylock' ? { source: 'countrylock' as const } : {}),
    ...(row.inject ? { inject: row.inject } : {}),
    ...(row.recorder ? { recorder: row.recorder.proof } : {}),
    stickers: row.stickers.map((sticker) => ({ stickerId: sticker.stickerId, qty: sticker.qty })),
    ...(row.proofPhotos.length > 0
      ? { proofPhotoIds: row.proofPhotos.map((photo) => photo.id) }
      : {}),
    ...(row.qcForm ? { qcForm: toRowQcForm(row.qcForm) } : {}),
  };
}

/** Estimasi batas ukuran body JSON UTF-8 per permintaan `serials.saveBatch` (~1,2 MB, agar terhindar dari 413). */
export const SAVE_BATCH_MAX_BYTES = 1_200_000;
/** Pembungkus `{"rows":[...]}` = 11 byte ASCII. */
const BATCH_ENVELOPE_BYTES = 11;
const utf8Encoder = new TextEncoder();

function utf8JsonBytes(value: unknown): number {
  return utf8Encoder.encode(JSON.stringify(value)).byteLength;
}

/**
 * Memecah daftar menjadi batch menurut jumlah baris (`size`, bawaan 200) dan estimasi ukuran JSON UTF-8 (`maxBytes`,
 * bawaan ~1,2 MB) dari payload kiriman `measure(row)`. Minimal 1 baris per batch (baris tunggal yang melebihi batas
 * tetap dikirim sendiri), urutan dipertahankan.
 */
export function toBatches<T>(
  rows: readonly T[],
  size: number = SERIAL_LIMITS.batchRows,
  maxBytes: number = SAVE_BATCH_MAX_BYTES,
  measure: (row: T) => unknown = (row) => row,
): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  let bytes = BATCH_ENVELOPE_BYTES;
  for (const row of rows) {
    const rowBytes = utf8JsonBytes(measure(row));
    const added = current.length === 0 ? rowBytes : rowBytes + 1;
    if (current.length > 0 && (current.length >= size || bytes + added > maxBytes)) {
      batches.push(current);
      current = [row];
      bytes = BATCH_ENVELOPE_BYTES + rowBytes;
    } else {
      current.push(row);
      bytes += added;
    }
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

/** Baris hasil impor `.qcsn` menjadi baris tabel; serial yang sudah ada di tabel dilewati. */
export function fromQcsnRows(
  rows: readonly StagingRow[],
  imported: readonly QcsnRow[],
  mode: SerialRecordMode = 'new',
): { rows: StagingRow[]; added: number; skipped: number; truncated: boolean } {
  const existing = allNumbers(rows);
  const existingIds = new Set(rows.map((row) => row.clientId));
  const next = [...rows];
  let added = 0;
  let skipped = 0;
  let truncated = false;
  for (const entry of imported) {
    if (
      serialsOf(entry).some((number) => existing.has(number)) ||
      existingIds.has(entry.clientId)
    ) {
      skipped++;
      continue;
    }
    if (next.length >= SERIAL_LIMITS.tableRows) {
      truncated = true;
      skipped++;
      continue;
    }
    for (const number of serialsOf(entry)) existing.add(number);
    next.push({
      clientId: entry.clientId,
      serial: entry.serial,
      mode,
      ...(entry.serial2 === undefined ? {} : { serial2: entry.serial2, serialCount: 2 as const }),
      itemId: entry.itemId,
      itemLabel: entry.itemLabel,
      buId: entry.buId,
      buLabel: entry.buLabel,
      testDate: entry.testDate,
      locationId: entry.locationId,
      locationLabel: entry.locationLabel,
      sample: entry.sample,
      note: entry.note,
      capturedAt: entry.capturedAt,
      source: entry.source,
      stickers: entry.stickers
        ? entry.stickers.map((sticker) => ({
            stickerId: sticker.stickerId,
            name: sticker.stickerLabel,
            qty: sticker.qty,
          }))
        : null,
      proofPhotos: [],
      ...(entry.qcForm
        ? {
            qcForm: {
              formId: entry.qcForm.formId,
              versionId: entry.qcForm.versionId,
              version: entry.qcForm.versionNumber,
              formName: '',
              answers: entry.qcForm.answers,
              verdict: entry.qcForm.verdict,
              failNote: entry.qcForm.failNote,
            },
          }
        : {}),
      selected: false,
    });
    added++;
  }
  return { rows: next, added, skipped, truncated };
}

/**
 * Pasangan daftar stiker bawaan sebuah baris. Cek ulang tanpa ganti Item memakai jalur `serialId` (item boleh nonaktif).
 * Baris pencatat lain memakai pilihan stiker menurut izin pencatatnya; kuncinya email, bukan bukti.
 */
export function stickerPairOf(row: StagingRow, ownEmail?: string) {
  const serialId =
    isRecheck(row) && row.existing?.itemId === row.itemId ? row.existing?.id : undefined;
  const recorder =
    row.recorder && isForeignRow(row, ownEmail)
      ? { email: row.recorder.email, proof: row.recorder.proof }
      : undefined;
  return {
    key: [row.itemId, row.buId, serialId, recorder?.email].filter(Boolean).join('|'),
    itemId: row.itemId,
    buId: row.buId,
    serialId,
    recorder,
  };
}
