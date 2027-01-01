import type { SerialExistingDto, SerialItemQcFormDto } from '@shared/contract';
import {
  isIsoDate,
  normalizeSerial,
  proofMinimumOf,
  SERIAL_LIMITS,
  type SerialRecordMode,
  serialsOf,
} from '@shared/serials';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { ScanBarcode } from 'lucide-react';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { toast } from 'sonner';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import type { OwnerUploads } from '@/components/file-dialog/use-background-uploads';
import { FormPage } from '@/components/page/form-page';
import { SelectModeProvider, useSelectMode } from '@/components/page/select-mode';
import { StickyActionBar } from '@/components/page/sticky-action-bar';
import { Select } from '@/components/select';
import { BusyLabel } from '@/components/spinner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { cn } from '@/lib/utils';
import { newUuid } from '@/lib/uuid';
import { useArrivalSerialCheck } from '@/modules/arrival/lib/use-arrival-serial-check';
import { useMe } from '@/modules/auth/use-me';
import { useOptionalActiveLocations } from '@/modules/location/active-locations-context';
import {
  addSerials,
  addSerialsPair,
  allNumbers,
  applyBulk,
  applyLookupCounted,
  applyResults,
  type BulkPatch,
  clearOutcome,
  type Defaults,
  type DraftControl,
  detachEditedRow,
  detachRetargeted,
  existingFailReportProblem,
  existingProblem,
  fromQcsnRows,
  incompleteCount,
  isDuplicateNew,
  isExistingBlocked,
  isForeignRow,
  isRecheck,
  isRepeatRecheck,
  lookupKeyOf,
  missingDefaults,
  modeProblem,
  pairSlotTarget,
  proofIdsOf,
  RETARGETED_SAVED_MESSAGE,
  type RowsUpdate,
  rejectionFor,
  removeRows,
  rowsToLookup,
  SAME_UNIT_MESSAGE,
  SAVE_BATCH_MAX_BYTES,
  type StagingRow,
  type StagingSticker,
  sameSendTarget,
  sendKeyOf,
  serial2HolderCount,
  stickerPairOf,
  storedDifferences,
  toBatches,
  toRowInput,
  unitHasTwo,
  writesExisting,
} from '../lib/draft';
import { hasDraftDb } from '../lib/draft-db';
import {
  dropSavedRows,
  loadLocalDraft,
  loadStoredDraft,
  markAttemptedRows,
  resumeDraftGuard,
  type StoredDraft,
  saveDraftNow,
  storeDraft,
  unsaved,
} from '../lib/draft-store';
import {
  isQueryableItemId,
  isReferenceError,
  type VerifyDeps,
  verifyImported,
} from '../lib/import-verify';
import { hasProofPhotos } from '../lib/leave-guard';
import { lockedLocationOf, todayWib, toLocationOptions } from '../lib/locations';
import { usePairMode } from '../lib/pair-mode';
import { applyProofMins, fetchProofMins, uniqueItemIds } from '../lib/proof-refresh';
import {
  applyRowVerdict,
  buildNewReportChunks,
  collectPendingFailedRows,
  handOverReportPhotos,
  type NewReportChunk,
  type PendingFailedUnit,
  type QcReportFormData,
  type QcVerdict,
  rowFailNoteMissing,
  splitReportByRecorder,
  toPendingFailedUnits,
} from '../lib/qc-form';
import type { QcsnImport } from '../lib/qcsn';
import { findRescanWarnings, type RescanWarning } from '../lib/rescan';
import { type SaveConfirmSummary, saveConfirmSummaryOf } from '../lib/save-confirm';
import {
  forgetAnswers,
  markSending,
  onAnswers,
  sendingRows,
  subscribeSending,
} from '../lib/saved-rows';
import { useDraftProofUploads } from '../lib/use-draft-proof-uploads';
import { useSerialLocations } from '../lib/use-serial-locations';
import {
  discardProofPhotos,
  serialBuOptionsQueryOptions,
  serialItemsByIdQueryOptions,
  serialLocationOptionsQueryOptions,
  serialLookupManyQueryOptions,
  serialStickerOptionsQueryOptions,
  useCreateSerialReport,
  useSaveSerialBatch,
} from '../queries';
import { firstArrivalMessage } from './arrival-gate-alert';
import { BulkEditDialog } from './bulk-edit-dialog';
import type { StrictScan } from './camera-scan-button';
import { ConfirmClearDraftDialog } from './confirm-clear-draft-dialog';
import { ConfirmRemoveDialog } from './confirm-remove-dialog';
import { DraftList } from './draft-list';
import { ImportExportBar } from './import-export-bar';
import { EMPTY_ITEM_BU, ItemBuField, type ItemBuValue } from './item-bu-field';
import { QcFormDialog } from './qc-form-dialog';
import { QcReportDialog } from './qc-report-dialog';
import { RescanWarningDialog } from './rescan-warning-dialog';
import { RowEditDialog, type RowEditResult } from './row-edit-dialog';
import { SELECTION_BAR_SPACE_CLASS, SelectionBar } from './selection-bar';
import { SerialLocationField } from './serial-location-field';
import { SerialNoteField } from './serial-note-field';
import { type ScanFeedback, SerialScanInput } from './serial-scan-input';
import { rowStatus } from './staging-table';
import { defaultStickerChoice, StickerChecklist, useApplicableStickers } from './sticker-checklist';
import type { StrictScanResult } from './strict-scan-dialog';

type NoticeTone = 'info' | 'warn' | 'error';
interface Notice {
  tone: NoticeTone;
  text: string;
}

interface SaveSummary {
  created: number;
  /** Serial sudah ada: entri menjadi cek ulang lolos pada catatan yang sama. */
  rechecked: number;
  duplicate: number;
  failed: number;
  /** Baris yang tidak dikirim karena item atau BU-nya tidak lagi sah (ditandai di tabel). */
  skipped: number;
}

export interface RecordPageProps {
  /** Dipanggil saat tabel sementara berubah antara kosong dan berisi (untuk konfirmasi keluar halaman). */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Dipanggil setelah Simpan bila SEMUA baris tersimpan (tanpa sisa error, duplikat, atau baris yang tak dikirim, dan
   * draft kosong): pemanggil membawa pengguna kembali ke daftar. Bila ada yang gagal, halaman tetap terbuka.
   */
  onAllSaved?: (created: number) => void;
  /** Dipanggil saat ada/tidaknya baris draft berfoto bukti berubah (menentukan jenis penjaga keluar halaman). */
  onProofChange?: (hasProof: boolean) => void;
  /**
   * Diisi pegangan untuk menjalankan Simpan dari luar (dialog penjaga keluar). `save()` sama dengan tombol Simpan tetapi
   * TIDAK memanggil `onAllSaved` (pemanggil sendiri yang melanjutkan navigasi); hasilnya `true` bila semua baris
   * tersimpan.
   */
  handleRef?: { current: RecordPageHandle | null };
  /**
   * Draft milik pemanggil (mode terkontrol): tabel berasal dari `draft.rows`, setiap perubahan lewat `draft.replace`, dan
   * `RecordPage` tidak menyentuh `localStorage` sama sekali. Tanpa ini perilaku web (state sendiri + `localStorage`).
   */
  draft?: DraftControl;
  /** Sembunyikan judul "Catat Serial Number" (pemanggil sudah punya judul halaman). */
  hideTitle?: boolean;
  /**
   * Halaman penuh di dalam `FormPage` (rute `/serial/new`; keputusan pemilik 2026-11-21): judul, Batal, dan Simpan berada
   * di bar judul yang menempel (desktop); di ponsel bar bawah `FormPage` memuat Batal, Simpan, kamera, dan Impor/Ekspor.
   * Tanpa ini (dialog Country Lock) `RecordPage` memakai bar Simpannya sendiri.
   */
  frame?: RecordPageFrame;
  /** Hanya daftar draft beserta aksinya, tanpa form tambah dan Simpan (tab Draft Serial Country Lock). */
  listOnly?: boolean;
  /**
   * `false` = tampilan kedua atas draft yang sama sedang tak dipakai (tertutup atau di belakang dialog): tidak mengecek
   * ke server dan tidak melepas pilihan baris, tetapi tetap terpasang.
   */
  active?: boolean;
}

export interface RecordPageFrame {
  title: ReactNode;
  /** Id `<form>` kosong yang dikirimi tombol Simpan `FormPage`; harus unik di halaman. */
  formId: string;
  /** Batal / kembali: pemanggil menjalankan alur penjaga keluar halaman yang sama dengan navigasi lain. */
  onCancel: () => void;
}

export interface RecordPageHandle {
  save(): Promise<boolean>;
}

const NOTICE_CLASS: Record<NoticeTone, string> = {
  info: 'border-border bg-muted/40',
  warn: 'border-warning-text/35 bg-warning-text/10',
  error: 'border-destructive/50 bg-destructive/10 text-destructive-text',
};

const AUTOSAVE_DELAY_MS = 500;
/** Jeda mengumpulkan serial baru sebelum ditanyakan ke server (`serials.lookupMany`): scan beruntun jadi satu permintaan. */
const LOOKUP_DELAY_MS = 250;

function newClientId(): string {
  return newUuid();
}

/** Penanda baris yang mungkin sudah tersimpan oleh kiriman `sent`. */
function attemptOf(sent: StagingRow | undefined): Partial<StagingRow> {
  return sent ? { attempted: true, sentKey: sendKeyOf(sent) } : {};
}

/** Penolakan pasti: tak ada yang tersimpan, jadi penanda kiriman itu dibuang (`maybeSaved` milik kiriman lain tetap). */
function rejectedRow(row: StagingRow, sent: StagingRow | undefined, reason: string): StagingRow {
  return { ...unsent(row), result: 'invalid', message: rejectionFor(sent, row, reason) };
}

function unsent(row: StagingRow): StagingRow {
  const { attempted: _sent, sentKey: _key, ...rest } = row;
  return rest;
}

/** Baris kelompok yang ditolak `VALIDATION` (pasti tak tersimpan); galat lain seperti sesi atau batas laju tidak. */
function refusedIds(error: unknown, rows: readonly StagingRow[]): Set<string> {
  const refused = error instanceof ApiError && error.code === 'VALIDATION';
  return new Set(refused ? rows.map((row) => row.clientId) : []);
}

const nowIso = () => new Date().toISOString();

/**
 * Galat kirim laporan yang hasilnya tak pasti di server (jaringan putus, timeout, 5xx): server mungkin sudah menulis
 * laporan dengan `clientId` itu, sehingga percobaan ulang harus mengulang chunk yang sama sebelum `runLookup`.
 */
function isAmbiguousReportError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.code === 'UNAVAILABLE' || error.code === 'INTERNAL';
  }
  return true;
}

/**
 * Galat kirim laporan yang pasti terbatas pada chunk ini (izin BU, BU nonaktif, serial/unit konflik/tidak sah):
 * hanya baris chunk ini yang ditandai gagal sementara chunk laporan lain dan baris Lolos tetap lanjut disimpan.
 */
function isChunkScopedReportError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.code === 'FORBIDDEN' || error.code === 'NOT_FOUND' || error.code === 'CONFLICT') {
    return true;
  }
  if (error.code === 'VALIDATION' && error.fields) {
    const keys = Object.keys(error.fields);
    return keys.length > 0 && keys.every((key) => key === 'buId' || key === 'units');
  }
  return false;
}

function countReportChunkRows(chunk: NewReportChunk): { created: number; rechecked: number } {
  let created = 0;
  let rechecked = 0;
  for (const row of chunk.rows) {
    if (row.existing === undefined) created += 1;
    else rechecked += 1;
  }
  return { created, rechecked };
}

/** Elemen field Default yang menerima fokus awal menurut label field kosong (`missingDefaults`). */
const DEFAULT_FIELD_ID: Record<string, string> = {
  Item: 'default-item',
  'Business Unit': 'default-bu',
  Lokasi: 'default-location',
  'Tanggal uji': 'default-date',
};

/** Pesan ringkas untuk satu penambahan (tempel, ketik, atau pindai). */
function describeAdd(
  report: Omit<ReturnType<typeof addSerialsPair>['report'], 'warnings'> & { warnings?: string[] },
): {
  feedback: ScanFeedback;
  notice: Notice;
  /** Murni sukses (ada yang ditambahkan, tanpa duplikat, ditolak, atau batas): cukup toast singkat, bukan kotak inline. */
  quiet: boolean;
} {
  const parts: string[] = [];
  if (report.added > 0) parts.push(`${report.added} serial ditambahkan`);
  if (report.duplicates > 0) parts.push(`${report.duplicates} duplikat dilewati`);
  if (report.rejected.length > 0) {
    parts.push(`${report.rejected.length} ditolak (${report.rejected.slice(0, 3).join(', ')})`);
  }
  if (report.truncated) parts.push(`batas ${SERIAL_LIMITS.tableRows} baris draft tercapai`);
  const warnings = report.warnings ?? [];
  parts.push(...warnings);
  // Tambahan sebagian (ada yang ditolak atau terpotong) tidak berbunyi nada sukses.
  const partial = report.rejected.length > 0 || report.truncated || warnings.length > 0;
  const feedback: ScanFeedback = partial
    ? 'rejected'
    : report.added > 0
      ? 'added'
      : report.duplicates > 0
        ? 'duplicate'
        : 'rejected';
  const tone: NoticeTone = report.added > 0 && !partial ? 'info' : 'warn';
  return {
    feedback,
    notice: { tone, text: parts.join('; ') || 'Tidak ada serial yang dibaca' },
    quiet: report.added > 0 && report.duplicates === 0 && !partial,
  };
}

/** Id toast hasil tambah: scan berturut-turut mengganti toast yang sama, bukan menumpuk. */
const ADD_TOAST_ID = 'serial-add';
/** Toast progres simpan Catat Serial (loading -> sukses memakai id sama). */
const SAVE_TOAST_ID = 'serial-save';
/** Batas menunggu pemeriksaan sebelum baris ditambahkan; lewat dari ini ditambahkan tanpa dicek (dicek di latar). */
const ADD_CHECK_TIMEOUT_MS = 8_000;
/** Jeda mencoba lagi pencarian latar yang gagal. */
const LOOKUP_RETRY_MS = 20_000;
const RECORDED_HINT = 'Pakai mode Cek Ulang untuk mengecek ulang.';

const recordedNote = (count: number) =>
  `${count} serial sudah tercatat: ubah mode baris ke Cek Ulang atau hapus barisnya.`;

interface PendingAdd {
  text: string;
  defaults: Defaults;
  serialCount: 1 | 2;
  pairMode: Parameters<typeof addSerialsPair>[4];
  columnPhase: Parameters<typeof addSerialsPair>[5];
}

/** Hasil gabungan penambahan yang menunggu diperiksa: diumumkan SEKALI saat antrean kosong. */
const emptyTally = () => ({
  added: 0,
  duplicates: 0,
  rejected: [] as string[],
  truncated: false,
  warnings: [] as string[],
  recorded: [] as string[],
  arrival: [] as string[],
  differences: [] as string[],
});

const applyAdd = (current: StagingRow[], entry: PendingAdd) =>
  addSerialsPair(
    current,
    entry.text,
    entry.defaults,
    entry.serialCount,
    entry.pairMode,
    entry.columnPhase,
    newClientId,
    nowIso,
  );

/** Baris yang baru atau berubah oleh penambahan. */
function touchedRows(before: readonly StagingRow[], after: readonly StagingRow[]): StagingRow[] {
  const known = new Set(before);
  return after.filter((row) => !known.has(row));
}

function andOthers(list: readonly string[]): string {
  return list.length > 1 ? ` dan ${list.length - 1} lainnya` : '';
}

const RECORD_MODES: { value: SerialRecordMode; label: string; description: string }[] = [
  {
    value: 'new',
    label: 'Catat Baru',
    description:
      'Serial yang sudah tercatat di BU yang sama ditolak; yang tercatat di BU lain dipindahkan ke BU baris.',
  },
  {
    value: 'recheck',
    label: 'Cek Ulang',
    description:
      'Serial yang sudah tercatat boleh dicatat lagi sebagai pengecekan ulang; isian di bawah menimpa data tersimpan. Serial baru tetap bisa dicatat.',
  },
];

/** Halaman Catat Serial: bawaan rombongan, masukan pindai/tempel, tabel sementara, simpan per 200 baris. */
export function RecordPage(props: RecordPageProps) {
  const owner = useMe().email;
  // Mode pilih ponsel dibagi antara kartu draft dan bar aksi pilihan (satu bar di bawah).
  return (
    <SelectModeProvider>
      {props.draft ? (
        <RecordPageInner {...props} />
      ) : (
        <StoredDraftPage key={owner} owner={owner} {...props} />
      )}
    </SelectModeProvider>
  );
}

/** Halaman baru dipasang sesudah draft termuat, jadi tak ada jalur yang dapat menulis sebelum itu. */
function StoredDraftPage({ owner, ...props }: RecordPageProps & { owner: string }) {
  // Tanpa IndexedDB draft dibaca seketika dari localStorage.
  const [initial, setInitial] = useState<StoredDraft | null>(() =>
    hasDraftDb() ? null : loadLocalDraft(owner),
  );
  useEffect(() => {
    if (initial) return;
    let alive = true;
    void loadStoredDraft(owner).then((loaded) => {
      if (alive) setInitial(loaded);
    });
    return () => {
      alive = false;
    };
  }, [owner, initial]);
  if (!initial) {
    return (
      <p role="status" className="text-muted-foreground text-sm">
        Memuat draft…
      </p>
    );
  }
  return (
    <>
      {initial.held ? (
        <Alert color="warning">
          <AlertDescription>
            {initial.held} baris draft lain belum muat. Kurangi draft lalu buka halaman ini lagi.
          </AlertDescription>
        </Alert>
      ) : null}
      <RecordPageInner {...props} initial={initial} />
    </>
  );
}

function RecordPageInner({
  onDirtyChange,
  onAllSaved,
  onProofChange,
  handleRef,
  draft,
  hideTitle,
  frame,
  listOnly = false,
  active = true,
  initial,
}: RecordPageProps & { initial?: StoredDraft }) {
  const me = useMe();
  const queryClient = useQueryClient();
  const saveBatch = useSaveSerialBatch();
  const createReport = useCreateSerialReport();
  const ownerKey = me.email;
  // Pengguna dapat meninggalkan halaman saat simpan berjalan: hasil simpan tidak boleh membajak navigasi.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Mode terkontrol (`draft`): tabel milik pemanggil dan `localStorage` tak disentuh; selain itu state sendiri.
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [ownRows, setOwnRows] = useState<StagingRow[]>(() => initial?.rows ?? []);
  const rows = draft ? draft.rows : ownRows;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const activeRef = useRef(active);
  activeRef.current = active;
  // Selalu lewat fungsi: daftar milik pemanggil bisa sudah berubah (hasil inject) sejak render terakhir, dan jawaban
  // async bisa tiba sesudah halaman ini dilepas.
  const setAllRows = useCallback((change: RowsUpdate) => {
    const control = draftRef.current;
    if (control) {
      control.replace((current) => {
        rowsRef.current = change(current);
        return rowsRef.current;
      });
      return;
    }
    rowsRef.current = change(rowsRef.current);
    setOwnRows(rowsRef.current);
  }, []);

  // Chunk laporan yang gagal karena galat jaringan/server tak pasti (mungkin sudah tersimpan di server) &
  // `clientId` laporan per kelompok baris Tidak lolos: dibuang di awal Simpan bila isi baris berbeda dari yang terkirim
  // (F4 & F5; juga saat baris dihapus) agar payload usang tidak dikirim ulang. Suntingan yang dikembalikan tetap mengulang.
  const ambiguousReportChunksRef = useRef(new Map<string, NewReportChunk>());
  const reportClientIdsRef = useRef(new Map<string, string>());
  const reportClientIdFor = useCallback((key: string) => {
    const known = reportClientIdsRef.current.get(key);
    if (known !== undefined) return known;
    const fresh = newUuid();
    reportClientIdsRef.current.set(key, fresh);
    return fresh;
  }, []);
  /**
   * Penolakan `FORBIDDEN` yang pasti pada laporan berisi beberapa pencatat: kiriman per pencatat disisipkan tepat
   * sesudah posisi ini. Galat tak pasti tidak pernah dipecah (`clientId` dan isi harus tetap sama).
   */
  const splitRefusedReport = useCallback(
    (queue: NewReportChunk[], index: number, error: unknown): number => {
      const chunk = queue[index];
      if (!chunk || !(error instanceof ApiError) || error.code !== 'FORBIDDEN') return 0;
      const parts = splitReportByRecorder(chunk, reportClientIdFor);
      if (!parts) return 0;
      queue.splice(index + 1, 0, ...parts);
      ambiguousReportChunksRef.current.delete(chunk.key);
      reportClientIdsRef.current.delete(chunk.key);
      return parts.length;
    },
    [reportClientIdFor],
  );
  const dropAmbiguousFor = useCallback((clientIds: ReadonlySet<string>) => {
    for (const [key, chunk] of ambiguousReportChunksRef.current.entries()) {
      if (chunk.rows.some((row) => clientIds.has(row.clientId))) {
        ambiguousReportChunksRef.current.delete(key);
      }
    }
    for (const key of reportClientIdsRef.current.keys()) {
      if (key.split('|').some((id) => clientIds.has(id))) {
        reportClientIdsRef.current.delete(key);
      }
    }
  }, []);

  // Mode Catat: bawaan Catat Baru; draf web yang dipulihkan membawa modenya.
  const [mode, setMode] = useState<SerialRecordMode>(() => initial?.mode ?? 'new');
  const modeRef = useRef(mode);
  modeRef.current = mode;
  // Unggah latar foto bukti: dipegang halaman (bukan baris/sel) dan dikunci ke `clientId` baris, sehingga beralih
  // tabel/kartu tidak menghentikannya. Draf hanya menyimpan foto yang sudah selesai (menempel pada `proofPhotos`).
  // Pemilik yang belum menjadi baris (dialog scan wajib foto, Ubah baris) memasang penerima sendiri di sini.
  const ownProof = useDraftProofUploads(setAllRows);
  const proof = draft?.proof ?? ownProof;
  const { uploads: proofUploads, session: proofSession, lockSave, unlockSave } = proof;
  const [saveToken] = useState(() => ({}));
  const proofUploadsRef = useRef(proofUploads);
  proofUploadsRef.current = proofUploads;
  const sending = useSyncExternalStore(subscribeSending, sendingRows);
  const uploadFiles = useCallback((owner: string, files: Parameters<OwnerUploads['add']>[0]) => {
    if (!sendingRows().has(owner)) proofUploadsRef.current.forOwner(owner).add(files);
  }, []);
  const retryUpload = useCallback(
    (key: string) => proofUploadsRef.current.forOwner('').retry(key),
    [],
  );
  const cancelUpload = useCallback(
    (key: string) => proofUploadsRef.current.forOwner('').remove(key),
    [],
  );
  const cancelRowUploads = useCallback((owners: Iterable<string>) => {
    for (const owner of owners) proofUploadsRef.current.cancelOwner(owner);
  }, []);
  const onSavedRef = useRef(draft?.saved);
  onSavedRef.current = draft?.saved;
  const removeSavedRows = useCallback(
    (change: RowsUpdate, sent: readonly StagingRow[], serverMayDiffer = false) => {
      let gone: StagingRow[] = [];
      setAllRows((current) => {
        const next = change(current);
        const kept = new Set(next.map((row) => row.clientId));
        gone = current.filter((row) => !kept.has(row.clientId));
        return next;
      });
      cancelRowUploads(gone.map((row) => row.clientId));
      const before = new Map(sent.map((row) => [row.clientId, row]));
      if (!draftRef.current) {
        const ids = new Set(gone.map((row) => row.clientId));
        dropSavedRows(
          ownerKey,
          sent.filter((row) => ids.has(row.clientId)),
        );
      }
      // `gone` = semuanya sudah di server, termasuk baris yang dilepas dari kirimannya (ber-`clientId` baru).
      onSavedRef.current?.(
        gone.map((row) => {
          const was = before.get(row.clientId);
          const mayDiffer =
            serverMayDiffer ||
            !!was?.attempted ||
            was?.sentKey !== undefined ||
            was?.inject !== row.inject;
          // Yang tersimpan adalah nomor yang DIKIRIM, bukan suntingan sesudahnya.
          // Nomor berganti = hasil pada baris sekarang milik nomor baru.
          const renamed = was !== undefined && was.serial !== row.serial;
          return {
            row: renamed ? { ...row, serial: was.serial, inject: was.inject } : row,
            mayDiffer,
          };
        }),
      );
    },
    [setAllRows, cancelRowUploads, ownerKey],
  );
  // Foto yang belum selesai (berjalan, menunggu, atau gagal) menahan Simpan; yang berjalan juga menahan keluar halaman.
  const uploadsPending = proofUploads.entries.length;

  const uploadsBlocked = proofUploads.busy || proofUploads.hasFailed;

  // Cadangan definisi Form QC dari `serials.lookupMany` untuk cek ulang item nonaktif / di luar BU pengguna.
  const [lookupQcForms, setLookupQcForms] = useState<Map<string, SerialItemQcFormDto>>(
    () => new Map(),
  );
  const mergeLookupQcForms = useCallback(
    (entries: readonly { itemId: string; qcForm?: SerialItemQcFormDto | undefined }[]) => {
      const present = entries.filter((entry) => entry.qcForm !== undefined);
      if (present.length === 0) return;
      setLookupQcForms((prev) => {
        let next: Map<string, SerialItemQcFormDto> | null = null;
        for (const entry of present) {
          if (!entry.qcForm) continue;
          const current = prev.get(entry.itemId);
          if (current?.versionId !== entry.qcForm.versionId) {
            next ??= new Map(prev);
            next.set(entry.itemId, entry.qcForm);
          }
        }
        return next ?? prev;
      });
    },
    [],
  );

  // Serial yang sudah tercatat (keunikan se-sistem): serial baru di draft ditanyakan ke server per kelompok; yang sudah
  // ada menjadi baris Cek ulang. Satu rantai janji agar permintaan tidak tumpang tindih dan Simpan bisa menunggunya.
  const lookedUpRef = useRef(new Set<string>());
  interface LookupOutcome {
    /** `null` bila semua permintaan sukses, selain itu pesan galat. */
    failure: string | null;
    /** Banyak baris yang berubah bentuk (jadi Cek ulang, tak lagi Cek ulang, atau datanya berubah). */
    changed: number;
  }
  /** Baris Cek ulang dari dialog scan: peringatan beda menyusul (mengganti toast "ditambahkan") begitu dicek. */
  const warnOnLookupRef = useRef(new Set<string>());
  const retryTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const runLookupRef = useRef<() => Promise<unknown>>(() => Promise.resolve());
  useEffect(() => () => clearTimeout(retryTimerRef.current), []);
  /** Serial yang sedang ditanyakan pencarian yang berjalan (kosong bila tak ada). */
  const askingRef = useRef<Set<string>>(new Set());
  const lookupChainRef = useRef<Promise<LookupOutcome>>(
    Promise.resolve({ failure: null, changed: 0 }),
  );
  /**
   * Menjalankan pencarian serial yang sudah ada. Bawaan: hanya baris yang BELUM pernah ditanyakan. `all` (dipakai
   * Simpan): SEMUA baris ditanyakan ulang, karena orang lain bisa mencatat serial itu sejak terakhir ditanyakan.
   */
  const runLookup = useCallback(
    (all = false, excludeClientIds?: ReadonlySet<string>): Promise<LookupOutcome> => {
      // Serial yang SEDANG ditanyakan pencarian lain saat ini dipanggil: jawabannya (diterima setelah pemanggilan ini)
      // sama segarnya dengan pertanyaan baru, jadi `all` tidak menanyakannya lagi sesudah pencarian itu selesai.
      const covered = all ? new Set(askingRef.current) : null;
      const task = lookupChainRef.current.then(async (): Promise<LookupOutcome> => {
        let failure: string | null = null;
        let changed = 0;
        // Pasangan (baris, serial) yang sudah tidak ada di draft dilupakan (tak menumpuk).
        const present = new Set(rowsRef.current.map(lookupKeyOf));
        for (const key of lookedUpRef.current) {
          if (!present.has(key)) lookedUpRef.current.delete(key);
        }
        // Catat Baru: baris yang mungkin sudah tersimpan oleh kiriman kita sendiri tidak ditanyakan (dikirim ulang apa adanya).
        const sentByUs = (row: StagingRow) =>
          sendingRows().has(row.clientId) || (row.mode !== 'recheck' && row.attempted === true);
        const pendingRows = all
          ? rowsRef.current.filter(
              (row) =>
                !sentByUs(row) &&
                !excludeClientIds?.has(row.clientId) &&
                serialsOf(row).length > 0 &&
                !(
                  covered?.size &&
                  lookedUpRef.current.has(lookupKeyOf(row)) &&
                  serialsOf(row).every((number) => covered.has(number))
                ),
            )
          : rowsToLookup(
              rowsRef.current.filter((row) => !sentByUs(row)),
              lookedUpRef.current,
            );
        const pending = [...new Set(pendingRows.flatMap((row) => serialsOf(row)))];
        askingRef.current = new Set(pending);
        const answered = new Set<string>();
        for (let at = 0; at < pending.length; at += SERIAL_LIMITS.batchRows) {
          const chunk = new Set(pending.slice(at, at + SERIAL_LIMITS.batchRows));
          try {
            const data = await queryClient.fetchQuery(serialLookupManyQueryOptions([...chunk]));
            if (mountedRef.current) mergeLookupQcForms(data.found);
            for (const number of chunk) answered.add(number);
            for (const row of pendingRows) {
              const numbers = serialsOf(row);
              if (numbers.length > 0 && numbers.every((number) => answered.has(number))) {
                lookedUpRef.current.add(lookupKeyOf(row));
              }
            }
            let outcome = { rows: rowsRef.current, changed: 0 };
            setAllRows((current) => {
              outcome = applyLookupCounted(current, chunk, data.found);
              return outcome.rows;
            });
            changed += outcome.changed;
            for (const row of outcome.rows) {
              if (!warnOnLookupRef.current.has(row.clientId)) continue;
              if (!serialsOf(row).every((number) => answered.has(number))) continue;
              warnOnLookupRef.current.delete(row.clientId);
              const differences = storedDifferences(row);
              if (differences.length > 0) {
                toast.warning(
                  `Beda dari data tersimpan: ${row.serial} (${differences.join(', ')}). Data tersimpan akan ditimpa.`,
                  { id: ADD_TOAST_ID, duration: 10_000 },
                );
              }
            }
          } catch (caught) {
            for (const row of pendingRows) {
              if (serialsOf(row).some((number) => chunk.has(number))) {
                lookedUpRef.current.delete(lookupKeyOf(row));
              }
            }
            // Gagal (jaringan/server): baris dibiarkan. Simpan menolak jalan terus (stiker bawaan akan salah dipotong
            // bila serialnya ternyata sudah ada), sedangkan pencarian latar belakang diam saja.
            failure = describeError(caught);
          }
        }
        askingRef.current = new Set();
        // Server mati atau LAN tanpa internet tidak memicu event `online`: coba lagi sendiri selagi halaman terbuka.
        clearTimeout(retryTimerRef.current);
        if (failure !== null && mountedRef.current && activeRef.current) {
          retryTimerRef.current = setTimeout(() => void runLookupRef.current(), LOOKUP_RETRY_MS);
        }
        return { failure, changed };
      });
      lookupChainRef.current = task;
      return task;
    },
    [queryClient, setAllRows, mergeLookupQcForms],
  );
  runLookupRef.current = () => runLookup(false);
  // Berubah hanya bila ada baris baru atau serial yang diganti (bukan tiap suntingan lain); itu yang memicu pencarian.
  const serialsKey = useMemo(() => rows.map(lookupKeyOf).join('|'), [rows]);
  useEffect(() => {
    if (serialsKey === '') {
      lookedUpRef.current.clear();
      return;
    }
    if (!active) return;
    const timer = setTimeout(() => void runLookup(false), LOOKUP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [serialsKey, runLookup, active]);
  // Baris yang ditambahkan saat offline diperiksa begitu koneksi atau halaman kembali (yang gagal belum ditandai).
  useEffect(() => {
    if (!active) {
      clearTimeout(retryTimerRef.current);
      return;
    }
    const recheck = () => {
      if (document.visibilityState !== 'hidden') void runLookup(false);
    };
    window.addEventListener('online', recheck);
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => {
      window.removeEventListener('online', recheck);
      window.removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, [runLookup, active]);

  // Definisi Form QC terbaru per `itemId`: `itemQcForms` (dari `serials.itemOptions`) selalu menang bila ada;
  // `lookupQcForms` (dari `serials.lookupMany`) dipakai sebagai cadangan bagi item nonaktif / di luar BU pengguna.
  const [itemQcForms, setItemQcForms] = useState<Map<string, SerialItemQcFormDto>>(() => new Map());
  const effectiveQcForms = useMemo(() => {
    const merged = new Map<string, SerialItemQcFormDto>(lookupQcForms);
    for (const row of rows) {
      if (row.existing?.qcForm && !merged.has(row.existing.itemId)) {
        merged.set(row.existing.itemId, row.existing.qcForm);
      }
    }
    for (const [id, def] of itemQcForms) merged.set(id, def);
    return merged;
  }, [lookupQcForms, rows, itemQcForms]);
  const effectiveQcFormsRef = useRef(effectiveQcForms);
  effectiveQcFormsRef.current = effectiveQcForms;
  // Hanya mencatat id item yang BERHASIL dimuat (gangguan jaringan sesaat tidak boleh membuat definisi hilang permanen).
  const attemptedItemIdsRef = useRef(new Set<string>());
  const inFlightItemIdsRef = useRef(new Set<string>());
  const mergeItemQcForms = useCallback(
    (entries: readonly { id: string; qcForm?: SerialItemQcFormDto | undefined }[]) => {
      if (entries.length === 0) return;
      setItemQcForms((prev) => {
        let next: Map<string, SerialItemQcFormDto> | null = null;
        for (const entry of entries) {
          const current = prev.get(entry.id);
          if (entry.qcForm !== undefined) {
            if (current?.versionId !== entry.qcForm.versionId) {
              next ??= new Map(prev);
              next.set(entry.id, entry.qcForm);
            }
          } else if (current !== undefined) {
            next ??= new Map(prev);
            next.delete(entry.id);
          }
        }
        return next ?? prev;
      });
    },
    [],
  );

  // Item menurut id (verifikasi impor dan penyegaran draft): hanya item yang ada dan terlihat bagi pengguna.
  const findItemLookups = useCallback(
    async (itemIds: readonly string[]) => {
      const page = await queryClient.fetchQuery(serialItemsByIdQueryOptions(itemIds));
      for (const id of itemIds) attemptedItemIdsRef.current.add(id);
      if (mountedRef.current) mergeItemQcForms(page.items);
      return page.items.map((entry) => ({
        id: entry.id,
        label: entry.label,
        buOptions: entry.buOptions,
        proofMin: proofMinimumOf(entry),
        ...(entry.serialCount === 2 ? { serialCount: 2 as const } : {}),
        ...(entry.qcForm ? { qcForm: entry.qcForm } : {}),
      }));
    },
    [queryClient, mergeItemQcForms],
  );
  const refreshItemIds = useCallback(
    (itemIds: readonly string[]) => {
      const missing = itemIds.filter(
        (id) =>
          isQueryableItemId(id) &&
          !attemptedItemIdsRef.current.has(id) &&
          !inFlightItemIdsRef.current.has(id),
      );
      if (missing.length === 0) return;
      for (const id of missing) inFlightItemIdsRef.current.add(id);
      void fetchProofMins(missing, findItemLookups)
        .then((mins) => {
          if (!mountedRef.current) return;
          setAllRows((current) => applyProofMins(current, mins));
        })
        .finally(() => {
          for (const id of missing) inFlightItemIdsRef.current.delete(id);
        });
    },
    [findItemLookups, setAllRows],
  );
  // Draft lama, baris inject Country Lock, atau baris yang baru menjadi Cek ulang: segarkan `proofMin` dan definisi
  // Form QC untuk item yang belum berhasil ditanyakan di sesi ini (satu permintaan per kumpulan item unik).
  const rowItemIdsKey = useMemo(() => uniqueItemIds(rows).join(','), [rows]);
  useEffect(() => {
    if (rowItemIdsKey === '' || !active) return;
    refreshItemIds(uniqueItemIds(rowsRef.current));
  }, [rowItemIdsKey, refreshItemIds, active]);

  const [item, setItem] = useState<ItemBuValue>(EMPTY_ITEM_BU);
  const pair = usePairMode(ownerKey);
  const [pickedLocation, setLocation] = useState({ id: '', label: '' });
  // Lokasi Default terkunci (terisi otomatis, tak dapat diubah di sini) bila lokasi aktif di header tepat satu atau hanya
  // ada satu pilihan lokasi (spek Catat wajib foto, butir N.2); mengganti lokasi = mengganti pilihan di header.
  const { locations: pickableLocations, isPending: locationsPending } = useSerialLocations();
  const activeSelection = useOptionalActiveLocations()?.selectedIds;
  const locked = useMemo(
    () => lockedLocationOf(pickableLocations, activeSelection ?? []),
    [pickableLocations, activeSelection],
  );
  const location = locked ? { id: locked.id, label: locked.label } : pickedLocation;
  const [testDate, setTestDate] = useState(() => todayWib());
  const [sample, setSample] = useState(false);
  const [note, setNote] = useState('');
  // Pilihan stiker bawaan: `null` = belum diubah (semua yang berlaku tercentang, baris baru `stickers: null`).
  const [stickerChoice, setStickerChoice] = useState<Map<string, number> | null>(null);
  const applicable = useApplicableStickers(item.itemId, item.buId);

  const [notice, setNotice] = useState<Notice | null>(null);
  const [summary, setSummary] = useState<SaveSummary | null>(null);
  const [savingOwn, setSaving] = useState(false);
  // Draft yang sama bisa sedang disimpan tampilan lain (mis. dialog yang sudah ditutup): ikut terkunci.
  const saving = savingOwn || (proof.saver !== null && proof.saver !== saveToken);
  const [importing, setImporting] = useState(false);
  const [draftFailed, setDraftFailed] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [qcRowId, setQcRowId] = useState<string | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  // Penambahan yang menunggu diperiksa server (diproses berurutan).
  const pendingRef = useRef<PendingAdd[]>([]);
  const addChainRef = useRef<Promise<void>>(Promise.resolve());
  const tallyRef = useRef(emptyTally());
  const [checking, setChecking] = useState(0);
  const projectedRows = useCallback(
    () =>
      pendingRef.current.reduce(
        (acc: StagingRow[], entry) => applyAdd(acc, entry).rows,
        rowsRef.current,
      ),
    [],
  );
  /** Halaman ditutup selagi memeriksa: yang menunggu masuk draft tanpa dicek (tidak boleh hilang). */
  const flushPendingRef = useRef<() => void>(() => undefined);
  flushPendingRef.current = () => {
    if (pendingRef.current.length === 0) return;
    const waiting = pendingRef.current;
    pendingRef.current = [];
    setAllRows((current) =>
      waiting.reduce((acc: StagingRow[], entry) => applyAdd(acc, entry).rows, current),
    );
  };
  const desktop = useIsDesktop();
  const modeName = useId();

  // Halaman lain (yang sudah ditinggalkan saat mengirim) baru saja mendapat jawaban atas baris yang juga ada di sini.
  useEffect(() => {
    if (draftRef.current) return;
    return onAnswers(() => {
      const before = rowsRef.current;
      setAllRows(unsaved);
      const kept = new Set(rowsRef.current.map((row) => row.clientId));
      cancelRowUploads(before.map((row) => row.clientId).filter((id) => !kept.has(id)));
    });
  }, [setAllRows, cancelRowUploads]);

  // Halaman dibuka: penjaga keluar aktif lagi (dilepas saat keluar dari aplikasi).
  useEffect(() => {
    resumeDraftGuard();
  }, []);
  /** Isi terakhir yang sudah pasti tersimpan; yang berbeda ditulis sinkron saat halaman hilang. */
  const storedRef = useRef({ rows, mode });
  const storeNow = useCallback(() => {
    if (draftRef.current) return;
    const stored = storedRef.current;
    if (stored.rows === rowsRef.current && stored.mode === modeRef.current) return;
    saveDraftNow(ownerKey, rowsRef.current, modeRef.current);
  }, [ownerKey]);
  // Draf otomatis (ditunda).
  useEffect(() => {
    if (draftRef.current) return;
    if (storedRef.current.rows === rows && storedRef.current.mode === mode) return;
    const timer = setTimeout(() => {
      void storeDraft(ownerKey, rows, mode).then((ok) => {
        if (ok) storedRef.current = { rows, mode };
        if (mountedRef.current) setDraftFailed(!ok);
      });
    }, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [ownerKey, rows, mode]);
  useEffect(
    () => () => {
      flushPendingRef.current();
      storeNow();
    },
    [storeNow],
  );
  // Muat ulang/tab ditutup tidak menjalankan cleanup React: simpan isi terakhir (termasuk yang masih diperiksa).
  useEffect(() => {
    const persist = () => {
      flushPendingRef.current();
      storeNow();
    };
    window.addEventListener('pagehide', persist);
    return () => window.removeEventListener('pagehide', persist);
  }, [storeNow]);
  useEffect(() => {
    onDirtyChange?.(rows.length > 0 || checking > 0);
  }, [onDirtyChange, rows.length, checking]);
  // Draft terkontrol (Country Lock) disimpan pemiliknya sendiri.
  // Yang masih diperiksa belum ada di draft mana pun, juga draft bersama.
  useUnsavedChanges(checking > 0 || (!draft && rows.length > 0));
  const withProof = hasProofPhotos(rows, proofUploads.blocking);
  useEffect(() => {
    onProofChange?.(withProof);
  }, [onProofChange, withProof]);

  const selectedCount = rows.filter((row) => row.selected).length;
  // Mode pilih ponsel aktif (juga tanpa butir terpilih): bar aksi pilihan mengambil alih tepi bawah.
  const selectMode = useSelectMode();
  // Bar aksi pilihan tampil (di ponsel `fixed`): halaman diberi ruang di dasarnya, bukan di atas daftar.
  const barVisible = (selectedCount > 0 || selectMode !== null) && !saving;
  const draftPhotoCount = rows.reduce((total, row) => total + row.proofPhotos.length, 0);
  const selectedPhotoCount = rows.reduce(
    (total, row) => total + (row.selected ? row.proofPhotos.length : 0),
    0,
  );
  const detailRow = detailId === null ? undefined : rows.find((row) => row.clientId === detailId);
  const qcRow = qcRowId === null ? undefined : rows.find((row) => row.clientId === qcRowId);
  const qcRowDef = qcRow ? effectiveQcForms.get(qcRow.itemId) : undefined;

  // Baris yang pilihan stikernya belum diubah (`stickers: null`) menampilkan stiker bawaan yang akan ditempel saat
  // Simpan; daftarnya dimuat per pasangan (item, BU) lewat cache query yang sama dengan `prepareSave`.
  const defaultStickerPairs = useMemo(() => {
    const pairs = new Map<string, ReturnType<typeof stickerPairOf>>();
    for (const row of active ? rows : []) {
      if (row.stickers !== null || isDuplicateNew(row) || row.itemId === '' || row.buId === '') {
        continue;
      }
      const pair = stickerPairOf(row, me.email);
      pairs.set(pair.key, pair);
    }
    return [...pairs];
  }, [rows, active, me.email]);
  const defaultStickers = useQueries({
    queries: defaultStickerPairs.map(([, pair]) =>
      serialStickerOptionsQueryOptions(pair.itemId, pair.buId, pair.serialId, pair.recorder),
    ),
    combine: (results) => {
      const byPair = new Map<string, StagingSticker[]>();
      for (const [index, result] of results.entries()) {
        const key = defaultStickerPairs[index]?.[0];
        const stickers = result.data?.stickers ?? [];
        if (key === undefined || stickers.length === 0) continue;
        byPair.set(
          key,
          stickers.map((sticker) => ({
            stickerId: sticker.id,
            name: sticker.name,
            qty: sticker.defaultQty,
          })),
        );
      }
      return byPair;
    },
  });
  // Gerbang Default: scan, kamera, dan tempel baru aktif setelah Item, BU, Lokasi, dan Tanggal uji terisi.
  const missing = missingDefaults({
    itemId: item.itemId,
    buId: item.buId,
    locationId: location.id,
    testDate,
  });
  const gated = missing.length > 0;
  // Fokus awal ke field Default pertama yang kosong (kolom scan terkunci selama Default belum lengkap), sekali, setelah
  // daftar lokasi diketahui supaya lokasi yang terkunci (terisi otomatis) tak menjadi sasaran fokus.
  const focusedRef = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: hanya sekali sesudah lokasi diketahui.
  useEffect(() => {
    if (focusedRef.current || locationsPending) return;
    focusedRef.current = true;
    const first = missing[0];
    if (first === undefined) return;
    document.getElementById(DEFAULT_FIELD_ID[first] ?? 'default-item')?.focus();
  }, [locationsPending]);

  const defaults = (): Defaults => ({
    mode: modeRef.current,
    itemId: item.itemId,
    itemLabel: item.itemLabel,
    buId: item.buId,
    buLabel: item.buLabel,
    proofMin: item.proofMin,
    ...(item.serialCount === 2 ? { serialCount: 2 as const } : {}),
    testDate,
    locationId: location.id,
    locationLabel: location.label,
    sample,
    note: note.trim(),
    // Bawaan tak diubah: `null` (diselesaikan saat simpan; tabel/kartu menampilkan daftar bawaannya lewat `defaultStickers`);
    // diubah: salinan pilihan eksplisit (nama + jumlah).
    stickers:
      stickerChoice === null
        ? null
        : applicable.options.flatMap((sticker) => {
            const qty = stickerChoice.get(sticker.id);
            return qty === undefined ? [] : [{ stickerId: sticker.id, name: sticker.name, qty }];
          }),
  });

  // Serial yang sudah ada di draft (bentuk ternormalisasi): pemindai kamera tidak menambahkannya ke tabel hasilnya.
  const knownSerials = useMemo(() => allNumbers(rows), [rows]);
  const isKnownSerial = useCallback(
    (serial: string) =>
      knownSerials.has(serial) ||
      (pendingRef.current.length > 0 && allNumbers(projectedRows()).has(serial)),
    [knownSerials, projectedRows],
  );

  // Sisa baris draft yang masih boleh ditambah (dibaca tiap bacaan kamera): tabel hasil scan menolak yang melebihinya.
  const draftCapacity = useCallback(
    () => SERIAL_LIMITS.tableRows - projectedRows().length,
    [projectedRows],
  );

  // Hasil tambah yang murni sukses = toast (id tetap: diganti, tidak menumpuk) dan kotak inline lama dibuang; yang
  // bernada peringatan (duplikat, ditolak, batas draft) tetap inline karena bisa panjang dan perlu dibaca.
  function announceAdd({ notice: message, quiet }: ReturnType<typeof describeAdd>) {
    if (quiet) {
      toast.success(message.text, { id: ADD_TOAST_ID, duration: 2500 });
      setNotice(null);
    } else {
      // Peringatan inline: toast sukses sebelumnya jangan menempel di sampingnya.
      toast.dismiss(ADD_TOAST_ID);
      setNotice(message);
    }
  }

  // Setelah Simpan dialog kamera: `addText` sudah dipanggil per baris (notice-nya saling menimpa); ringkas SEMUA baris.
  function summarizeCameraSave(results: { serial: string; feedback: ScanFeedback }[]) {
    // Masih diperiksa: satu toast menyusul dari antrean.
    if (pendingRef.current.length > 0) return;
    const described = describeAdd({
      added: results.filter((result) => result.feedback === 'added').length,
      duplicates: results.filter((result) => result.feedback === 'duplicate').length,
      // Tabel kamera sudah memvalidasi serial dan menjaga sisa kapasitas draft: yang masih 'rejected' saat Simpan hanya
      // bisa terbentur batas draft (bukan serial tak sah).
      rejected: [],
      truncated: results.some((result) => result.feedback === 'rejected'),
    });
    announceAdd(described);
  }

  // Catat Baru, sebelum dialog scan wajib foto/Form QC: pengguna tidak boleh mengisi lalu barisnya hilang.
  const rejectRecorded = useCallback(
    async (numbers: readonly string[]) => {
      try {
        const data = await queryClient.fetchQuery(serialLookupManyQueryOptions([...numbers]));
        if (data.found.some((entry) => entry.hasOpenCase)) {
          return `Serial ${numbers.join(' / ')} sedang ada laporan aktif; selesaikan lewat halaman laporannya.`;
        }
        // Tercatat di BU lain bukan penolakan: baris itu memindahkan BU-nya.
        return data.found.every((entry) => entry.buId !== item.buId)
          ? null
          : `Serial ${numbers.join(' / ')} sudah tercatat, tidak ditambahkan. ${RECORDED_HINT}`;
      } catch {
        return null;
      }
    },
    [queryClient, item.buId],
  );

  // Item wajib foto: scan satu serial per kali lewat dialog dua langkah; baris masuk draft setelah Simpan di dialog.
  const addStrictRowRef = useRef<(result: StrictScanResult) => void>(() => undefined);
  const confirmStrict = useCallback(
    (result: StrictScanResult) => addStrictRowRef.current(result),
    [],
  );
  const strict = useMemo<StrictScan | undefined>(
    () =>
      item.proofMin > 0 || item.qcForm !== undefined
        ? {
            info: {
              itemLabel: item.itemLabel,
              itemId: item.itemId,
              buId: item.buId,
              buLabel: item.buLabel,
              stickerChoice,
              stickerNames: new Map(
                applicable.options.map((sticker) => [sticker.id, sticker.name]),
              ),
              locationLabel: location.label,
              locationId: location.id,
              testDate,
              sample,
              note: note.trim(),
              proofMin: item.proofMin,
              ...(item.serialCount === 2 ? { serialCount: 2 as const } : {}),
              ...(mode === 'new' ? { rejectRecorded } : {}),
              stamp: {
                itemLabel: item.itemLabel,
                buLabel: item.buLabel,
                locationLabel: location.label,
                actorTeam: 'QC',
              },
            },
            isKnown: isKnownSerial,
            onConfirm: confirmStrict,
            newOwnerId: newClientId,
            proof: proofSession,
            capacity: draftCapacity,
            // Tipe berform: scan lalu dialog Form QC (foto wajib bila `proofMin` > 0, selain itu opsional).
            ...(item.qcForm
              ? {
                  qc: {
                    definition: item.qcForm,
                    itemId: item.itemId,
                    buId: item.buId,
                    stickerChoice,
                    stickerNames: new Map(
                      applicable.options.map((sticker) => [sticker.id, sticker.name]),
                    ),
                  },
                }
              : {}),
          }
        : undefined,
    [
      item.proofMin,
      item.qcForm,
      item.itemId,
      item.buId,
      stickerChoice,
      applicable.options,
      item.serialCount,
      item.itemLabel,
      item.buLabel,
      location.label,
      location.id,
      testDate,
      sample,
      note,
      mode,
      rejectRecorded,
      isKnownSerial,
      confirmStrict,
      draftCapacity,
      proofSession,
    ],
  );

  /** Menambah satu baris item wajib foto beserta fotonya; bila tak muat (batas draft/duplikat), foto dibuang. */
  function addStrictRow(result: StrictScanResult) {
    // clientId baris = kunci pemilik unggahan dialog: unggahan yang masih berjalan lanjut ke baris ini.
    // Item berpasangan wajib foto: dialog sudah memindai kedua serial (SN 1 + SN 2) dan foto per pasangan, jadi hasilnya
    // selalu satu baris BARU yang lengkap (jalur dua sel `addSerialsPair`, bukan mengisi slot baris lain).
    // Informasi baris yang diubah di dialog (lokasi, tanggal uji, sample, catatan) berlaku untuk baris ini saja.
    const rowDefaults: Defaults = {
      ...defaults(),
      testDate: result.testDate,
      locationId: result.locationId,
      locationLabel: result.locationLabel,
      sample: result.sample,
      note: result.note,
      // BU dapat diganti di langkah Verifikasi dialog scan (hanya berlaku untuk baris ini).
      ...(result.buId !== undefined ? { buId: result.buId, buLabel: result.buLabel ?? '' } : {}),
    };
    const add = (current: StagingRow[]) =>
      item.serialCount === 2 && result.serial2 !== undefined
        ? addSerialsPair(
            current,
            `${result.serial}\t${result.serial2}`,
            rowDefaults,
            2,
            pair.mode,
            pair.columnPhase,
            () => result.clientId,
            nowIso,
          )
        : addSerials(current, result.serial, rowDefaults, () => result.clientId, nowIso);
    let report = add(rowsRef.current).report;
    let added: StagingRow | undefined;
    setAllRows((current) => {
      const outcome = add(current);
      report = outcome.report;
      const last = outcome.rows[outcome.rows.length - 1];
      if (report.added !== 1 || !last) return current;
      added = {
        ...last,
        ...(item.serialCount === 2 ? { serialCount: 2 as const } : {}),
        proofPhotos: result.photos,
        ...(result.qcForm ? { qcForm: result.qcForm } : {}),
        // Hasil baris tanpa Form QC (tombol Lolos/Tidak lolos di dialog); berform memakai `qcForm.verdict`.
        ...(!result.qcForm && result.verdict === 'fail'
          ? { verdict: 'fail' as const, failNote: result.failNote ?? '' }
          : {}),
        // Pilihan stiker dari dialog Form QC; `null` = bawaan semua yang berlaku (diselesaikan saat Simpan).
        ...(result.stickers !== undefined ? { stickers: result.stickers } : {}),
      };
      return [...outcome.rows.slice(0, -1), added];
    });
    if (!added) {
      proofUploads.cancelOwner(result.clientId);
      void discardProofPhotos(result.photos.map((photo) => photo.id));
      announceAdd(describeAdd(report));
      return;
    }
    announceAdd(describeAdd(report));
    setSummary(null);
    if (added.mode === 'recheck') warnOnLookupRef.current.add(added.clientId);
  }
  addStrictRowRef.current = addStrictRow;

  /** Satu toast untuk semua penambahan yang baru selesai diperiksa. */
  function announceTally() {
    const tally = tallyRef.current;
    tallyRef.current = emptyTally();
    const described = describeAdd(tally);
    const problems: string[] = [];
    const [recorded] = tally.recorded;
    if (recorded !== undefined) {
      problems.push(
        `Serial ${recorded}${andOthers(tally.recorded)} sudah tercatat, tidak ditambahkan. ${RECORDED_HINT}`,
      );
    }
    const [arrivalMessage] = tally.arrival;
    if (arrivalMessage !== undefined) {
      problems.push(`${arrivalMessage}${andOthers(tally.arrival)} Serial tidak ditambahkan.`);
    }
    const [difference] = tally.differences;
    if (difference !== undefined) {
      problems.push(
        `Beda dari data tersimpan: ${difference}${andOthers(tally.differences)}. Data tersimpan akan ditimpa.`,
      );
    }
    if (problems.length === 0) {
      announceAdd(described);
      return;
    }
    const clean = tally.added === 0 && tally.duplicates === 0 && tally.rejected.length === 0;
    const text = clean ? problems.join(' ') : `${described.notice.text}. ${problems.join(' ')}`;
    setNotice(null);
    (tally.added === 0 ? toast.error : toast.warning)(text, {
      id: ADD_TOAST_ID,
      duration: 10_000,
    });
  }

  /**
   * Memeriksa SEMUA penambahan yang menunggu sekaligus ke server SEBELUM masuk draft (rentetan scan = satu permintaan);
   * gagal/offline = seluruh yang menunggu ditambahkan tanpa dicek (dicek di latar), agar satu timeout tidak berantai.
   */
  async function checkPending() {
    const batch = pendingRef.current;
    if (batch.length === 0) return;
    const before = rowsRef.current;
    const preview = batch.reduce((acc: StagingRow[], entry) => applyAdd(acc, entry).rows, before);
    const touched = touchedRows(before, preview);
    const numbers = [...new Set(touched.flatMap((row) => serialsOf(row)))];
    // Gerbang Barang Masuk memakai Item baris masing-masing (penambahan bisa beda bawaan).
    const gate = touched.flatMap((row) =>
      row.itemId === '' ? [] : serialsOf(row).map((serial) => ({ serial, itemId: row.itemId })),
    );
    const found: SerialExistingDto[] = [];
    const rejectedByArrival = new Map<string, string>();
    let checked = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), ADD_CHECK_TIMEOUT_MS);
    });
    const ask = async () => {
      for (let at = 0; at < numbers.length; at += SERIAL_LIMITS.batchRows) {
        const chunk = numbers.slice(at, at + SERIAL_LIMITS.batchRows);
        const data = await queryClient.fetchQuery(serialLookupManyQueryOptions(chunk));
        if (mountedRef.current) mergeLookupQcForms(data.found);
        found.push(...data.found);
      }
      checked = true;
      // Galat gerbang tidak memblokir (server tetap penegak saat simpan).
      for (let at = 0; at < gate.length; at += 100) {
        const items = gate.slice(at, at + 100);
        const results = await api('arrivals.checkSerials', { items });
        for (const [index, result] of results.entries()) {
          const target = items[index];
          if (target && !result.ok) {
            rejectedByArrival.set(
              `${target.itemId}|${target.serial}`,
              result.message ?? 'Tipe tidak cocok.',
            );
          }
        }
      }
    };
    try {
      await Promise.race([ask(), timeout]);
    } catch {
      // Ditambahkan tanpa dicek.
    } finally {
      clearTimeout(timer);
    }
    // Yang dibuang (draft dikosongkan) atau sudah diflush selagi menunggu tidak diterapkan lagi. Yang masuk selagi
    // menunggu ikut putaran berikutnya, kecuali pemeriksaan gagal.
    const taken = pendingRef.current.filter((entry) => !checked || batch.includes(entry));
    if (taken.length === 0) return;
    pendingRef.current = pendingRef.current.filter((entry) => !taken.includes(entry));
    const tally = tallyRef.current;
    let count = 0;
    const dropped = new Set<string>();
    // Dijalankan atas daftar terbaru: baris yang di-inject selagi menunggu server tetap ada.
    const merge = (current: StagingRow[]): StagingRow[] => {
      let added = current;
      for (const entry of taken) {
        const { rows: next, report } = applyAdd(added, entry);
        added = next;
        count += report.added;
        tally.duplicates += report.duplicates;
        tally.rejected.push(...report.rejected);
        tally.truncated ||= report.truncated;
        tally.warnings.push(...(report.warnings ?? []));
      }
      const known = new Set(current.map((row) => row.clientId));
      const asked = new Set(numbers);
      const next = checked ? applyLookupCounted(added, asked, found).rows : added;
      for (const row of touchedRows(current, next)) {
        const fresh = !known.has(row.clientId);
        const message = serialsOf(row)
          .map((serial) => rejectedByArrival.get(`${row.itemId}|${serial}`))
          .find((text) => text !== undefined);
        if (fresh && message !== undefined) {
          dropped.add(row.clientId);
          tally.arrival.push(message);
        } else if (fresh && isDuplicateNew(row)) {
          dropped.add(row.clientId);
          tally.recorded.push(row.serial);
        } else {
          const differences = storedDifferences(row);
          if (differences.length > 0) {
            tally.differences.push(`${row.serial} (${differences.join(', ')})`);
          }
          if (checked && serialsOf(row).every((serial) => asked.has(serial))) {
            lookedUpRef.current.add(lookupKeyOf(row));
          }
        }
      }
      return dropped.size > 0 ? next.filter((row) => !dropped.has(row.clientId)) : next;
    };
    setAllRows(merge);
    tally.added += Math.max(0, count - dropped.size);
    if (!mountedRef.current) return;
    setChecking(pendingRef.current.length);
    if (pendingRef.current.length === 0) announceTally();
  }

  function addText(text: string): ScanFeedback {
    const entry: PendingAdd = {
      text,
      defaults: defaults(),
      serialCount: item.serialCount ?? 1,
      pairMode: pair.mode,
      columnPhase: pair.columnPhase,
    };
    const before = projectedRows();
    const { rows: next, report } = applyAdd(before, entry);
    const described = describeAdd(report);
    const busy = pendingRef.current.length > 0;
    setSummary(null);
    if (touchedRows(before, next).length === 0) {
      if (busy) {
        tallyRef.current.duplicates += report.duplicates;
        tallyRef.current.rejected.push(...report.rejected);
        tallyRef.current.truncated ||= report.truncated;
      } else {
        announceAdd(described);
      }
      return described.feedback;
    }
    if (!busy && !navigator.onLine) {
      setAllRows((current) => applyAdd(current, entry).rows);
      announceAdd(described);
      return described.feedback;
    }
    pendingRef.current = [...pendingRef.current, entry];
    setChecking(pendingRef.current.length);
    setNotice(null);
    // Tautan rantai berikutnya jadi tanpa-kerja bila antreannya sudah terkuras putaran sebelumnya.
    addChainRef.current = addChainRef.current.then(checkPending).catch(() => undefined);
    return described.feedback;
  }

  // Handler baris stabil (hanya membaca `rowsRef`) agar `memo(RowView)` mencegah render ulang ribuan sel.
  const patchRow = useCallback(
    (clientId: string, change: (row: StagingRow) => StagingRow) => {
      if (sendingRows().has(clientId)) return;
      setAllRows((current) =>
        current.map((row) => (row.clientId === clientId ? change(row) : row)),
      );
    },
    [setAllRows],
  );
  const select = useCallback(
    (clientId: string, selected: boolean) =>
      patchRow(clientId, (row) => (row.selected === selected ? row : { ...row, selected })),
    [patchRow],
  );
  const selectAll = useCallback(
    (selected: boolean) =>
      setAllRows((current) =>
        current.map((row) => (sendingRows().has(row.clientId) ? row : { ...row, selected })),
      ),
    [setAllRows],
  );
  const selectMany = useCallback(
    (clientIds: readonly string[], selected: boolean) => {
      const target = new Set(clientIds.filter((id) => !sendingRows().has(id)));
      if (target.size === 0) return;
      setAllRows((current) =>
        current.map((row) =>
          target.has(row.clientId) && row.selected !== selected ? { ...row, selected } : row,
        ),
      );
    },
    [setAllRows],
  );

  const edit = useCallback(
    (clientId: string, patch: Partial<StagingRow>) => {
      patchRow(clientId, (row) => ({ ...clearOutcome(row), ...patch }));
    },
    [patchRow],
  );
  const changeVerdict = useCallback(
    (clientId: string, verdict: QcVerdict, failNote: string) => {
      patchRow(clientId, (row) => clearOutcome(applyRowVerdict(row, verdict, failNote)));
    },
    [patchRow],
  );
  const takenProblem = useCallback(
    (clientId: string, serial: string, serial2?: string): string | null => {
      const taken = (number: string) =>
        rowsRef.current.some((row) => row.clientId !== clientId && serialsOf(row).includes(number));
      return taken(serial) || (serial2 !== undefined && serial2 !== '' && taken(serial2))
        ? 'Serial sudah ada di tabel'
        : null;
    },
    [],
  );
  const commitSerial = useCallback(
    (clientId: string, serial: string, serial2?: string): string | null => {
      const problem = takenProblem(clientId, serial, serial2);
      if (problem !== null) return problem;
      const current = rowsRef.current.find((row) => row.clientId === clientId);
      if (
        current?.serial === serial &&
        (serial2 === undefined || serial2 === (current.serial2 ?? ''))
      ) {
        return null;
      }
      // Serial diganti: penanda Cek ulang milik serial lama dibuang; serial baru ditanyakan ulang ke server.
      patchRow(clientId, (row) => {
        const { existing: _old, attempted: _sent, ...rest } = clearOutcome(row);
        // Bukan lagi Cek ulang: stiker kembali ke bawaan (semua yang berlaku), seperti baris biasa.
        return {
          ...rest,
          serial,
          ...(serial2 !== undefined ? { serial2 } : {}),
          ...(row.existing ? { stickers: null } : {}),
        };
      });
      return null;
    },
    [takenProblem, patchRow],
  );
  // Dua nomor unit berpasangan diubah di tabel: slot yang tak berubah tak diperiksa terhadap dirinya sendiri.
  const commitPair = useCallback(
    (clientId: string, next: { serial: string; serial2: string }): string | null => {
      const taken = (number: string) =>
        number !== '' &&
        rowsRef.current.some((row) => row.clientId !== clientId && serialsOf(row).includes(number));
      if (taken(next.serial) || taken(next.serial2)) return 'Serial sudah ada di tabel';
      const current = rowsRef.current.find((row) => row.clientId === clientId);
      if (current?.serial === next.serial && (current.serial2 ?? '') === next.serial2) return null;
      patchRow(clientId, (row) => {
        const { existing: _old, attempted: _sent, ...rest } = clearOutcome(row);
        // SN 1 baris hasil inject Country Lock terkunci (perangkat sudah ter-inject): hanya SN 2 yang boleh berubah.
        const serial = row.source === 'countrylock' ? row.serial : next.serial;
        return { ...rest, serial, serial2: next.serial2 };
      });
      return null;
    },
    [patchRow],
  );
  // Membuang baris = foto draft barisnya ikut dibuang di server (upaya terbaik; sisanya disapu penjadwal).
  const dropRows = useCallback(
    (requested: ReadonlySet<string>) => {
      const ids = new Set([...requested].filter((id) => !sendingRows().has(id)));
      if (ids.size === 0) return;
      dropAmbiguousFor(ids);
      cancelRowUploads(ids);
      let dropped: StagingRow[] = [];
      setAllRows((current) => {
        dropped = current.filter((row) => ids.has(row.clientId));
        return removeRows(current, ids);
      });
      void discardProofPhotos(proofIdsOf(dropped));
    },
    [setAllRows, cancelRowUploads, dropAmbiguousFor],
  );
  const removeOne = useCallback((clientId: string) => dropRows(new Set([clientId])), [dropRows]);
  function changeMode(next: SerialRecordMode) {
    modeRef.current = next;
    setMode(next);
    setNotice(null);
  }
  // Baris Tipe berform yang belum mengisi form atau perlu isi ulang langsung membuka `QcFormDialog` (bila tidak ada
  // rujukan bermasalah atau blokir status serial); sesudahnya membuka `RowEditDialog` biasa.
  const openDetail = useCallback(
    (clientId: string) => {
      const row = rowsRef.current.find((entry) => entry.clientId === clientId);
      // Percobaan penyegaran awal bisa gagal karena gangguan jaringan sesaat: coba ulang saat baris dibuka.
      if (row && isQueryableItemId(row.itemId) && !attemptedItemIdsRef.current.has(row.itemId)) {
        refreshItemIds([row.itemId]);
      }
      const def = row ? effectiveQcFormsRef.current.get(row.itemId) : undefined;
      if (
        row &&
        def !== undefined &&
        (row.qcForm === undefined || row.needsFormRefill === true) &&
        (row.unresolved?.length ?? 0) === 0 &&
        existingProblem(row) === null &&
        modeProblem(row) === null &&
        !isDuplicateNew(row)
      ) {
        setQcRowId(clientId);
        return;
      }
      setDetailId(clientId);
    },
    [refreshItemIds],
  );

  function selectedIds(): Set<string> {
    return new Set(
      rowsRef.current
        .filter((row) => row.selected && !sendingRows().has(row.clientId))
        .map((row) => row.clientId),
    );
  }

  function clearSelectedOutcome(row: StagingRow): StagingRow {
    return row.selected ? clearOutcome(row) : row;
  }

  /**
   * Mengganti Item baris yang sudah ada di draft ke tipe yang tidak sesuai Barang Masuk ditolak (baris tetap utuh, foto
   * dan isian form tidak hilang): pesan tampil sebagai toast dan perubahan tidak diterapkan. Galat jaringan tidak memblokir.
   */
  async function arrivalRejectsItemChange(
    pairs: readonly { serial: string; itemId: string }[],
  ): Promise<boolean> {
    const items = pairs.filter((pair) => pair.serial.trim() !== '' && pair.itemId !== '');
    if (items.length === 0) return false;
    try {
      const results = await api('arrivals.checkSerials', { items: items.slice(0, 100) });
      const bad = results.find((result) => !result.ok);
      if (!bad) return false;
      toast.error(`${bad.message ?? 'Tipe tidak cocok'} Perubahan Tipe ditolak.`, {
        id: 'arrival-gate-record',
        duration: 10_000,
      });
      return true;
    } catch {
      return false;
    }
  }

  async function applyBulkEdit(patch: BulkPatch, itemQcForm?: SerialItemQcFormDto) {
    const ids = selectedIds();
    const newItemId = patch.itemId;
    if (newItemId !== undefined) {
      const pairs = rowsRef.current
        .filter((row) => ids.has(row.clientId) && row.itemId !== newItemId)
        .flatMap((row) => [
          { serial: row.serial, itemId: newItemId },
          { serial: row.serial2 ?? '', itemId: newItemId },
        ]);
      if (await arrivalRejectsItemChange(pairs)) return;
    }
    if (patch.itemId !== undefined) {
      attemptedItemIdsRef.current.add(patch.itemId);
      mergeItemQcForms([{ id: patch.itemId, qcForm: itemQcForm }]);
    }
    setAllRows((current) => applyBulk(current, ids, patch).map(clearSelectedOutcome));
    setNotice({ tone: 'info', text: `${selectedCount} baris diubah` });
    setBulkOpen(false);
  }

  function removeSelected() {
    dropRows(selectedIds());
    setRemoveOpen(false);
  }

  async function applyDetail(result: RowEditResult, accept: () => boolean) {
    if (detailId === null) return;
    const current = rowsRef.current.find((row) => row.clientId === detailId);
    if (
      current &&
      current.itemId !== result.item.itemId &&
      (await arrivalRejectsItemChange([
        { serial: result.serial, itemId: result.item.itemId },
        { serial: result.serial2 ?? '', itemId: result.item.itemId },
      ]))
    ) {
      return;
    }
    if (!accept()) return;
    if (result.item.itemId !== '' && result.item.qcForm !== undefined) {
      attemptedItemIdsRef.current.add(result.item.itemId);
      mergeItemQcForms([{ id: result.item.itemId, qcForm: result.item.qcForm }]);
    }
    // Serial, SN 2, dan Item ditulis dalam SATU patch, setelah gerbang Barang Masuk menerima Item barunya.
    const build = (row: StagingRow): StagingRow => {
      // Serial diganti: penanda Cek ulang milik serial lama dibuang. Mengisi SN 2 saja pada unit bernomor satu tidak
      // mengganti unit, jadi data tersimpan dipertahankan.
      const renumbered =
        result.serial !== row.serial ||
        (result.serial2 !== undefined &&
          result.serial2 !== (row.serial2 ?? '') &&
          !(row.existing && !unitHasTwo(row.existing)));
      const { existing: _old, ...unmarked } = row;
      const base: StagingRow = renumbered ? unmarked : row;
      const {
        unresolved: _unresolved,
        qcForm: _oldQcForm,
        needsFormRefill: _oldRefill,
        qcFormRequired: _oldReq,
        verdict: _oldVerdict,
        failNote: _oldFailNote,
        attempted: _sent,
        ...cleared
      } = clearOutcome(base);
      // Item bernomor satu: nomor ke-2 lama dibuang (pengguna sudah mengonfirmasi di dialog Ubah baris).
      const singleNow =
        result.serial2 === undefined &&
        (base.existing &&
        writesExisting({ existing: base.existing, mode: result.mode, buId: result.item.buId })
          ? !unitHasTwo(base.existing)
          : result.item.serialCount !== 2);
      const { serial2: _dropped, ...withoutSerial2 } = cleared;
      const rest = singleNow ? withoutSerial2 : cleared;
      return {
        ...rest,
        serial: result.serial,
        ...(result.serial2 !== undefined ? { serial2: result.serial2 } : {}),
        mode: result.mode,
        ...(result.item.itemId !== row.itemId
          ? { serialCount: result.item.serialCount === 2 ? (2 as const) : (1 as const) }
          : {}),
        itemId: result.item.itemId,
        itemLabel: result.item.itemLabel,
        buId: result.item.buId,
        buLabel: result.item.buLabel,
        // Minimum foto hanya dibawa bila item/BU diganti di dialog: tanpa itu nilai baris (mungkin baru disegarkan dari
        // server selagi dialog terbuka) tidak boleh ditimpa nilai usang dari keadaan awal dialog.
        ...(result.item.itemId !== row.itemId || result.item.buId !== row.buId
          ? { proofMin: result.item.proofMin }
          : {}),
        locationId: result.location.id,
        locationLabel: result.location.label,
        testDate: result.testDate,
        sample: result.sample,
        note: result.note,
        stickers: result.stickers,
        proofPhotos: result.proofPhotos,
        // Hasil form: Tipe diganti = dibuang (hasil milik form lama); selain itu isian terbaru dari dialog.
        ...(result.qcForm ? { qcForm: result.qcForm } : {}),
        ...(result.qcFormRequired ? { qcFormRequired: true as const } : {}),
        // Hasil baris tanpa Form QC (Lolos = bawaan, tanpa field).
        ...(!result.qcForm && result.verdict === 'fail'
          ? { verdict: 'fail' as const, failNote: result.failNote ?? '' }
          : {}),
      };
    };
    patchRow(detailId, (row) => {
      const next = build(row);
      // Penanda hanya dipertahankan, tak pernah dibuat: baris laporan menggantung cuma punya `sentKey`, dan `attempted`
      // membuatnya lolos dari pencarian sesudah halaman dimuat ulang. Isi yang berbeda dilepas saat Simpan (`sentKey`).
      const keep =
        row.attempted &&
        (sendKeyOf(next) === (row.sentKey ?? sendKeyOf(row)) ||
          (row.sentKey !== undefined &&
            next.serial === row.serial &&
            (next.serial2 ?? '') === (row.serial2 ?? '')));
      return keep ? { ...next, attempted: true } : next;
    });
    setDetailId(null);
  }

  async function handleImported(result: QcsnImport, fileName: string) {
    setImporting(true);
    forgetAnswers(result.rows.map((row) => row.clientId));
    try {
      const loadLocations = async () => {
        try {
          const data = await queryClient.fetchQuery(serialLocationOptionsQueryOptions());
          return toLocationOptions(data.locations);
        } catch {
          return null;
        }
      };
      const loadBus = async () => {
        try {
          const data = await queryClient.fetchQuery(serialBuOptionsQueryOptions());
          return data.businessUnits.map((bu) => ({ id: bu.id, code: bu.code, name: bu.name }));
        } catch {
          return null;
        }
      };
      const deps: VerifyDeps = {
        findItems: findItemLookups,
        stickersOf: async (itemId, buId) => {
          const data = await queryClient.fetchQuery(serialStickerOptionsQueryOptions(itemId, buId));
          return data.stickers.map((sticker) => ({ id: sticker.id, name: sticker.name }));
        },
        locations: await loadLocations(),
        buOptions: await loadBus(),
      };
      // Pindaian dan suntingan boleh terjadi selama verifikasi menunggu: hasilnya digabung ke tabel TERBARU.
      const snapshot = rowsRef.current;
      const first = fromQcsnRows(snapshot, result.rows, modeRef.current);
      const verified = await verifyImported(first.rows.slice(snapshot.length), deps);
      const additions: StagingRow[] = [];
      let skipped = first.skipped;
      let truncated = first.truncated;
      const merge = (latest: StagingRow[]): StagingRow[] => {
        const knownSerials = new Set(latest.map((row) => normalizeSerial(row.serial)));
        const knownIds = new Set(latest.map((row) => row.clientId));
        for (const row of verified.rows) {
          if (knownSerials.has(row.serial) || knownIds.has(row.clientId)) {
            skipped++;
          } else if (latest.length + additions.length >= SERIAL_LIMITS.tableRows) {
            skipped++;
            truncated = true;
          } else {
            additions.push(row);
          }
        }
        return [...latest, ...additions];
      };
      setAllRows(merge);
      // Serial yang sudah tercatat diperiksa sekarang: Catat Baru menolaknya, Cek Ulang menjadikannya baris cek ulang.
      await runLookup();
      const addedIds = new Set(additions.map((row) => row.clientId));
      const recorded = rowsRef.current.filter(
        (row) =>
          addedIds.has(row.clientId) &&
          isDuplicateNew(row) &&
          row.qcForm === undefined &&
          row.proofPhotos.length === 0,
      );
      if (recorded.length > 0) dropRows(new Set(recorded.map((row) => row.clientId)));
      const kept = rowsRef.current.filter((row) => addedIds.has(row.clientId));
      const rejected = additions.length - kept.length;
      const recheck = kept.filter((row) => isRecheck(row) && row.existing !== undefined);
      const parts = [`${fileName}: ${kept.length} baris baru`, `${skipped} dilewati (sudah ada)`];
      if (rejected > 0) parts.push(`${rejected} ditolak karena sudah tercatat`);
      const held = kept.filter((row) => modeProblem(row) !== null).length;
      if (held > 0) parts.push(recordedNote(held));
      else if (recheck.length > 0) parts.push(`${recheck.length} baris jadi Cek ulang`);
      const stuck = kept.filter((row) => isExistingBlocked(row, me.email)).length;
      if (stuck > 0) parts.push(`${stuck} tidak bisa dicek ulang (laporan aktif atau rusak)`);
      if (result.problems.length > 0) {
        parts.push(
          `${result.problems.length} bermasalah (${result.problems
            .slice(0, 3)
            .map((problem) => (problem.row === null ? problem.message : `baris ${problem.row}`))
            .join(', ')})`,
        );
      }
      if (verified.unresolved > 0) {
        parts.push(`${verified.unresolved} baris perlu dipilih ulang tipe, lokasi, atau stiker`);
      }
      if (verified.unverified > 0) {
        parts.push(`${verified.unverified} baris belum bisa diverifikasi (jaringan atau server)`);
      }
      if (verified.formRefill > 0) {
        parts.push(`${verified.formRefill} baris formnya berubah dan perlu diisi ulang`);
      }
      if (verified.formMissing > 0) {
        parts.push(`${verified.formMissing} baris belum memiliki isian Form QC`);
      }
      if (truncated) parts.push(`batas ${SERIAL_LIMITS.tableRows} baris draft tercapai`);
      if (result.warning) parts.push(result.warning);
      const warn =
        rejected > 0 ||
        held > 0 ||
        stuck > 0 ||
        result.problems.length > 0 ||
        verified.unresolved > 0 ||
        verified.unverified > 0 ||
        verified.formRefill > 0 ||
        verified.formMissing > 0 ||
        truncated ||
        result.warning !== null;
      setNotice({ tone: warn ? 'warn' : 'info', text: parts.join('; ') });
      setSummary(null);
    } finally {
      setImporting(false);
    }
  }

  // Penjaga klik ganda selama menunggu pencarian serial yang sudah ada (sebelum `saving` menyala).
  const preparingRef = useRef(false);
  const successToastRef = useRef(false);
  /** Simpan ditolak selagi ada unggahan foto berjalan atau gagal (pesan ditampilkan); true bila ditolak. */
  function rejectPendingUploads(): boolean {
    const current = proofUploadsRef.current;
    if (!current.busy && !current.hasFailed) return false;
    setNotice({
      tone: 'error',
      text: 'Masih ada foto yang diunggah atau gagal diunggah. Tunggu selesai atau buang dulu, lalu simpan.',
    });
    return true;
  }
  function finalizeAllSaved(
    external: boolean,
    tally: SaveSummary,
    reportsCreated: number,
  ): boolean {
    const savedCount = tally.created + tally.rechecked;
    const recheckedCount = tally.rechecked;
    const allSaved =
      tally.failed === 0 &&
      tally.duplicate === 0 &&
      tally.skipped === 0 &&
      rowsRef.current.length === 0;
    if (!mountedRef.current) {
      // Halaman sudah ditinggalkan: draft milik halaman ini basi. Baris tersimpan sudah dibuang `dropSavedRows`.
      return allSaved;
    }
    if (allSaved && (external || onAllSaved)) {
      if (!draftRef.current) saveDraftNow(ownerKey, [], 'new');
      successToastRef.current = true;
      toast.success(
        reportsCreated > 0
          ? recheckedCount > 0
            ? `Serial Number berhasil disimpan dan laporan rusak dibuat (${savedCount - recheckedCount} dibuat, ${recheckedCount} dicek ulang)`
            : 'Serial Number berhasil disimpan dan laporan rusak dibuat'
          : recheckedCount > 0
            ? `Serial Number berhasil disimpan (${savedCount - recheckedCount} dibuat, ${recheckedCount} dicek ulang)`
            : 'Serial Number berhasil disimpan',
        { id: SAVE_TOAST_ID },
      );
      if (!external) onAllSaved?.(savedCount);
    } else if (!allSaved) {
      // Ada baris gagal/ditolak/duplikat/dilewati: jangan pernah menyatakan berhasil penuh.
      const problems = tally.failed + tally.duplicate + tally.skipped;
      if (problems > 0) {
        successToastRef.current = true; // toast ini menggantikan toast progres
        const done = savedCount + reportsCreated;
        const duplicates =
          tally.duplicate > 0
            ? ` ${tally.duplicate} serial duplikat (sudah tercatat) dilewati.`
            : '';
        if (done === 0) {
          toast.error(
            `Tidak ada Serial Number yang tersimpan: ${problems} baris gagal atau ditolak (lihat kolom Hasil).${duplicates}`,
            { id: SAVE_TOAST_ID },
          );
        } else {
          (tally.duplicate > 0 ? toast.error : toast.warning)(
            `${done} Serial Number tersimpan, ${problems} baris gagal atau ditolak (lihat kolom Hasil).${duplicates}`,
            { id: SAVE_TOAST_ID },
          );
        }
      }
    }
    return allSaved;
  }

  /** Semua baris menunggu jawaban kiriman lama: "Simpan dulu" pada penjaga keluar tak boleh diam. */
  function warnAllSending(): boolean {
    const sent = sendingRows();
    if (rowsRef.current.length === 0 || !rowsRef.current.every((row) => sent.has(row.clientId))) {
      return false;
    }
    toast.warning('Baris masih dikirim. Tunggu sampai server menjawab, lalu simpan lagi.', {
      id: SAVE_TOAST_ID,
    });
    return true;
  }

  /** `external` = dipicu penjaga keluar halaman: pemanggil yang melanjutkan navigasi, jadi `onAllSaved` tak dipanggil. */
  async function handleSave(external = false): Promise<boolean> {
    // Serial yang masih diperiksa belum menjadi baris; `handleSaveLocked` menunggunya lalu memeriksa lagi.
    if (pendingRef.current.length === 0 && warnAllSending()) return false;
    if (saving || importing || preparingRef.current || !lockSave(saveToken)) return false;
    try {
      return await handleSaveLocked(external);
    } finally {
      unlockSave(saveToken);
    }
  }

  async function handleSaveLocked(external: boolean): Promise<boolean> {
    // Baris ini akan dikirim lagi: jawaban lama atasnya tak berlaku.
    if (!draftRef.current) forgetAnswers(rowsRef.current.map((row) => row.clientId));
    // Penambahan yang masih diperiksa ikut disimpan.
    if (pendingRef.current.length > 0) {
      preparingRef.current = true;
      try {
        await addChainRef.current;
      } finally {
        preparingRef.current = false;
      }
      if (warnAllSending()) return false;
    }
    if (rowsRef.current.length === 0) return false;
    successToastRef.current = false;
    toast.loading('Menyimpan Serial Number...', { id: SAVE_TOAST_ID });
    try {
      return await handleSaveInner(external);
    } finally {
      // Hasil sukses menimpa toast ini; selain itu (ada yang gagal/dilewati, notifikasi inline) toast progres ditutup.
      if (!successToastRef.current) toast.dismiss(SAVE_TOAST_ID);
    }
  }

  async function handleSaveInner(external: boolean): Promise<boolean> {
    if (saving || importing || preparingRef.current || rowsRef.current.length === 0) return false;
    // Dipicu penjaga keluar halaman: unggahan yang belum beres tidak boleh terlewat.
    if (rejectPendingUploads()) return false;

    // Kirim ulang dulu chunk laporan yang sebelumnya putus dengan galat tak pasti (menggunakan clientId idempoten
    // yang sama) SEBELUM `runLookup(true)`: jika server sebenarnya sudah menulis laporan, server mengembalikan laporan
    // yang sama secara idempoten dan barisnya bersih keluar dari draft tanpa tersangkut oleh cek "laporan aktif".
    const priorTally: SaveSummary = {
      created: 0,
      rechecked: 0,
      duplicate: 0,
      failed: 0,
      skipped: 0,
    };
    let priorReports = 0;
    const replayFailedIds = new Set<string>();
    // Satu titik untuk semua jalur ubah (dialog, massal, sel, foto, inject ulang): baris yang disunting sesudah terkirim
    // tidak dikirim sebagai kiriman ulang, dan laporan yang menunggu kirim ulang untuknya dibuang.
    const edited = new Set(
      rowsRef.current.filter((row) => detachEditedRow(row) !== row).map((row) => row.clientId),
    );
    if (edited.size > 0) {
      dropAmbiguousFor(edited);
      setAllRows((current) =>
        current.map((row) => (edited.has(row.clientId) ? detachEditedRow(row) : row)),
      );
    }
    const presentIds = new Set(rowsRef.current.map((row) => row.clientId));
    const toReplay = [...ambiguousReportChunksRef.current.values()].filter((chunk) =>
      chunk.rows.every((row) => presentIds.has(row.clientId)),
    );
    if (toReplay.length > 0) {
      setSaving(true);
      setNotice(null);
      setSummary(null);
      let replayStopped = false;
      const totalRows = toReplay.reduce((sum, chunk) => sum + chunk.rows.length, 0);
      let sentRows = 0;
      const release = markSending(
        toReplay.flatMap((chunk) => chunk.rows.map((row) => row.clientId)),
      );
      try {
        for (const [index, chunk] of toReplay.entries()) {
          setSaveProgress({
            done: sentRows,
            total: totalRows,
            batch: index + 1,
            batches: toReplay.length,
          });
          try {
            await createReport.mutateAsync(chunk.input);
            ambiguousReportChunksRef.current.delete(chunk.key);
            reportClientIdsRef.current.delete(chunk.key);
            if (chunk.input.photoIds.length > 0 && lastReportDraftRef.current) {
              lastReportDraftRef.current = { ...lastReportDraftRef.current, photoIds: [] };
            }
            const counted = countReportChunkRows(chunk);
            sentRows += chunk.rows.length;
            priorTally.created += counted.created;
            priorTally.rechecked += counted.rechecked;
            priorReports += 1;
            const savedIds = new Set(chunk.rows.map((row) => row.clientId));
            removeSavedRows(
              (current) =>
                detachRetargeted(current, chunk.rows, RETARGETED_SAVED_MESSAGE, true).filter(
                  (row) => !savedIds.has(row.clientId),
                ),
              chunk.rows,
              // Laporan rusak tidak membawa `inject`.
              true,
            );
          } catch (error) {
            if (splitRefusedReport(toReplay, index, error) > 0) continue;
            // Bagian pecahan belum tersimpan di sini: kirim ulang harus memakai clientId dan isi yang sama.
            if (isAmbiguousReportError(error)) {
              ambiguousReportChunksRef.current.set(chunk.key, chunk);
            } else {
              ambiguousReportChunksRef.current.delete(chunk.key);
              if (error instanceof ApiError && error.code === 'CONFLICT') {
                reportClientIdsRef.current.delete(chunk.key);
              }
              handOverReportPhotos(toReplay, index);
            }
            const message = describeError(error);
            if (isChunkScopedReportError(error)) {
              const failedChunkIds = new Set(chunk.rows.map((row) => row.clientId));
              const sent = new Map(chunk.rows.map((row) => [row.clientId, row]));
              for (const id of failedChunkIds) replayFailedIds.add(id);
              setAllRows((current) =>
                current.map((row) =>
                  failedChunkIds.has(row.clientId)
                    ? rejectedRow(row, sent.get(row.clientId), message)
                    : row,
                ),
              );
              priorTally.failed += chunk.rows.length;
              sentRows += chunk.rows.length;
              continue;
            }
            // Hanya baris yang ada saat Simpan ditekan: yang di-inject sesudahnya belum dikirim.
            const remaining = new Set(
              rowsRef.current
                .filter((row) => presentIds.has(row.clientId) && !replayFailedIds.has(row.clientId))
                .map((row) => row.clientId),
            );
            const refused = refusedIds(error, chunk.rows);
            setAllRows((current) =>
              current.map((row) =>
                remaining.has(row.clientId)
                  ? { ...(refused.has(row.clientId) ? unsent(row) : row), result: 'error', message }
                  : row,
              ),
            );
            priorTally.failed += remaining.size;
            setSummary(priorTally);
            setNotice({ tone: 'error', text: `Penyimpanan terhenti: ${message}` });
            replayStopped = true;
            break;
          }
        }
      } finally {
        release();
        setSaving(false);
        setSaveProgress(null);
      }
      if (replayStopped) return false;
      if (collectPendingFailedRows(rowsRef.current).length === 0) {
        lastReportDraftRef.current = null;
      }
      const remainingAfterReplay = rowsRef.current.filter(
        (row) => !replayFailedIds.has(row.clientId),
      );
      if (remainingAfterReplay.length === 0) {
        setSummary(priorTally);
        return finalizeAllSaved(external, priorTally, priorReports);
      }
      setSummary(priorTally);
    }

    preparingRef.current = true;
    let outcome: { failure: string | null; changed: number };
    try {
      // Orang lain bisa mencatat serial yang sama sejak terakhir ditanyakan: SEMUA baris ditanyakan ulang sekarang.
      // Baris Cek ulang yang berubah ditinjau dulu; baris Catat Baru yang ternyata sudah ada dilewati sebagai duplikat.
      // Baris chunk replay yang baru gagal chunk-scoped dikecualikan agar pesannya utuh.
      outcome = await runLookup(true, replayFailedIds.size > 0 ? replayFailedIds : undefined);
    } finally {
      preparingRef.current = false;
    }
    // Pencarian bisa memakan waktu dan tabel belum `saving` selama itu: foto yang baru mulai diunggah tak boleh terlewat.
    if (rejectPendingUploads()) return false;
    if (outcome.failure !== null) {
      setNotice({
        tone: 'error',
        text: `Pengecekan serial yang sudah tercatat gagal: ${outcome.failure}. Coba simpan lagi.`,
      });
      return false;
    }
    if (outcome.changed > 0) {
      // Status serial berubah pada saat Simpan: jangan langsung mengirim; pengguna meninjau baris yang berubah (lencana
      // Cek ulang atau pesan bermasalah di kolom Hasil, stiker, dan BU) lalu menekan Simpan lagi.
      const held = rowsRef.current.filter((row) => modeProblem(row) !== null).length;
      if (held > 0) {
        setNotice({ tone: 'error', text: recordedNote(held) });
        return false;
      }
      setNotice({
        tone: 'warn',
        text: `${outcome.changed} baris berubah karena ada serial yang kini sudah tercatat atau statusnya berubah (jadi Cek ulang atau bermasalah). Periksa baris itu (stiker dan BU), lalu tekan Simpan lagi.`,
      });
      return false;
    }
    if (rowsRef.current.length === 0) return false;
    const hasPrior = priorReports > 0 || replayFailedIds.size > 0;
    return saveRows(
      external,
      hasPrior
        ? { tally: priorTally, reportsCreated: priorReports, skipIds: replayFailedIds }
        : undefined,
    );
  }

  // Peringatan scan ulang (hanya saat Simpan): resolver menunggu pilihan pengguna di dialog.
  // Konfirmasi Simpan (satu dialog): ringkasan isian, dan daftar cek ulang bila ada (keputusan pemilik 2026-11-28).
  const [saveConfirm, setSaveConfirm] = useState<{
    summary: SaveConfirmSummary;
    warnings: RescanWarning[];
    repeats: StagingRow[];
  } | null>(null);
  const rescanResolveRef = useRef<((proceed: boolean) => void) | null>(null);
  function confirmSave(
    summary: SaveConfirmSummary,
    warnings: RescanWarning[],
    repeats: StagingRow[],
  ): Promise<boolean> {
    // Sudah dilepas: tak ada yang menjawab, dan kunci simpan draft tak boleh tertahan.
    if (!mountedRef.current) return Promise.resolve(false);
    return new Promise((resolve) => {
      rescanResolveRef.current = resolve;
      setSaveConfirm({ summary, warnings, repeats });
    });
  }
  function answerRescan(proceed: boolean) {
    const resolve = rescanResolveRef.current;
    rescanResolveRef.current = null;
    setSaveConfirm(null);
    resolve?.(proceed);
  }
  // Laporan rusak wajib untuk baris baru "Tidak lolos": dialog tampil SEBELUM mengirim apa pun; batal = batal semua.
  const [reportAsk, setReportAsk] = useState<{
    units: PendingFailedUnit[];
    initial: QcReportFormData | null;
  } | null>(null);
  const reportResolveRef = useRef<((data: QcReportFormData | null) => void) | null>(null);
  // Nilai terakhir form laporan dipertahankan selama retry agar pengguna tak perlu mengetik ulang.
  const lastReportDraftRef = useRef<QcReportFormData | null>(null);
  function askReport(
    units: PendingFailedUnit[],
    initial: QcReportFormData | null,
  ): Promise<QcReportFormData | null> {
    if (!mountedRef.current) return Promise.resolve(null);
    return new Promise((resolve) => {
      reportResolveRef.current = resolve;
      setReportAsk({ units, initial });
    });
  }
  function answerReport(data: QcReportFormData | null) {
    const resolve = reportResolveRef.current;
    reportResolveRef.current = null;
    setReportAsk(null);
    resolve?.(data);
  }
  useEffect(
    () => () => {
      reportResolveRef.current?.(null);
      reportResolveRef.current = null;
    },
    [],
  );
  // Progres simpan per batch (`toBatches`, maks. 200 baris): ditampilkan selama kiriman berjalan.
  const [saveProgress, setSaveProgress] = useState<{
    done: number;
    total: number;
    batch: number;
    batches: number;
  } | null>(null);
  useEffect(
    () => () => {
      rescanResolveRef.current?.(false);
      rescanResolveRef.current = null;
    },
    [],
  );

  /** Memuat default stiker baris yang belum dipilih dan menandai baris yang pilihannya tak bisa dimuat (sebelum konfirmasi). */
  async function prepareSave(
    current: StagingRow[],
  ): Promise<{ sendIds: Set<string>; skipped: number } | null> {
    // Hanya baris yang ada saat Simpan ditekan yang dikirim; pindaian yang masuk sesudahnya menunggu simpan berikutnya.
    const sendIds = new Set(current.map((row) => row.clientId));
    let skipped = 0;
    // Baris yang pilihan stikernya belum dimuat memakai bawaan: semua stiker yang berlaku.
    const pending = new Map<string, ReturnType<typeof stickerPairOf>>();
    for (const row of current) {
      const pair = stickerPairOf(row, me.email);
      if (row.stickers === null) pending.set(pair.key, pair);
    }
    const entries = [...pending];
    const settled = await Promise.allSettled(
      entries.map(([, pair]) =>
        queryClient.fetchQuery(
          serialStickerOptionsQueryOptions(pair.itemId, pair.buId, pair.serialId, pair.recorder),
        ),
      ),
    );
    const defaultsByPair = new Map<string, { stickerId: string; name: string; qty: number }[]>();
    const badPairs = new Set<string>();
    for (const [index, outcome] of settled.entries()) {
      const key = entries[index]?.[0] ?? '';
      if (outcome.status === 'fulfilled') {
        defaultsByPair.set(
          key,
          outcome.value.stickers.map((sticker) => ({
            stickerId: sticker.id,
            name: sticker.name,
            qty: sticker.defaultQty,
          })),
        );
      } else if (isReferenceError(outcome.reason)) {
        badPairs.add(key);
      } else {
        // Gangguan jaringan atau server: tidak ada baris yang ditandai salah; seluruh simpan dihentikan.
        setNotice({
          tone: 'error',
          text: `Stiker yang berlaku gagal dimuat: ${describeError(outcome.reason)}`,
        });
        return null;
      }
    }
    setAllRows((current) =>
      current.map((row) => {
        if (!sendIds.has(row.clientId) || row.stickers !== null) return row;
        const { key } = stickerPairOf(row, me.email);
        if (badPairs.has(key)) {
          sendIds.delete(row.clientId);
          skipped++;
          return {
            ...clearOutcome(row),
            unresolved: ['item'] as ('item' | 'location' | 'stickers')[],
          };
        }
        // Item/BU berganti selagi dimuat: pasangan barunya belum ditanyakan, jadi tetap `null` (bukan tanpa stiker).
        const defaults = defaultsByPair.get(key);
        return defaults ? { ...row, stickers: defaults } : row;
      }),
    );

    return { sendIds, skipped };
  }

  async function saveRows(
    external: boolean,
    prior?: { tally: SaveSummary; reportsCreated: number; skipIds?: ReadonlySet<string> },
  ): Promise<boolean> {
    const current = rowsRef.current.filter(
      (row) => !prior?.skipIds?.has(row.clientId) && !sendingRows().has(row.clientId),
    );
    if (current.length === 0 && !prior) return false;
    // F6: baris Cek ulang Tidak lolos di BU yang tak bisa ditulis / nonaktif ditandai sendiri tanpa menahan baris lain.
    const unreportableReasons = new Map<string, string>();
    for (const row of current) {
      const problem = existingFailReportProblem(row, me);
      if (problem !== null) unreportableReasons.set(row.clientId, problem);
    }
    // Catat Baru yang ternyata sudah tercatat: dilewati (tetap di tabel), baris lain tetap disimpan.
    const duplicateIds = new Set(current.filter(isDuplicateNew).map((row) => row.clientId));
    if (duplicateIds.size > 0) {
      setAllRows((current) =>
        current.map((row) =>
          duplicateIds.has(row.clientId)
            ? { ...row, result: 'duplicate', message: `Serial sudah tercatat. ${RECORDED_HINT}` }
            : row,
        ),
      );
    }
    const eligible = current.filter(
      (row) => !unreportableReasons.has(row.clientId) && !duplicateIds.has(row.clientId),
    );
    if (unreportableReasons.size > 0) {
      setAllRows((current) =>
        current.map((row) => {
          const problem = unreportableReasons.get(row.clientId);
          return problem !== undefined ? { ...row, result: 'invalid', message: problem } : row;
        }),
      );
      if (eligible.length === 0) {
        if (prior) {
          setSummary({
            ...prior.tally,
            failed: prior.tally.failed + unreportableReasons.size,
          });
        }
        const text =
          unreportableReasons.size === 1
            ? ([...unreportableReasons.values()][0] ?? '')
            : `${unreportableReasons.size} baris Tidak lolos tidak bisa dilaporkan dari sini karena BU unit tak bisa ditulis atau tidak aktif; lihat kolom Hasil.`;
        setNotice({ tone: 'error', text });
        return false;
      }
    }
    if (eligible.length === 0 && duplicateIds.size > 0) {
      const tally: SaveSummary = {
        ...(prior?.tally ?? { created: 0, rechecked: 0, failed: 0, skipped: 0, duplicate: 0 }),
      };
      tally.duplicate += duplicateIds.size;
      setSummary(tally);
      return finalizeAllSaved(external, tally, prior?.reportsCreated ?? 0);
    }
    const held = eligible.filter((row) => modeProblem(row) !== null).length;
    if (held > 0) {
      setNotice({ tone: 'error', text: recordedNote(held) });
      return false;
    }
    const blocked = eligible.filter(
      (row) =>
        (row.unresolved?.length ?? 0) > 0 ||
        row.itemId === '' ||
        row.buId === '' ||
        row.locationId === '' ||
        !isIsoDate(row.testDate) ||
        (row.proofMin ?? 0) > row.proofPhotos.length ||
        isExistingBlocked(row, me.email) ||
        // Dua baris untuk unit yang sama: satu-satunya konflik yang bisa menulis ganda bila lolos (server hanya
        // menjaganya dalam satu permintaan); konflik lain ditolak server, jadi cukup tanda visual.
        row.message === SAME_UNIT_MESSAGE ||
        (!writesExisting(row) && (row.serialCount === 2) !== ((row.serial2 ?? '') !== '')) ||
        row.needsFormRefill === true ||
        rowFailNoteMissing(row) ||
        ((row.qcFormRequired === true || effectiveQcFormsRef.current.has(row.itemId)) &&
          row.qcForm === undefined),
    );
    if (blocked.length > 0) {
      setNotice({
        tone: 'error',
        text: `${blocked.length} baris belum lengkap atau tidak bisa dicek ulang (tipe, lokasi, tanggal uji, Form QC, foto bukti, atau status serial); lihat kolom Hasil.`,
      });
      return false;
    }
    // Default stiker dimuat sebelum konfirmasi agar ringkasan memuat stiker yang akan tertempel.
    const prepared = await prepareSave(eligible);
    if (!prepared) return false;
    const sendRows = rowsRef.current.filter((row) => prepared.sendIds.has(row.clientId));
    if (sendRows.length === 0) return false;
    const rescans = findRescanWarnings(eligible);
    // Konfirmasi selalu muncul sebelum kirim; cek ulang (bila ada) digabung di dialog yang sama.
    {
      preparingRef.current = true;
      let proceed: boolean;
      try {
        proceed = await confirmSave(
          saveConfirmSummaryOf(sendRows),
          rescans,
          sendRows.filter(isRepeatRecheck),
        );
      } finally {
        preparingRef.current = false;
      }
      if (!proceed) return false;
      // Pengguna bisa menyunting/menunggu foto selama dialog terbuka (modal, jadi tak lazim): periksa ulang unggahan.
      if (rejectPendingUploads()) return false;
    }
    const { sendIds, skipped } = prepared;
    const rowsToSend = rowsRef.current.filter((row) => sendIds.has(row.clientId));
    const failedRows = collectPendingFailedRows(rowsToSend);
    const failIds = new Set(failedRows.map((row) => row.clientId));
    const batchRows = rowsToSend.filter((row) => !failIds.has(row.clientId));
    // Baris "Tidak lolos" (baru maupun cek ulang): dialog laporan rusak WAJIB sebelum mengirim apa pun. Batal = batal seluruh kiriman.
    let reportData: QcReportFormData | null = null;
    if (failedRows.length > 0) {
      preparingRef.current = true;
      try {
        reportData = await askReport(toPendingFailedUnits(failedRows), lastReportDraftRef.current);
      } finally {
        preparingRef.current = false;
      }
      if (!reportData || !mountedRef.current) return false;
      if (rejectPendingUploads()) return false;
      lastReportDraftRef.current = reportData;
    }
    // Inject ulang Country Lock dapat mengganti baris selagi stiker dimuat atau dialog terbuka: ringkasan sudah basi.
    const latest = new Map(rowsRef.current.map((row) => [row.clientId, row]));
    const changed = eligible.some((was) => {
      if (!sendIds.has(was.clientId)) return false;
      const now = latest.get(was.clientId);
      // `stickers: null` di sini = baris berganti lalu kembali: `toRowInput` akan melempar.
      // Suntingan selagi Simpan menunggu (pencarian atau konfirmasi) pada baris yang sudah pernah terkirim: batal, Simpan
      // berikutnya melepas `clientId` lama.
      return (
        !now || now.stickers === null || !sameSendTarget(was, now) || detachEditedRow(now) !== now
      );
    });
    if (changed) {
      setNotice({
        tone: 'error',
        text: 'Baris berubah selagi menunggu konfirmasi. Periksa lalu Simpan lagi.',
      });
      return false;
    }
    setSaving(true);
    setNotice(null);
    setSummary(null);
    let reportsCreated = prior?.reportsCreated ?? 0;
    const tally: SaveSummary = {
      created: prior?.tally.created ?? 0,
      rechecked: prior?.tally.rechecked ?? 0,
      duplicate: (prior?.tally.duplicate ?? 0) + duplicateIds.size,
      failed: (prior?.tally.failed ?? 0) + unreportableReasons.size,
      skipped: (prior?.tally.skipped ?? 0) + skipped,
    };
    const release = markSending(rowsToSend.map((row) => row.clientId));
    try {
      const reportChunks =
        reportData === null ? [] : buildNewReportChunks(failedRows, reportData, reportClientIdFor);
      // `saveBatch.mode` berlaku per permintaan: kelompokkan menurut mode baris.
      const batches = (['new', 'recheck'] as const).flatMap((rowMode) =>
        toBatches(
          batchRows.filter((row) => (row.mode ?? 'new') === rowMode),
          SERIAL_LIMITS.batchRows,
          SAVE_BATCH_MAX_BYTES,
          toRowInput,
        ).map((chunk) => ({ rows: chunk, mode: rowMode })),
      );
      const totalRows = failedRows.length + batchRows.length;
      let totalSteps = reportChunks.length + batches.length;
      let step = 0;
      let sentRows = 0;
      let stopped = false;
      let chunkFailures = 0;

      // Kirim kelompok laporan rusak lebih dulu (atomik per LP): galat terbatas pada satu chunk tidak menghentikan
      // chunk laporan lain maupun baris Lolos (`saveBatch`), sedangkan galat umum/jaringan menghentikan batch.
      for (const [index, chunk] of reportChunks.entries()) {
        step += 1;
        setSaveProgress({ done: sentRows, total: totalRows, batch: step, batches: totalSteps });
        try {
          await createReport.mutateAsync(chunk.input);
          ambiguousReportChunksRef.current.delete(chunk.key);
          reportClientIdsRef.current.delete(chunk.key);
          if (chunk.input.photoIds.length > 0 && lastReportDraftRef.current) {
            lastReportDraftRef.current = { ...lastReportDraftRef.current, photoIds: [] };
          }
          const counted = countReportChunkRows(chunk);
          sentRows += chunk.rows.length;
          tally.created += counted.created;
          tally.rechecked += counted.rechecked;
          reportsCreated += 1;
          const savedIds = new Set(chunk.rows.map((row) => row.clientId));
          removeSavedRows(
            (current) =>
              detachRetargeted(current, chunk.rows, RETARGETED_SAVED_MESSAGE, true).filter(
                (row) => !savedIds.has(row.clientId),
              ),
            chunk.rows,
            true,
          );
        } catch (error) {
          const parts = splitRefusedReport(reportChunks, index, error);
          if (parts > 0) {
            totalSteps += parts;
            continue;
          }
          if (isAmbiguousReportError(error)) {
            ambiguousReportChunksRef.current.set(chunk.key, chunk);
          } else {
            handOverReportPhotos(reportChunks, index);
            ambiguousReportChunksRef.current.delete(chunk.key);
            if (error instanceof ApiError && error.code === 'CONFLICT') {
              reportClientIdsRef.current.delete(chunk.key);
            }
          }
          const message = describeError(error);
          if (isChunkScopedReportError(error)) {
            const failedChunkIds = new Set(chunk.rows.map((row) => row.clientId));
            const sent = new Map(chunk.rows.map((row) => [row.clientId, row]));
            setAllRows((current) =>
              current.map((row) =>
                failedChunkIds.has(row.clientId)
                  ? rejectedRow(row, sent.get(row.clientId), message)
                  : row,
              ),
            );
            tally.failed += chunk.rows.length;
            sentRows += chunk.rows.length;
            chunkFailures += 1;
            continue;
          }
          const remaining = new Set([
            ...reportChunks.slice(index).flatMap((rest) => rest.rows.map((row) => row.clientId)),
            ...batchRows.map((row) => row.clientId),
          ]);
          const inFlight = new Map(
            isAmbiguousReportError(error) ? chunk.rows.map((row) => [row.clientId, row]) : [],
          );
          const refused = refusedIds(error, chunk.rows);
          if (!mountedRef.current && !draftRef.current) {
            markAttemptedRows(ownerKey, [...inFlight.values()], message, false);
          }
          setAllRows((current) =>
            current.map((row) => {
              if (!remaining.has(row.clientId)) return row;
              const sent = inFlight.get(row.clientId);
              return {
                ...(refused.has(row.clientId) ? unsent(row) : row),
                result: 'error',
                message,
                ...(sent ? { sentKey: sendKeyOf(sent) } : {}),
              };
            }),
          );
          tally.failed += remaining.size;
          setNotice({ tone: 'error', text: `Penyimpanan terhenti: ${message}` });
          stopped = true;
          break;
        }
      }

      if (!stopped) {
        if (chunkFailures === 0) lastReportDraftRef.current = null;
        for (const [index, { rows: batch, mode: batchMode }] of batches.entries()) {
          step += 1;
          setSaveProgress({ done: sentRows, total: totalRows, batch: step, batches: totalSteps });
          try {
            const output = await saveBatch.mutateAsync({
              rows: batch.map(toRowInput),
              mode: batchMode,
            });
            sentRows += batch.length;
            for (const result of output.results) {
              if (result.result === 'created') tally.created++;
              else if (result.result === 'rechecked') tally.rechecked++;
              else if (result.result === 'duplicate') tally.duplicate++;
              else tally.failed++;
            }
            const saved = new Set(
              output.results
                .filter((entry) => entry.result === 'created' || entry.result === 'rechecked')
                .map((entry) => entry.clientId),
            );
            const sent = new Map(batch.map((row) => [row.clientId, row]));
            removeSavedRows(
              (current) =>
                applyResults(
                  detachRetargeted(
                    current,
                    batch.filter((row) => saved.has(row.clientId)),
                    RETARGETED_SAVED_MESSAGE,
                    true,
                  ),
                  output.results,
                ).map((row) => {
                  const was = sent.get(row.clientId);
                  return was && row.message !== undefined
                    ? { ...row, message: rejectionFor(was, row, row.message) }
                    : row;
                }),
              batch,
            );
          } catch (error) {
            const message = describeError(error);
            const remaining = new Set(
              batches.slice(index).flatMap((rest) => rest.rows.map((row) => row.clientId)),
            );
            // Hanya potongan yang sedang dikirim yang mungkin sudah tersimpan di server.
            const inFlight = new Map(
              isAmbiguousReportError(error) ? batch.map((row) => [row.clientId, row]) : [],
            );
            if (!mountedRef.current && !draftRef.current) {
              markAttemptedRows(ownerKey, [...inFlight.values()], message, true);
            }
            setAllRows((current) =>
              detachRetargeted(current, batch, message, false, isAmbiguousReportError(error)).map(
                (row) =>
                  remaining.has(row.clientId)
                    ? {
                        ...row,
                        result: 'error',
                        message,
                        ...attemptOf(inFlight.get(row.clientId)),
                      }
                    : row,
              ),
            );
            tally.failed += remaining.size;
            setNotice({ tone: 'error', text: `Penyimpanan terhenti: ${message}` });
            break;
          }
        }
      }

      setSummary(tally);
    } finally {
      release();
      setSaving(false);
      setSaveProgress(null);
    }
    return finalizeAllSaved(external, tally, reportsCreated);
  }
  if (handleRef) handleRef.current = { save: () => handleSave(true) };

  const importExportProps = {
    rows,
    disabled: saving || importing,
    onImported: (result: QcsnImport, name: string) => void handleImported(result, name),
    onImportFailed: (message: string) =>
      setNotice({ tone: 'error', text: `Impor gagal: ${message}` }),
    onExported: ({ exported, skipped }: { exported: number; skipped: number }) =>
      setNotice({
        tone: skipped > 0 ? 'warn' : 'info',
        text:
          skipped > 0
            ? `${exported} baris diekspor; ${skipped} baris belum lengkap tidak diekspor`
            : `${exported} baris diekspor`,
      }),
  };
  function clearDraftRows() {
    setClearOpen(false);
    pendingRef.current = [];
    tallyRef.current = emptyTally();
    setChecking(0);
    const removable = rowsRef.current.filter((row) => !sendingRows().has(row.clientId));
    cancelRowUploads(removable.map((row) => row.clientId));
    void discardProofPhotos(proofIdsOf(removable));
    reportClientIdsRef.current.clear();
    ambiguousReportChunksRef.current.clear();
    lastReportDraftRef.current = null;
    setAllRows((current) => current.filter((row) => sendingRows().has(row.clientId)));
    if (!draftRef.current) {
      const left = rowsRef.current;
      saveDraftNow(ownerKey, left, left.length === 0 ? 'new' : modeRef.current);
    }
    setNotice(null);
    setSummary(null);
  }
  /** Ponsel: pindai lewat tombol kamera yang sudah ada di kolom scan (satu pemilik dialog kamera). */
  function openCameraScan() {
    document
      .querySelector<HTMLButtonElement>(
        '[data-tour="serial-scan"] button[aria-label="Scan dengan kamera"]',
      )
      ?.click();
  }

  const hasFailed = rows.some((row) => row.result === 'error');
  // Selagi halaman ini sendiri menyimpan, seluruh form sudah terkunci.
  const lockedIds = saving ? undefined : sending;
  const openRows = useMemo(
    () => (lockedIds?.size ? rows.filter((row) => !lockedIds.has(row.clientId)) : rows),
    [rows, lockedIds],
  );

  const saveLabel = saving ? (
    <BusyLabel>Menyimpan…</BusyLabel>
  ) : hasFailed ? (
    'Coba lagi'
  ) : (
    `Simpan ${openRows.length} serial`
  );
  const arrivalTargets = useMemo(
    () =>
      (active ? rows : []).flatMap((row) =>
        row.itemId === ''
          ? []
          : [row.serial, row.serial2 ?? '']
              .filter((serial) => serial.trim() !== '')
              .map((serial) => ({ serial, itemId: row.itemId })),
      ),
    [rows, active],
  );
  const arrival = useArrivalSerialCheck(arrivalTargets);
  const { messageOf: arrivalMessageOf } = arrival;
  const failReportProblems = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of rows) {
      const problem =
        modeProblem(row) ??
        existingFailReportProblem(row, me) ??
        firstArrivalMessage(arrivalMessageOf, [row.serial, row.serial2 ?? ''], row.itemId);
      if (problem !== null) map.set(row.clientId, problem);
    }
    return map;
  }, [rows, me, arrivalMessageOf]);
  const heldCount = openRows.filter((row) => modeProblem(row) !== null).length;
  // Duplikat Catat Baru dilewati saat Simpan, jadi tidak menahan tombol.
  const sendable = openRows.filter((row) => !isDuplicateNew(row));
  const arrivalBlockedCount = openRows.filter(
    (row) =>
      row.itemId !== '' &&
      firstArrivalMessage(arrivalMessageOf, [row.serial, row.serial2 ?? ''], row.itemId) !== null,
  ).length;
  // Serial yang tipenya tidak sesuai Barang Masuk TIDAK boleh masuk draft: begitu hasil cek tiba, barisnya dibuang dan
  // alasannya ditampilkan sebagai toast (berlaku untuk semua jalur tambah: scan, ketik, tempel, kamera). Baris asal
  // Country Lock (serial terkunci) dibiarkan dan tetap ditandai di tabel.
  useEffect(() => {
    if (!active) return;
    const ids = new Set<string>();
    let first: string | null = null;
    for (const row of rowsRef.current) {
      // Baris terkunci diperiksa lagi begitu kuncinya lepas (efek ini jalan tiap render).
      if (row.itemId === '' || row.source === 'countrylock' || sendingRows().has(row.clientId)) {
        continue;
      }
      const message = firstArrivalMessage(
        arrivalMessageOf,
        [row.serial, row.serial2 ?? ''],
        row.itemId,
      );
      if (message === null) continue;
      ids.add(row.clientId);
      first ??= message;
    }
    if (first === null) return;
    dropRows(ids);
    toast.error(
      ids.size > 1
        ? `${first} (+${ids.size - 1} serial lain ditolak dan tidak ditambahkan)`
        : `${first} Serial tidak ditambahkan.`,
      { id: 'arrival-gate-record', duration: 10_000 },
    );
  });
  const blockedCount = sendable.filter(
    (row) =>
      rowStatus(row, {
        formRequired: effectiveQcForms.has(row.itemId),
        failReportProblem: failReportProblems.get(row.clientId) ?? null,
        ownEmail: me.email,
      }).tone !== 'ok',
  ).length;
  const formRefillCount = sendable.filter((row) => row.needsFormRefill === true).length;
  const formMissingCount = sendable.filter(
    (row) =>
      row.needsFormRefill !== true &&
      (row.qcFormRequired === true || effectiveQcForms.has(row.itemId)) &&
      row.qcForm === undefined,
  ).length;
  const failNoteMissingCount = sendable.filter(rowFailNoteMissing).length;
  const formBlockedCount = formRefillCount + formMissingCount + failNoteMissingCount;
  // Unit berpasangan yang SN ke-2-nya belum diisi menahan Simpan (server menolak unit tak lengkap).
  const incompletePairs = incompleteCount(sendable);
  // Slot yang berikutnya diisi scan (hanya item pair terpilih): disorot di tabel dan ditulis di petunjuk.
  const pairTarget =
    item.serialCount === 2 ? pairSlotTarget(rows, item.itemId, pair.mode, pair.columnPhase) : null;
  const activeSlot = pairTarget
    ? { clientId: rows[pairTarget.index]?.clientId ?? '', slot: pairTarget.slot }
    : null;

  const uploadsNote = uploadsBlocked ? (
    <p role="status" className="text-xs text-muted-foreground">
      {uploadsPending} foto masih diunggah atau gagal; selesaikan, ulangi, atau buang dulu.
    </p>
  ) : null;
  const formBlockedText =
    formRefillCount > 0 && formMissingCount > 0
      ? `${formMissingCount} baris Form QC belum diisi dan ${formRefillCount} baris perlu diisi ulang; buka baris untuk melengkapi.`
      : formRefillCount > 0
        ? `${formRefillCount} baris Form QC berubah; buka baris untuk mengisi ulang sebelum menyimpan.`
        : formMissingCount > 0
          ? `${formMissingCount} baris Form QC belum diisi; buka baris untuk melengkapi sebelum menyimpan.`
          : null;
  const formBlockedNote = formBlockedText ? (
    <p role="status" className="text-xs text-warning-text">
      {formBlockedText}
    </p>
  ) : null;
  const blockedNote =
    heldCount > 0 ? (
      <p role="status" className="text-xs text-warning-text">
        {recordedNote(heldCount)}
      </p>
    ) : blockedCount > 0 && formBlockedText === null ? (
      <p className="text-xs text-muted-foreground">
        {blockedCount} baris perlu dilengkapi atau diperbaiki.
      </p>
    ) : null;

  const rowDialogs = (
    <>
      {detailRow && !saving ? (
        <RowEditDialog
          // Dibuka sebelum pencarian serial selesai lalu barisnya menjadi Cek ulang: dialog dipasang ulang dari baris baru.
          key={`${detailRow.clientId}|${detailRow.existing?.id ?? ''}`}
          row={detailRow}
          showStamp
          proof={proofSession}
          qcDefinition={effectiveQcForms.get(detailRow.itemId)}
          recorder={
            isForeignRow(detailRow, me.email) ? (detailRow.recorder ?? undefined) : undefined
          }
          checkSerial={(serial, serial2) => takenProblem(detailRow.clientId, serial, serial2)}
          onClose={() => setDetailId(null)}
          onApply={applyDetail}
        />
      ) : null}
      {qcRow && qcRowDef && !saving ? (
        <QcFormDialog
          key={`${qcRow.clientId}|${qcRowDef.versionId}|${qcRow.existing?.qcResult?.versionId ?? ''}`}
          mode="edit"
          item={{
            itemId: qcRow.itemId,
            itemLabel: qcRow.itemLabel,
            buId: qcRow.buId,
            buLabel: qcRow.buLabel,
            locationLabel: qcRow.locationLabel,
          }}
          serials={
            qcRow.serialCount === 2 && (qcRow.serial2 ?? '') !== ''
              ? [qcRow.serial, qcRow.serial2 ?? '']
              : [qcRow.serial]
          }
          definition={qcRowDef}
          initial={qcRow.qcForm}
          recheckSeed={
            qcRow.qcForm === undefined &&
            isRecheck(qcRow) &&
            qcRow.existing?.itemId === qcRow.itemId
              ? qcRow.existing?.qcResult
              : undefined
          }
          formChangedNotice={
            qcRow.needsFormRefill
              ? 'Form QC berubah sejak berkas dibuat. Periksa jawaban yang terbawa lalu simpan ulang.'
              : undefined
          }
          proofMin={qcRow.proofMin ?? 0}
          onCancel={() => setQcRowId(null)}
          onDone={(result) => {
            patchRow(qcRow.clientId, (row) => {
              const {
                needsFormRefill: _done,
                verdict: _rowVerdict,
                failNote: _rowFailNote,
                ...cleared
              } = clearOutcome(row);
              return {
                ...cleared,
                qcForm: result.qcForm,
                qcFormRequired: true,
              };
            });
            setQcRowId(null);
          }}
        />
      ) : null}
    </>
  );

  const selectionBar = !saving ? (
    <SelectionBar
      count={selectedCount}
      onEdit={() => setBulkOpen(true)}
      onRemove={() => setRemoveOpen(true)}
      onClear={() => selectAll(false)}
    />
  ) : null;
  const draftList = (
    <DraftList
      desktop={desktop}
      {...(listOnly ? { pageSize: 100 } : {})}
      active={active}
      rows={rows}
      disabled={saving}
      lockedIds={lockedIds}
      onSelect={select}
      onSelectAll={selectAll}
      onSelectMany={selectMany}
      onEdit={edit}
      onVerdict={changeVerdict}
      onCommitSerial={commitSerial}
      onCommitPair={commitPair}
      activeSlot={activeSlot}
      onOpenDetail={openDetail}
      onRemove={removeOne}
      showStamp
      defaultStickers={defaultStickers}
      ownEmail={me.email}
      qcFormByItem={effectiveQcForms}
      failReportProblems={failReportProblems}
      uploadEntries={proofUploads.entries}
      onUploadFiles={uploadFiles}
      onRetryUpload={retryUpload}
      onCancelUpload={cancelUpload}
    />
  );
  const bulkDialog =
    bulkOpen && selectedCount > 0 && !saving ? (
      <BulkEditDialog
        open
        count={selectedCount}
        serial2Count={serial2HolderCount(
          rows,
          new Set(rows.filter((row) => row.selected).map((row) => row.clientId)),
        )}
        onApply={applyBulkEdit}
        onClose={() => setBulkOpen(false)}
      />
    ) : null;
  const removeDialog = (
    <ConfirmRemoveDialog
      open={removeOpen && selectedCount > 0 && !saving}
      count={selectedCount}
      photoCount={selectedPhotoCount}
      onConfirm={removeSelected}
      onCancel={() => setRemoveOpen(false)}
    />
  );

  const body = (
    <div
      className={cn('space-y-5', barVisible && SELECTION_BAR_SPACE_CLASS)}
      data-selection-space={barVisible ? 'on' : undefined}
    >
      {hideTitle || frame ? null : <h1 className="text-xl font-semibold">Catat Serial Number</h1>}

      <section
        aria-label="Default"
        className="space-y-3 rounded-lg border p-4"
        data-tour="serial-defaults"
      >
        <h2 className="text-sm font-semibold">Default</h2>
        <p className="text-xs text-muted-foreground">
          Dipakai untuk serial yang ditambahkan setelah ini; baris yang sudah ada tidak berubah.
        </p>
        <fieldset disabled={saving}>
          <legend className="mb-1.5 text-sm font-medium">Mode catat</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {RECORD_MODES.map((option) => (
              <label
                key={option.value}
                className={cn(
                  'flex cursor-pointer items-start gap-2 rounded-md border p-3',
                  mode === option.value && 'border-primary bg-primary/5',
                )}
              >
                <input
                  type="radio"
                  name={modeName}
                  className="mt-0.5 size-4 shrink-0 accent-primary"
                  checked={mode === option.value}
                  onChange={() => changeMode(option.value)}
                />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium">{option.label}</span>
                  <span className="block text-xs text-muted-foreground">{option.description}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1.5">
            <SerialLocationField
              id="default-location"
              required
              label="Lokasi"
              value={location.id}
              valueLabel={location.label}
              onChange={(id, label) => setLocation({ id, label })}
              disabled={locked !== null}
            />
            {locked ? (
              <p className="text-xs text-muted-foreground" data-testid="default-location-lock">
                {locked.source === 'active'
                  ? `Terkunci ke lokasi aktif: ${locked.label}. Ganti lewat pemilih lokasi di header.`
                  : `Hanya satu lokasi yang bisa dipilih: ${locked.label}.`}
              </p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="default-date" required>
              Tanggal uji
            </Label>
            <Input
              id="default-date"
              aria-required="true"
              type="date"
              value={testDate}
              onChange={(event) => setTestDate(event.target.value)}
            />
          </div>
          <ItemBuField
            idPrefix="default"
            label="Tipe"
            buFieldLabel="Business Unit"
            required
            value={item}
            onChange={(next) => {
              // Item/BU bawaan diganti: pilihan stiker lama tidak berlaku, kembali ke semua tercentang.
              if (next.itemId !== item.itemId || next.buId !== item.buId) setStickerChoice(null);
              if (next.itemId !== '') {
                attemptedItemIdsRef.current.add(next.itemId);
                mergeItemQcForms([{ id: next.itemId, qcForm: next.qcForm }]);
              }
              setItem(next);
            }}
          />
          <div className="flex items-end gap-2 pb-1.5">
            <Checkbox
              id="default-sample"
              checked={sample}
              onCheckedChange={(on) => setSample(on === true)}
            />
            <Label htmlFor="default-sample">Sample</Label>
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <StickerChecklist
              idPrefix="default"
              state={applicable.state}
              options={applicable.options}
              chosen={stickerChoice ?? defaultStickerChoice(applicable.options)}
              onChange={setStickerChoice}
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <SerialNoteField id="default-note" label="Catatan" value={note} onChange={setNote} />
          </div>
        </div>
      </section>

      <div data-tour="serial-scan">
        <SerialScanInput
          id="serial-scan"
          label="Scan atau tempel serial (satu per baris)"
          onSubmit={addText}
          isKnown={isKnownSerial}
          onCameraSaved={summarizeCameraSave}
          cameraCapacity={draftCapacity}
          disabled={gated}
          strict={strict}
          cameraPair={
            item.serialCount === 2
              ? { mode: pair.mode, onModeChange: pair.setMode, itemLabel: item.itemLabel }
              : undefined
          }
          autoFocus
        />
        {gated ? (
          <p role="status" className="mt-1 text-xs text-warning-text">
            Isi Default dulu: {missing.join(', ')}.
          </p>
        ) : null}
        {item.serialCount === 2 ? (
          <div className="mt-2 flex flex-wrap items-end gap-3" data-slot="pair-mode">
            <div className="w-56">
              <Select
                id="pair-mode"
                label="Cara scan serial pair"
                value={pair.mode}
                options={[
                  { value: 'pairwise', label: 'Berpasangan (SN 1, SN 2, ...)' },
                  { value: 'columns', label: 'Per kolom (semua SN 1, lalu SN 2)' },
                ]}
                onValueChange={(next) => pair.setMode(next === 'columns' ? 'columns' : 'pairwise')}
              />
            </div>
            {pair.mode === 'columns' ? (
              <Button
                type="button"
                variant="outline"
                color="primary"
                size="sm"
                disabled={pair.columnPhase === 2}
                onClick={pair.startColumn2}
              >
                {pair.columnPhase === 2 ? 'Mengisi kolom SN 2' : 'Mulai kolom SN 2'}
              </Button>
            ) : null}
            <p role="status" className="pb-2 text-xs text-muted-foreground">
              {pairTarget
                ? `Berikutnya: baris ${pairTarget.index + 1}, SN ${pairTarget.slot}`
                : pair.mode === 'columns' && pair.columnPhase === 2
                  ? 'Semua SN 2 sudah terisi'
                  : 'Berikutnya: baris baru, SN 1'}
              {incompletePairs > 0 ? ` · ${incompletePairs} unit belum lengkap` : ''}
            </p>
          </div>
        ) : null}
      </div>

      {checking > 0 ? (
        <p role="status" className="text-xs text-muted-foreground">
          Memeriksa serial…
        </p>
      ) : null}

      {saveProgress ? (
        <div className="space-y-1.5" role="status" aria-live="polite">
          <div
            role="progressbar"
            aria-label="Kemajuan penyimpanan"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={
              saveProgress.total > 0
                ? Math.round((saveProgress.done / saveProgress.total) * 100)
                : 0
            }
            className="h-2 w-full overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full bg-primary transition-all"
              style={{
                width: `${saveProgress.total > 0 ? Math.round((saveProgress.done / saveProgress.total) * 100) : 0}%`,
              }}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Menyimpan {saveProgress.done} dari {saveProgress.total} serial (batch{' '}
            {saveProgress.batch} dari {saveProgress.batches}). Jangan tutup halaman ini.
          </p>
        </div>
      ) : null}
      {notice ? (
        <p
          role="status"
          className={`rounded-md border px-3 py-2 text-sm ${NOTICE_CLASS[notice.tone]}`}
        >
          {notice.text}
        </p>
      ) : null}
      {(draft ? draft.saveFailed === true : draftFailed) ? (
        <p
          role="alert"
          className="rounded-md border border-warning-text/35 bg-warning-text/10 px-3 py-2 text-sm"
        >
          Draft tidak tersimpan otomatis (penyimpanan perangkat penuh atau diblokir). Simpan atau
          ekspor berkas .qcsn supaya hasil scan tidak hilang.
        </p>
      ) : null}

      {selectionBar}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Draft ({rows.length} baris)</h2>
        {desktop ? (
          <div className="flex flex-wrap items-center gap-2">
            <ImportExportBar {...importExportProps} />
            {frame && rows.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                color="primary"
                size="sm"
                disabled={saving}
                onClick={() => setClearOpen(true)}
              >
                Kosongkan draft
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div data-tour="serial-draft">
        {rows.length === 0 ? (
          <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
            Belum ada serial. Scan, ketik lalu Enter, tempel, atau impor berkas .qcsn.
          </p>
        ) : (
          draftList
        )}
      </div>

      {summary ? (
        <p role="status" className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
          Dibuat {summary.created},{' '}
          {summary.rechecked > 0 ? `${summary.rechecked} dicek ulang, ` : ''}
          duplikat {summary.duplicate}, gagal {summary.failed}.
          {summary.skipped > 0
            ? ` ${summary.skipped} baris tidak dikirim: tipe atau Business Unit-nya sudah tidak berlaku.`
            : ''}
          {rows.length > 0 ? ' Baris yang tersisa masih ada di draft.' : ''}
        </p>
      ) : null}

      {frame ? (
        // Simpan, Batal, kamera, dan Impor/Ekspor ada di bar `FormPage`; di sini hanya alasan Simpan ditahan.
        <>
          {uploadsNote}
          {formBlockedNote}
          {blockedNote}
        </>
      ) : desktop ? (
        <div className="flex flex-wrap items-center gap-3" data-tour="serial-save">
          {rows.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              color="primary"
              size="sm"
              disabled={saving}
              onClick={() => setClearOpen(true)}
            >
              Kosongkan draft
            </Button>
          ) : null}
          {uploadsBlocked ? (
            <span role="status" className="text-xs text-muted-foreground">
              {uploadsPending} foto masih diunggah atau gagal; selesaikan, ulangi, atau buang dulu.
            </span>
          ) : null}
          {formBlockedText ? (
            <span role="status" className="text-xs text-warning-text">
              {formBlockedText}
            </span>
          ) : null}
          {blockedNote}
          <Button
            type="button"
            className="ml-auto"
            disabled={
              saving ||
              importing ||
              openRows.length === 0 ||
              uploadsBlocked ||
              incompletePairs > 0 ||
              formBlockedCount > 0 ||
              heldCount > 0
            }
            onClick={() => void handleSave()}
          >
            {saveLabel}
          </Button>
        </div>
      ) : (
        <>
          {uploadsNote}
          {formBlockedNote}
          {blockedNote}
          {/* Ponsel: Simpan selalu terlihat tanpa gulir. Saat mode pilih, bar aksi pilihan mengambil alih tepi bawah. */}
          {selectedCount === 0 && selectMode === null ? (
            <StickyActionBar label="Aksi draft" placement="inline">
              <div data-tour="serial-save" className="flex w-full items-center gap-2">
                <ImportExportBar
                  compact
                  onClearDraft={() => setClearOpen(true)}
                  {...importExportProps}
                />
                <Button
                  type="button"
                  variant="outline"
                  color="primary"
                  size="icon"
                  aria-label="Pindai dengan kamera"
                  disabled={gated || saving}
                  onClick={openCameraScan}
                >
                  <ScanBarcode aria-hidden />
                </Button>
                <Button
                  type="button"
                  className="flex-1"
                  disabled={
                    saving ||
                    importing ||
                    openRows.length === 0 ||
                    uploadsBlocked ||
                    incompletePairs > 0 ||
                    formBlockedCount > 0 ||
                    heldCount > 0
                  }
                  onClick={() => void handleSave()}
                >
                  {saveLabel}
                </Button>
              </div>
            </StickyActionBar>
          ) : null}
        </>
      )}

      {rowDialogs}
      {bulkDialog}
      {reportAsk ? (
        <QcReportDialog
          units={reportAsk.units}
          initial={reportAsk.initial}
          onConfirm={(data) => answerReport(data)}
          onCancel={() => answerReport(null)}
        />
      ) : null}
      <RescanWarningDialog
        open={saveConfirm !== null}
        warnings={saveConfirm?.warnings ?? []}
        summary={saveConfirm?.summary}
        repeats={saveConfirm?.repeats ?? []}
        onContinue={() => answerRescan(true)}
        onCancel={() => answerRescan(false)}
      />
      <ConfirmClearDraftDialog
        open={clearOpen && rows.length > 0 && !saving}
        count={rows.length}
        photoCount={draftPhotoCount}
        onConfirm={clearDraftRows}
        onCancel={() => setClearOpen(false)}
      />
      {removeDialog}
    </div>
  );

  if (listOnly) {
    return (
      <div className={cn('space-y-2', barVisible && SELECTION_BAR_SPACE_CLASS)}>
        {notice ? (
          <p
            role="status"
            className={`rounded-md border px-3 py-2 text-sm ${NOTICE_CLASS[notice.tone]}`}
          >
            {notice.text}
          </p>
        ) : null}
        {selectionBar}
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Belum ada serial di draft.</p>
        ) : (
          draftList
        )}
        {rowDialogs}
        {bulkDialog}
        {removeDialog}
      </div>
    );
  }
  if (!frame) return body;
  // Ponsel: bar bawah `FormPage` = Batal + (kamera, Impor/Ekspor) + Simpan; saat mode pilih bar itu diganti bar aksi pilihan.
  const mobileExtra = (
    <>
      <ImportExportBar compact onClearDraft={() => setClearOpen(true)} {...importExportProps} />
      <Button
        type="button"
        variant="outline"
        color="primary"
        size="icon"
        aria-label="Pindai dengan kamera"
        disabled={gated || saving}
        onClick={openCameraScan}
      >
        <ScanBarcode aria-hidden />
      </Button>
    </>
  );
  return (
    <FormPage
      formId={frame.formId}
      title={frame.title}
      onCancel={frame.onCancel}
      submitting={saving}
      submitLabel={hasFailed ? 'Coba lagi' : `Simpan ${openRows.length} serial`}
      busyText="Menyimpan…"
      submitDisabled={
        importing ||
        openRows.length === 0 ||
        uploadsBlocked ||
        incompletePairs > 0 ||
        arrivalBlockedCount > 0 ||
        formBlockedCount > 0 ||
        heldCount > 0
      }
      saveTour="serial-save"
      extra={desktop ? undefined : mobileExtra}
      hideMobileBar={selectedCount > 0 || selectMode !== null}
    >
      {/* `<form>` kosong di luar isi: Enter pada kolom scan tidak mengirim form; hanya tombol Simpan yang mengirim. */}
      <form
        id={frame.formId}
        aria-hidden="true"
        hidden
        onSubmit={(event) => {
          event.preventDefault();
          void handleSave();
        }}
      />
      {body}
    </FormPage>
  );
}
