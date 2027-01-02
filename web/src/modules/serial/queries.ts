import type { IdBatchInput } from '@shared/batch';
import type {
  AddSerialReportUnitsInput,
  ApplyStickersBatchInput,
  CreateSerialReportInput,
  GetSerialOutput,
  ListSerialItemOptionsInput,
  RemoveSerialReportUnitsInput,
  ReplaceSerialProofInput,
  SaveSerialBatchInput,
  SaveSerialServiceSettingsInput,
  SaveSerialSettingsInput,
  SerialActInput,
  SerialCaseListInput,
  SerialCaseListOutput,
  SerialDto,
  SerialHistoryInput,
  SerialHistoryOutput,
  SerialListInput,
  SerialListOutput,
  SerialQcResultDto,
  SerialReportActBatchInput,
  SerialReportDetailDto,
  SerialReportListInput,
  SerialReportListOutput,
  SerialReportNewInput,
  SerialReportServiceBatchInput,
  SerialSummaryDto,
  UpdateSerialBatchInput,
  UpdateSerialInput,
  UpdateSerialReportInput,
  UpdateSerialReportUnitInput,
} from '@shared/contract';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  useMutation,
  useMutationState,
  useQueryClient,
} from '@tanstack/react-query';
import { DEFAULT_REFETCH_INTERVAL_MS } from '@/app/query-client';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api/api-error';
import { markStale } from '@/lib/query-cache';
import { accessKeys } from '@/modules/access/queries';
import { stickerKeys } from '@/modules/sticker/keys';
import { serialKeys } from './keys';

export type SerialListFilter = Omit<SerialListInput, 'cursor'>;

/** Daftar serial berkursor (kursor server); filter dan pencarian dikerjakan server. TIDAK masuk whitelist `query-persist`. */
export function serialListQueryOptions(filter: SerialListFilter = {}) {
  return infiniteQueryOptions({
    queryKey: serialKeys.page(filter),
    queryFn: ({ pageParam }) =>
      api('serials.list', { ...filter, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: SerialListOutput) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    // Cap foto digambar di latar: muat ulang lebih cepat selama ada yang masih diproses.
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) =>
        page.items.some((item) => (item.proofPendingCount ?? 0) > 0),
      )
        ? 5_000
        : DEFAULT_REFETCH_INTERVAL_MS,
  });
}

/** Riwayat satu serial (tab linimasa): kursor = `seq` terakhir; `counts` ikut di tiap halaman. */
export type SerialHistoryFilter = Omit<SerialHistoryInput, 'cursor'>;

export function serialHistoryInfiniteQueryOptions(input: SerialHistoryFilter) {
  return infiniteQueryOptions({
    queryKey: serialKeys.historyPage(input.id, input.group ?? 'all', input.caseId ?? ''),
    queryFn: ({ pageParam }) =>
      api('serials.history', { ...input, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: SerialHistoryOutput) => last.nextCursor ?? undefined,
  });
}

/** Pengaturan penerima surel Serial Number rusak (global; hanya pengelola di semua BU). */
export function serialSettingsQueryOptions() {
  return queryOptions({
    queryKey: serialKeys.settings,
    queryFn: () => api('serialSettings.get', null),
    retry: false,
  });
}

/** Pengaturan lokasi tim servis (global; hanya pengelola). */
export function serialServiceSettingsQueryOptions() {
  return queryOptions({
    queryKey: serialKeys.serviceSettings,
    queryFn: () => api('serialServiceSettings.get', null),
    retry: false,
  });
}

/** Lokasi servis efektif (kosong di pengaturan = semua lokasi aktif); hanya bagi `serial: edit`. */
export function serialServiceLocationsQueryOptions(enabled = true) {
  return queryOptions({
    queryKey: serialKeys.serviceLocations,
    queryFn: () => api('serials.serviceLocations', null),
    enabled,
    staleTime: 60_000,
  });
}

/** Pencarian Serial Number untuk Lapor Rusak (BU yang boleh ditulis); selalu segar (status serial berubah-ubah). */
export function serialLookupQueryOptions(serial: string) {
  return queryOptions({
    queryKey: serialKeys.lookup(serial),
    queryFn: () => api('serials.lookup', { serial }),
    enabled: serial.trim() !== '',
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

/** Nasib tiap baris impor bila disimpan sekarang (maks. `SERIAL_LIMITS.batchRows` per permintaan). */
/** Berkas 10.000 baris = 50 pratinjau; tanpa batas, semuanya dikirim bersamaan. */
const PREVIEW_PARALLEL = 3;
let previewActive = 0;
const previewWaiting: (() => void)[] = [];

async function limitedPreview<T>(signal: AbortSignal, job: () => Promise<T>): Promise<T> {
  while (previewActive >= PREVIEW_PARALLEL) {
    await new Promise<void>((resolve) => previewWaiting.push(resolve));
  }
  previewActive++;
  try {
    // BU atau berkas sudah berganti selagi antre.
    signal.throwIfAborted();
    return await job();
  } finally {
    previewActive--;
    previewWaiting.shift()?.();
  }
}

export function serialImportPreviewQueryOptions(
  buId: string,
  rows: readonly { serial: string; serial2?: string; testDate: string }[],
) {
  return queryOptions({
    queryKey: [...serialKeys.all, 'importPreview', buId, rows] as const,
    queryFn: ({ signal }) =>
      limitedPreview(signal, () => api('serials.importPreview', { buId, rows: [...rows] })),
    networkMode: 'always',
    // Selama kuncinya sama (BU dan isi baris), kueri yang sempat dimatikan (gerbang Barang Masuk) tidak diulang.
    // Tidak menjadi basi sesudah simpan: halaman tak memakai pratinjau lagi, dan `gcTime: 0` membuangnya begitu baris
    // dikosongkan atau halaman ditutup.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    retry: false,
    refetchInterval: false,
    refetchOnWindowFocus: false,
  });
}

/**
 * Serial yang sudah tercatat, dicari sekaligus untuk draft Catat (maks. `SERIAL_LIMITS.batchRows` per permintaan;
 * pemanggil memecahnya). Selalu segar: status serial (laporan aktif, Rusak) berubah-ubah.
 */
export function serialLookupManyQueryOptions(serials: readonly string[]) {
  return queryOptions({
    queryKey: serialKeys.lookupMany(serials),
    queryFn: () => api('serials.lookupMany', { serials: [...serials] }),
    // Selalu jalankan juga saat onlineManager offline agar gagal jaringan langsung ke error (tidak paused/pending).
    networkMode: 'always',
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

/** Daftar laporan berkursor; filter dikerjakan server. TIDAK masuk whitelist `query-persist`. */
export type SerialCaseFilter = Omit<SerialCaseListInput, 'cursor'>;

export function serialCaseListQueryOptions(filter: SerialCaseFilter = {}) {
  return infiniteQueryOptions({
    queryKey: serialKeys.casePage(filter),
    queryFn: ({ pageParam }) =>
      api('serialCases.list', { ...filter, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: SerialCaseListOutput) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
}

/** Detail satu laporan (View `/serial/reports/$caseId`); tak terbaca/terhapus/tak ada = `NOT_FOUND`. */
export function serialCaseDetailQueryOptions(id: string) {
  return queryOptions({
    queryKey: serialKeys.caseOne(id),
    queryFn: () => api('serialCases.get', { id }),
  });
}

/** Daftar Laporan Rusak banyak unit (satu baris per LP induk). */
export type SerialReportFilter = Omit<SerialReportListInput, 'cursor'>;

export function serialReportListQueryOptions(filter: SerialReportFilter = {}) {
  return infiniteQueryOptions({
    queryKey: serialKeys.reportPage(filter),
    queryFn: ({ pageParam }) =>
      api('serialReports.list', { ...filter, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: SerialReportListOutput) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
}

/** Detail satu LP banyak unit; menerima id `serial_reports` maupun legacy `serial_cases.id`. */
export function serialReportDetailQueryOptions(id: string) {
  return queryOptions({
    queryKey: serialKeys.reportOne(id),
    queryFn: () => api('serialReports.get', { id }),
  });
}

export function serialDetailQueryOptions(id: string) {
  return queryOptions({
    queryKey: serialKeys.one(id),
    queryFn: () => api('serials.get', { id }),
  });
}

/** Kunci cache hasil Form QC (satu entri per id hasil); di bawah awalan `serial` agar ikut kebijakan cache serial. */
const qcResultKey = (id: string) => ['serial', 'qc-result', id] as const;

/** Satu hasil Form QC lengkap (dialog "Lihat hasil" untuk hasil lama; foto bukti dan nomor unit ikut). */
export function serialQcResultQueryOptions(id: string) {
  return queryOptions({
    queryKey: qcResultKey(id),
    queryFn: () => api('serialQcResults.get', { id }),
  });
}

/** Menyegarkan detail serial dan hasil QC itu setelah buat ulang PDF atau cabut tautan (status langsung terlihat). */
function refreshQcResult(queryClient: QueryClient, result: SerialQcResultDto): void {
  void queryClient.invalidateQueries({ queryKey: serialKeys.one(result.serialId) });
  void queryClient.invalidateQueries({ queryKey: qcResultKey(result.id) });
  markStale(queryClient, serialKeys.history(result.serialId), accessKeys.audit);
}

/** Membuat ulang PDF hasil QC (`serial: manage`); status kembali `pending` dan tautan publik tetap sama. */
export function useRegenerateQcPdf() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api('serialQcResults.regenerate', { id }),
    onSuccess: (result) => refreshQcResult(queryClient, result),
  });
}

/** Mencabut tautan publik hasil QC (`serial: manage`); tautan lama tidak berfungsi lagi. */
export function useRevokeQcLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api('serialQcResults.revoke', { id }),
    onSuccess: (result) => refreshQcResult(queryClient, result),
  });
}
/** Opsi item untuk pemilih pencatat serial: pencarian di server (hanya item pada BU yang boleh ditulis). */
export function serialItemOptionsQueryOptions(query: string) {
  return queryOptions({
    queryKey: serialKeys.itemOptions(query),
    queryFn: () => api('serials.itemOptions', { ...(query === '' ? {} : { query }), limit: 20 }),
  });
}

/** Pemeriksaan teks kolom Tipe pada impor (maks. 200 teks per permintaan). */
export function serialTypeCheckQueryOptions(texts: readonly string[]) {
  return queryOptions({
    queryKey: ['serial', 'typeCheck', [...texts]] as const,
    queryFn: () => api('serials.typeCheck', { types: [...texts] }),
    // Hanya berubah bila pengguna mengubah Tipe; jangan ikut muat ulang berkala bawaan.
    staleTime: 5 * 60_000,
    refetchInterval: false,
  });
}

/** Item menurut id (verifikasi impor `.qcsn`): server mengembalikan tepat item yang ada dan terlihat bagi pengguna (maks. 50 id). */
export function serialItemsByIdQueryOptions(itemIds: readonly string[]) {
  const input: ListSerialItemOptionsInput = { itemIds: [...itemIds] };
  return queryOptions({
    queryKey: serialKeys.itemsById(itemIds),
    queryFn: () => api('serials.itemOptions', input),
  });
}

/** Pencatat serial untuk filter "Pencatat" (server mulai 2 karakter; kurang dari itu = daftar awal tanpa pencarian). */
export function serialCreatorOptionsQueryOptions(query: string) {
  // Istilah efektif: kurang dari 2 karakter tidak dikirim, jadi sama dengan daftar awal (kunci cache yang sama).
  const trimmed = query.trim();
  const term = trimmed.length >= 2 ? trimmed : '';
  return queryOptions({
    queryKey: serialKeys.creatorOptions(term),
    queryFn: () =>
      api('serials.creatorOptions', { ...(term !== '' ? { query: term } : {}), limit: 20 }),
    // Daftar pencatat jarang berubah: tanpa polling 30 dtk bawaan.
    staleTime: CREATOR_OPTIONS_STALE_MS,
    refetchInterval: false,
  });
}

const CREATOR_OPTIONS_STALE_MS = 5 * 60_000;

/** Nama pencatat menurut email (nama nilai terpilih yang belum pernah dimuat; maks. 20). */
export function serialCreatorsByIdQueryOptions(emails: readonly string[]) {
  return queryOptions({
    queryKey: serialKeys.creatorsById(emails),
    queryFn: () => api('serials.creatorOptions', { ids: [...emails] }),
    staleTime: CREATOR_OPTIONS_STALE_MS,
    refetchInterval: false,
  });
}

/** Semua lokasi aktif untuk pemilih lokasi serial (bukan lokasi penugasan pengguna: spek §3 butir 3). */
export function serialLocationOptionsQueryOptions() {
  return queryOptions({
    queryKey: serialKeys.locationOptions,
    queryFn: () => api('serials.locationOptions', null),
    staleTime: 5 * 60_000,
  });
}

/**
 * Semua BU aktif yang boleh dipilih saat mencatat serial (bukan hanya BU item; spek Catat wajib foto butir N): pilihan
 * field BU di form Catat, Ubah baris, dan Ubah massal.
 */
export function serialBuOptionsQueryOptions() {
  return queryOptions({
    queryKey: serialKeys.buOptions,
    queryFn: () => api('serials.buOptions', null),
    staleTime: 5 * 60_000,
  });
}

/**
 * Stiker yang berlaku bagi (item, BU): bahan daftar centang stiker. `serialId` HANYA untuk baris/dialog Cek ulang
 * (serial yang sudah ada): server lalu tidak menuntut item aktif dan terlihat. Tanpa `serialId` tidak dikirim.
 * `recorder` = pencatat baris bila bukan akun yang masuk: daftarnya menurut hak orang itu. Buktinya hanya ada di badan
 * permintaan, tidak di kunci query atau URL.
 */
export function serialStickerOptionsQueryOptions(
  itemId: string,
  buId: string,
  serialId?: string,
  recorder?: { email: string; proof: string },
) {
  const key = serialKeys.stickerOptions(itemId, buId, serialId);
  return queryOptions({
    queryKey: recorder ? [...key, recorder.email] : key,
    queryFn: () => {
      const input = { itemId, buId, ...(serialId ? { serialId } : {}) };
      return recorder
        ? api('serials.rowStickerOptions', { ...input, recorder: recorder.proof })
        : api('serials.stickerOptions', input);
    },
    enabled: itemId !== '' && buId !== '',
  });
}

export function toSerialSummary(serial: SerialDto): SerialSummaryDto {
  return {
    id: serial.id,
    buId: serial.buId,
    buCode: serial.buCode,
    ...(serial.buName === undefined ? {} : { buName: serial.buName }),
    serial: serial.serial,
    ...(serial.serial2 === undefined ? {} : { serial2: serial.serial2 }),
    itemId: serial.itemId,
    itemLabel: serial.itemLabel,
    testDate: serial.testDate,
    sample: serial.sample,
    locationId: serial.locationId,
    locationName: serial.locationName,
    status: serial.status,
    custody: serial.custody,
    transitToLocationId: serial.transitToLocationId,
    transitToLocationName: serial.transitToLocationName,
    transitOn: serial.transitOn,
    openCaseNumber: serial.openCaseNumber,
    ...(serial.openReportId === undefined
      ? serial.openCase?.reportId
        ? { openReportId: serial.openCase.reportId }
        : {}
      : { openReportId: serial.openReportId }),
    hasProofPhotos: serial.hasProofPhotos,
    proofProblemCount: serial.proofProblemCount,
    ...(serial.proofPendingCount === undefined
      ? {}
      : { proofPendingCount: serial.proofPendingCount }),
    createdAt: serial.createdAt,
  };
}

/** Baris yang sudah termuat di daftar mana pun diganti di tempat (posisinya ditentukan server, jadi tidak disisipkan). */
function patchLists(queryClient: QueryClient, saved: SerialDto): void {
  const summary = toSerialSummary(saved);
  queryClient.setQueriesData<InfiniteData<SerialListOutput, string | undefined>>(
    { queryKey: serialKeys.list },
    (current) =>
      current
        ? {
            ...current,
            pages: current.pages.map((page) => ({
              ...page,
              items: page.items.map((entry) => (entry.id === summary.id ? summary : entry)),
            })),
          }
        : current,
  );
}

/** Hasil server dipasang ke detail dan daftar; linimasa (kejadian baru) dimuat ulang bila detailnya sedang terbuka. */
function applySaved(queryClient: QueryClient, saved: SerialDto): void {
  queryClient.setQueryData<GetSerialOutput>(serialKeys.one(saved.id), (current) =>
    current ? { ...current, serial: saved } : current,
  );
  patchLists(queryClient, saved);
  void queryClient.invalidateQueries({ queryKey: serialKeys.one(saved.id) });
  // Aksi/ubah data menambah entri riwayat: tab yang sedang terbuka dimuat ulang, tab lain ditandai basi.
  void queryClient.invalidateQueries({ queryKey: serialKeys.history(saved.id) });
  // Status Serial kini, penutup, dan hasil laporan ikut berubah: detail laporan dan daftar Laporan dimuat ulang.
  void queryClient.invalidateQueries({ queryKey: serialKeys.cases });
  void queryClient.invalidateQueries({ queryKey: serialKeys.reports });
}

/** Membuang id dari SEMUA halaman daftar serial yang sudah termuat (hapus/pulihkan: baris pindah tampilan). */
function dropFromLists(queryClient: QueryClient, ids: readonly string[]): void {
  const gone = new Set(ids);
  queryClient.setQueriesData<InfiniteData<SerialListOutput, string | undefined>>(
    { queryKey: serialKeys.list },
    (current) =>
      current
        ? {
            ...current,
            pages: current.pages.map((page) => ({
              ...page,
              items: page.items.filter((entry) => !gone.has(entry.id)),
            })),
          }
        : current,
  );
}

/** Hapus/Pulihkan mengubah keberadaan serial: detail, riwayat, daftar (tampilan lain), laporan, dan audit ditandai basi. */
function markSerialsChanged(queryClient: QueryClient, ids: readonly string[]): void {
  dropFromLists(queryClient, ids);
  markStale(queryClient, serialKeys.list, serialKeys.cases, serialKeys.reports, accessKeys.audit);
  for (const id of ids) markStale(queryClient, serialKeys.one(id), serialKeys.history(id));
}

/** Hapus serial (batch, lunak): keluar dari daftar hidup; View-nya tetap ada bagi pemegang `serial: manage`. */
export function useRemoveSerials() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: IdBatchInput) => api('serials.removeBatch', input),
    onSuccess: (result) => markSerialsChanged(queryClient, result.ids),
  });
}

/** Pulihkan serial (batch): kembali ke daftar hidup dan keluar dari daftar terhapus. */
export function useRestoreSerials() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: IdBatchInput) => api('serials.restoreBatch', input),
    onSuccess: (result) =>
      markSerialsChanged(
        queryClient,
        result.items.map((serial) => serial.id),
      ),
  });
}

/**
 * Tempel stiker massal (`serials.applyStickersBatch`, atomik): stok stiker terpotong dan kejadian baru muncul di tiap
 * serial, jadi daftar, detail, riwayat, stok stiker, laporan, dan audit ditandai basi. `clientId` dibuat PEMANGGIL sekali
 * per niat kirim dan dipakai ulang saat mengirim ulang (kunci idempoten server); jangan membuat id baru saat mengulang.
 */
export function useApplyStickersBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ApplyStickersBatchInput) => api('serials.applyStickersBatch', input),
    onSuccess: (result) => {
      markStale(queryClient, serialKeys.list, serialKeys.cases, stickerKeys.all, accessKeys.audit);
      for (const id of result.ids) {
        markStale(queryClient, serialKeys.one(id), serialKeys.history(id));
      }
    },
  });
}

export function useSaveSerialBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveSerialBatchInput) => api('serials.saveBatch', input),
    onSuccess: (output) => {
      // Serial baru muncul di daftar (posisi ditentukan server) dan memotong stok stiker.
      markStale(queryClient, serialKeys.list, stickerKeys.all, accessKeys.audit);
      // Baris cek ulang (serial yang sudah ada): detail dan riwayatnya (BU, kejadian) berubah.
      for (const row of output.results) {
        if (row.result === 'rechecked' && row.id) {
          markStale(queryClient, serialKeys.one(row.id), serialKeys.history(row.id));
        }
      }
    },
  });
}

export function useUpdateSerial() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateSerialInput) => api('serials.update', input),
    onSuccess: (saved) => {
      applySaved(queryClient, saved);
      markStale(queryClient, accessKeys.audit);
    },
  });
}

export function useUpdateSerialBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateSerialBatchInput) => api('serials.updateBatch', input),
    onSuccess: (_output, input) => {
      markStale(queryClient, serialKeys.list, accessKeys.audit);
      for (const row of input.rows) {
        markStale(queryClient, serialKeys.one(row.id), serialKeys.history(row.id));
      }
    },
  });
}

export function useActSerial() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SerialActInput) => api('serials.act', input),
    onSuccess: (saved) => {
      applySaved(queryClient, saved);
      // Laporan berubah status/penutupannya: daftar Laporan ditandai basi.
      markStale(
        queryClient,
        stickerKeys.all,
        accessKeys.audit,
        serialKeys.cases,
        serialKeys.reports,
      );
    },
  });
}

/** Lapor Rusak untuk Serial Number yang belum tercatat: serial baru berstatus Dilaporkan + laporan terbuka. */
export function useReportNewSerial() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SerialReportNewInput) => api('serials.reportNew', input),
    onSuccess: (saved) => {
      queryClient.setQueryData<GetSerialOutput>(serialKeys.one(saved.id), (current) =>
        current ? { ...current, serial: saved } : current,
      );
      markStale(
        queryClient,
        serialKeys.list,
        serialKeys.cases,
        serialKeys.reports,
        accessKeys.audit,
      );
    },
  });
}

function applySavedReport(queryClient: QueryClient, saved: SerialReportDetailDto): void {
  queryClient.setQueryData<SerialReportDetailDto>(serialKeys.reportOne(saved.id), saved);
  markStale(
    queryClient,
    serialKeys.reports,
    serialKeys.cases,
    serialKeys.list,
    stickerKeys.all,
    accessKeys.audit,
  );
  for (const unit of saved.units) {
    markStale(queryClient, serialKeys.one(unit.serialId), serialKeys.history(unit.serialId));
  }
}

export function useCreateSerialReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateSerialReportInput) => api('serialReports.create', input),
    onSuccess: (saved) => applySavedReport(queryClient, saved),
  });
}

export function useUpdateSerialReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateSerialReportInput) => api('serialReports.update', input),
    onSuccess: (saved) => applySavedReport(queryClient, saved),
  });
}

export function useUpdateSerialReportUnit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateSerialReportUnitInput) => api('serialReports.updateUnit', input),
    onSuccess: (saved) => applySavedReport(queryClient, saved),
  });
}

export function useAddSerialReportUnits() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: AddSerialReportUnitsInput) => api('serialReports.addUnits', input),
    onSuccess: (saved) => applySavedReport(queryClient, saved),
  });
}

export function useRemoveSerialReportUnits() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RemoveSerialReportUnitsInput) => api('serialReports.removeUnits', input),
    onSuccess: (saved) => applySavedReport(queryClient, saved),
  });
}

export function useActSerialReportBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SerialReportActBatchInput) => api('serialReports.actBatch', input),
    onSuccess: (saved) => applySavedReport(queryClient, saved),
  });
}

export function useServiceBatchSerialReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SerialReportServiceBatchInput) => api('serialReports.serviceBatch', input),
    onSuccess: (saved) => applySavedReport(queryClient, saved),
  });
}

export function useSaveSerialSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveSerialSettingsInput) => api('serialSettings.save', input),
    onSuccess: (saved) => {
      markStale(queryClient, accessKeys.audit);
      // Sesudah markStale: pengaturan yang baru disimpan tetap segar (versi baru = isian mulai dari data terbaru).
      queryClient.setQueryData(serialKeys.settings, saved);
    },
  });
}

export function useSaveSerialServiceSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveSerialServiceSettingsInput) => api('serialServiceSettings.save', input),
    onSuccess: (saved) => {
      markStale(queryClient, accessKeys.audit, serialKeys.serviceLocations);
      queryClient.setQueryData(serialKeys.serviceSettings, saved);
    },
  });
}

/**
 * Membuang foto bukti `draft` di server (upaya terbaik: yang gagal dibiarkan, penjadwal menyapu draft > 7 hari).
 * Tidak pernah melempar.
 */
export async function discardProofPhotos(ids: readonly string[]): Promise<void> {
  await Promise.allSettled(ids.map((id) => api('serialProofs.remove', { id })));
}

/** Foto bukti berubah (coba lagi, dibuang): riwayat, daftar (badge), dan detail serial dimuat ulang. */
function refreshProofViews(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ['serial', 'history'] });
  void queryClient.invalidateQueries({ queryKey: serialKeys.list });
  void queryClient.invalidateQueries({ queryKey: ['serial', 'one'] });
}

/** "Coba lagi" untuk foto bukti yang gagal diproses (pelaku atau `serial: manage`). */
export function useRetryProof() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api('serialProofs.retry', { id }),
    onSuccess: () => refreshProofViews(queryClient),
  });
}

/** Membuang foto bukti yang gagal (satu-satunya penghapusan sesudah Simpan; dicatat di audit server). */
export function useRemoveProof() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api('serialProofs.remove', { id }),
    onSuccess: () => refreshProofViews(queryClient),
  });
}

/** "Perbarui cap foto": semua foto bukti serial dicap ulang menurut data serial saat ini (`serial: manage`). */
export function useRestampProofs() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api('serialProofs.restamp', { id }),
    // Foto tetap `done` selama dicap ulang, jadi tak ada status yang memicu penyegaran: muat ulang beberapa kali di awal,
    // sisanya ikut penyegaran berkala 30 detik.
    onSuccess: () => {
      for (const delay of [0, 5_000, 10_000, 20_000]) {
        setTimeout(() => refreshProofViews(queryClient), delay);
      }
    },
  });
}

const REPLACE_PROOF_KEY = ['serial', 'proof', 'replace'] as const;

/** Id foto gagal yang sedang diganti (mutasi `replace` berjalan, dari komponen mana pun): tombol foto itu dikunci. */
export function usePendingReplaceIds(): ReadonlySet<string> {
  const ids = useMutationState({
    filters: { mutationKey: REPLACE_PROOF_KEY, status: 'pending' },
    select: (mutation) =>
      (mutation.state.variables as ReplaceSerialProofInput | undefined)?.photoId,
  });
  return new Set(ids.filter((id): id is string => typeof id === 'string'));
}

/**
 * "Unggah ulang" foto bukti yang gagal: foto pengganti (unggahan `draft` baru) menggantikan foto lama dan masuk antrean
 * cap. Dimuat ulang juga saat gagal `CONFLICT` (foto lama keburu berubah: Buang/Coba lagi/sapuan retensi).
 */
export function useReplaceProof() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: REPLACE_PROOF_KEY,
    mutationFn: (input: ReplaceSerialProofInput) => api('serialProofs.replace', input),
    onSuccess: () => refreshProofViews(queryClient),
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'CONFLICT') refreshProofViews(queryClient);
    },
  });
}
