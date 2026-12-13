import type {
  ClBundleDetailDto,
  ClBundleDto,
  ClDraftDto,
  ClFileDetailDto,
  ClFileDto,
  ClFirmwareDto,
  ClFolderDto,
  ClRevisionDetailDto,
  ClRevisionDto,
  CreateClFolderInput,
  ImportClInput,
  ImportClResult,
  ListClBrandOptionsInput,
  ListClBrandOptionsOutput,
  RevertClFileInput,
  SaveClFileInput,
  SaveClFirmwareInput,
} from '@shared/contract';
import type {
  ApplyClBatchInput,
  ApplyClOperationInput,
  ClBatchOperation,
  ClBatchPreviewDto,
  ClOperation,
  ClOperationPreviewDto,
  ClOperationTarget,
} from '@shared/countrylock-operations';
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api/api-error';
import { firmwareOptionKeys } from '@/modules/item/queries';

/**
 * Kunci admin Country Lock: semuanya di bawah `['countrylock']` dan TIDAK masuk whitelist `app/query-persist.ts`
 * (isi skrip dan kredensial router tak disimpan di perangkat).
 */
export const clKeys = {
  all: ['countrylock'] as const,
  files: ['countrylock', 'files'] as const,
  file: (id: string) => ['countrylock', 'files', 'detail', id] as const,
  history: (id: string) => ['countrylock', 'files', 'history', id] as const,
  revision: (id: string, seq: number) => ['countrylock', 'files', 'revision', id, seq] as const,
  folders: ['countrylock', 'folders'] as const,
  firmwares: ['countrylock', 'firmwares'] as const,
  brandOptions: ['countrylock', 'brand-options'] as const,
  draft: ['countrylock', 'draft'] as const,
  /** Pratinjau operasi pindah, ganti nama, dan hapus. */
  operation: ['countrylock', 'operation'] as const,
  bundles: ['countrylock', 'bundles'] as const,
  bundle: (number: number) => ['countrylock', 'bundles', 'detail', number] as const,
};

const HALF_MINUTE_MS = 30_000;

/** Daftar berkas draf (hidup dan terhapus; yang terhapus bertanda `removed`). */
export function filesQueryOptions() {
  return queryOptions({
    queryKey: clKeys.files,
    queryFn: (): Promise<ClFileDto[]> => api('clFiles.list', null),
    staleTime: HALF_MINUTE_MS,
  });
}

/** Folder tersimpan kedua area, termasuk yang tak berisi berkas. */
export function foldersQueryOptions() {
  return queryOptions({
    queryKey: clKeys.folders,
    queryFn: (): Promise<ClFolderDto[]> => api('clFolders.list', null),
    staleTime: HALF_MINUTE_MS,
  });
}

/** Satu berkas beserta teks terbaru (`null` untuk biner). */
export function fileQueryOptions(id: string) {
  return queryOptions({
    queryKey: clKeys.file(id),
    queryFn: (): Promise<ClFileDetailDto> => api('clFiles.get', { id }),
    staleTime: HALF_MINUTE_MS,
  });
}

export function historyQueryOptions(id: string) {
  return queryOptions({
    queryKey: clKeys.history(id),
    queryFn: (): Promise<ClRevisionDto[]> => api('clFiles.history', { id }),
    staleTime: HALF_MINUTE_MS,
  });
}

/** Isi satu revisi (untuk diff); revisi tak pernah berubah, jadi cache aman lama. */
export function revisionQueryOptions(id: string, seq: number) {
  return queryOptions({
    queryKey: clKeys.revision(id, seq),
    queryFn: (): Promise<ClRevisionDetailDto> => api('clFiles.revision', { id, seq: String(seq) }),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function firmwaresQueryOptions() {
  return queryOptions({
    queryKey: clKeys.firmwares,
    queryFn: (): Promise<ClFirmwareDto[]> => api('clFirmwares.list', null),
    staleTime: HALF_MINUTE_MS,
  });
}

/** Pilihan Merk Country Lock (hanya Merk hidup): pencarian di server, `ids` untuk nama nilai terpilih. */
export function brandOptionsQueryOptions(input: ListClBrandOptionsInput) {
  return queryOptions({
    queryKey: [...clKeys.brandOptions, input] as const,
    queryFn: (): Promise<ListClBrandOptionsOutput> => api('clBrands.options', input),
    staleTime: HALF_MINUTE_MS,
  });
}

/** Hasil pencarian Merk (halaman pertama saja; `next` menyalakan petunjuk "persempit pencarian"). */
export function useClBrandOptions(query: string) {
  return useQuery({
    ...brandOptionsQueryOptions(query === '' ? {} : { query }),
    placeholderData: keepPreviousData,
  });
}

/** Draf bundel: berkas hidup, firmware, temuan validasi, dan hash kandidat. Selalu dihitung server saat diminta. */
export function draftQueryOptions() {
  return queryOptions({
    queryKey: clKeys.draft,
    queryFn: (): Promise<ClDraftDto> => api('clBundles.draft', null),
    staleTime: 0,
  });
}

export function bundlesQueryOptions() {
  return queryOptions({
    queryKey: clKeys.bundles,
    queryFn: (): Promise<ClBundleDto[]> => api('clBundles.list', null),
    staleTime: HALF_MINUTE_MS,
  });
}

export function bundleQueryOptions(number: number) {
  return queryOptions({
    queryKey: clKeys.bundle(number),
    queryFn: (): Promise<ClBundleDetailDto> => api('clBundles.get', { number: String(number) }),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/**
 * Berkas berubah: daftar, folder (menyimpan berkas membuat folder induknya), riwayat, dan draf bundel (temuan validasi,
 * hash) ikut usang; log aktivitas bertambah.
 */
function useAfterFilesChange() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: clKeys.files });
    void client.invalidateQueries({ queryKey: clKeys.folders });
    void client.invalidateQueries({ queryKey: clKeys.draft });
    void client.invalidateQueries({ queryKey: ['activity'] });
  };
}

export function useCreateClFolder() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateClFolderInput) => api('clFolders.create', input),
    onSuccess: (folder) => {
      client.setQueryData<ClFolderDto[]>(clKeys.folders, (previous) =>
        previous === undefined ? previous : [...previous, folder],
      );
      void client.invalidateQueries({ queryKey: clKeys.folders });
      void client.invalidateQueries({ queryKey: ['activity'] });
    },
  });
}

/** Menyimpan berkas teks (revisi baru). Hasil server langsung dipasang ke cache detail. */
export function useSaveFile() {
  const client = useQueryClient();
  const after = useAfterFilesChange();
  return useMutation({
    mutationFn: (input: SaveClFileInput) => api('clFiles.save', input),
    onSuccess: (file) => {
      client.setQueryData(clKeys.file(file.id), file);
      void client.invalidateQueries({ queryKey: clKeys.history(file.id) });
      after();
    },
  });
}

/** Bagian operasi yang menentukan tujuannya; pilihan bentrok tidak ikut. */
function destinationOf(operation: ClOperation | null): string {
  if (operation === null) return '';
  if (operation.type === 'delete') return JSON.stringify([operation.type, operation.target]);
  const { type, target, toArea, toPath, createFolders } = operation;
  return JSON.stringify([type, target, toArea, toPath, createFolders ?? []]);
}

function destinationOfBatch(operation: ClBatchOperation | null): string {
  if (operation === null) return '';
  const { type, targets } = operation;
  if (operation.type === 'delete') return JSON.stringify(['batch', type, targets]);
  const { toArea, toFolder, createFolders } = operation;
  return JSON.stringify(['batch', type, targets, toArea, toFolder, createFolders ?? []]);
}

/** Pratinjau selalu dihitung server saat diminta: tak disimpan, tak dimuat ulang sendiri, tak diulang. */
const PREVIEW_OPTIONS = {
  staleTime: 0,
  gcTime: 0,
  refetchInterval: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  retry: false,
} as const;

const previewKey = (destination: string, operation: unknown) =>
  [...clKeys.operation, destination, operation] as const;

/** Mempertahankan pratinjau lama selama tujuannya sama (hanya pilihan bentrok yang berubah). */
const keptFor =
  (destination: string) =>
  <T>(previous: T | undefined, previousQuery?: { queryKey: readonly unknown[] }): T | undefined =>
    previousQuery?.queryKey[2] === destination ? previous : undefined;

/**
 * Pratinjau operasi pindah, ganti nama, atau hapus (spek 2026-12-04 §7.2). `null` = belum diminta. Penandanya hanya cocok
 * dengan operasi yang sama persis, jadi selama pratinjau baru dihitung yang lama (`isPlaceholderData`) hanya boleh
 * ditampilkan, tak boleh diterapkan. Pratinjau lama itu dipertahankan hanya saat pilihan bentrok berubah, bukan saat
 * tujuannya diganti.
 */
export function usePreviewClOperation(operation: ClOperation | null) {
  const destination = destinationOf(operation);
  return useQuery({
    queryKey: previewKey(destination, operation),
    queryFn: (): Promise<ClOperationPreviewDto> => api('clOps.preview', operation as ClOperation),
    enabled: operation !== null,
    placeholderData: keptFor(destination),
    ...PREVIEW_OPTIONS,
  });
}

/** Pratinjau pindah atau hapus massal (spek 2026-12-05 §5.2); aturannya sama dengan `usePreviewClOperation`. */
export function usePreviewClBatch(operation: ClBatchOperation | null) {
  const destination = destinationOfBatch(operation);
  return useQuery({
    queryKey: previewKey(destination, operation),
    queryFn: (): Promise<ClBatchPreviewDto> =>
      api('clOps.previewBatch', operation as ClBatchOperation),
    enabled: operation !== null,
    placeholderData: keptFor(destination),
    ...PREVIEW_OPTIONS,
  });
}

/**
 * Sesudah operasi berkas: rujukan skrip dan skrip firmware ikut berubah, jadi berkas (daftar, rincian, riwayat), folder,
 * firmware, dan draf bundel usang.
 */
function useAfterOperation() {
  const client = useQueryClient();
  const after = useAfterFilesChange();
  return {
    onError: (error: unknown) => {
      // Sasarannya sudah tak ada: daftar yang tampil sudah usang.
      if (error instanceof ApiError && error.code === 'NOT_FOUND') after();
    },
    onApplied: (deleted: readonly ClOperationTarget[]) => {
      for (const target of deleted) {
        if (target.kind === 'file') client.removeQueries({ queryKey: clKeys.file(target.id) });
      }
      after();
      void client.invalidateQueries({ queryKey: clKeys.firmwares });
      void client.invalidateQueries({ queryKey: firmwareOptionKeys.all });
    },
  };
}

/** Menerapkan operasi sesuai pratinjaunya. */
export function useApplyClOperation() {
  const after = useAfterOperation();
  return useMutation({
    mutationFn: (input: ApplyClOperationInput) => api('clOps.apply', input),
    onError: after.onError,
    onSuccess: (_result, { operation }) =>
      after.onApplied(operation.type === 'delete' ? [operation.target] : []),
  });
}

/** Menerapkan operasi massal sesuai pratinjaunya. */
export function useApplyClBatch() {
  const after = useAfterOperation();
  return useMutation({
    mutationFn: (input: ApplyClBatchInput) => api('clOps.applyBatch', input),
    onError: after.onError,
    onSuccess: (_result, { operation }) =>
      after.onApplied(operation.type === 'delete' ? operation.targets : []),
  });
}

/** Mengembalikan revisi lama = revisi BARU berisi isi lama (riwayat tak ditulis ulang). */
export function useRevertFile() {
  const client = useQueryClient();
  const after = useAfterFilesChange();
  return useMutation({
    mutationFn: (input: RevertClFileInput) => api('clFiles.revert', input),
    onSuccess: (file) => {
      client.setQueryData(clKeys.file(file.id), file);
      void client.invalidateQueries({ queryKey: clKeys.history(file.id) });
      after();
    },
  });
}

/** Berkas biner selesai diunggah (`uploadBinary`): segarkan daftar, riwayat, dan draf. */
export function useAfterUpload() {
  const client = useQueryClient();
  const after = useAfterFilesChange();
  return (file: ClFileDto) => {
    client.removeQueries({ queryKey: clKeys.file(file.id) });
    void client.invalidateQueries({ queryKey: clKeys.history(file.id) });
    after();
  };
}

export function useSaveFirmware() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveClFirmwareInput) => api('clFirmwares.save', input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: clKeys.firmwares });
      void client.invalidateQueries({ queryKey: clKeys.draft });
      // Daftar pilihan firmware di form Item ikut berubah.
      void client.invalidateQueries({ queryKey: firmwareOptionKeys.all });
      void client.invalidateQueries({ queryKey: ['activity'] });
    },
  });
}

export function useRemoveFirmware() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api('clFirmwares.remove', { id }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: clKeys.firmwares });
      void client.invalidateQueries({ queryKey: clKeys.draft });
      void client.invalidateQueries({ queryKey: firmwareOptionKeys.all });
      void client.invalidateQueries({ queryKey: ['activity'] });
    },
  });
}

function useAfterBundleChange() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: clKeys.bundles });
    void client.invalidateQueries({ queryKey: clKeys.draft });
    void client.invalidateQueries({ queryKey: ['activity'] });
  };
}

export function usePublishBundle() {
  const after = useAfterBundleChange();
  return useMutation({
    mutationFn: (note: string) => api('clBundles.publish', { note }),
    onSuccess: after,
  });
}

export function useReactivateBundle() {
  const after = useAfterBundleChange();
  return useMutation({
    mutationFn: (input: { number: number; note: string }) =>
      api('clBundles.reactivate', { number: String(input.number), note: input.note }),
    onSuccess: after,
  });
}

export function useRunImport() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: ImportClInput): Promise<ImportClResult> => api('clImport.run', input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: clKeys.all });
      void client.invalidateQueries({ queryKey: firmwareOptionKeys.all });
    },
  });
}
