import type {
  QcFormDto,
  QcFormListDto,
  QcFormSummaryDto,
  QcFormVersionListDto,
  SaveQcFormInput,
  SetQcFormStatusInput,
} from '@shared/contract';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { api } from '@/lib/api';
import { markStale } from '@/lib/query-cache';
import { accessKeys } from '@/modules/access/queries';
import { itemKeys } from '@/modules/item/queries';
import { DEFAULT_QC_FORM_FILTER, type QcFormListFilter, qcFormKeys } from './keys';

/** Daftar form berkursor; pencarian dan status dikerjakan server. */
export function qcFormsInfiniteQueryOptions(filter: QcFormListFilter = DEFAULT_QC_FORM_FILTER) {
  return infiniteQueryOptions({
    queryKey: qcFormKeys.page(filter),
    queryFn: ({ pageParam }) =>
      api('qcForms.list', {
        ...(filter.query.trim() !== '' ? { query: filter.query.trim() } : {}),
        ...(filter.status !== 'all' ? { status: filter.status } : {}),
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: QcFormListDto) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
}

export function qcFormQueryOptions(id: string) {
  return queryOptions({ queryKey: qcFormKeys.one(id), queryFn: () => api('qcForms.get', { id }) });
}

/** Halaman View: tanpa percobaan ulang agar `NOT_FOUND`/`FORBIDDEN` langsung tampil sebagai "tidak ditemukan". */
export function qcFormViewQueryOptions(id: string) {
  return queryOptions({ ...qcFormQueryOptions(id), retry: false });
}

/** Riwayat versi isian, terbaru di atas; dimuat hanya saat tab Versi dibuka. */
export function qcFormVersionsQueryOptions(id: string) {
  return infiniteQueryOptions({
    queryKey: qcFormKeys.versions(id),
    queryFn: ({ pageParam }) =>
      api('qcForms.versions', { id, ...(pageParam === undefined ? {} : { before: pageParam }) }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last: QcFormVersionListDto) => last.nextBefore ?? undefined,
  });
}

/** Pilihan Tipe untuk pemilih builder: pencarian di server (`qcForms.itemOptions`). */
export function qcFormItemOptionsQueryOptions(query: string) {
  return queryOptions({
    queryKey: qcFormKeys.itemOptions(query),
    queryFn: () => api('qcForms.itemOptions', { ...(query === '' ? {} : { query }), limit: 20 }),
  });
}

export function toQcFormSummary(form: QcFormDto): QcFormSummaryDto {
  return {
    id: form.id,
    name: form.name,
    status: form.status,
    version: form.version,
    fieldCount: form.fields.filter((field) => field.type !== 'section').length,
    itemCount: form.itemCount ?? form.items.length,
    resultCount: form.resultCount,
    updatedAt: form.updatedAt,
    ...(form.deleted ? { deleted: form.deleted } : {}),
  };
}

/** Pasang ringkasan hasil ke semua halaman daftar yang sudah termuat (tanpa memuat ulang). */
function patchPages(
  queryClient: QueryClient,
  patch: (items: QcFormSummaryDto[]) => QcFormSummaryDto[],
): void {
  queryClient.setQueriesData<InfiniteData<QcFormListDto>>(
    { queryKey: qcFormKeys.list },
    (current) =>
      current
        ? {
            ...current,
            pages: current.pages.map((page) => ({ ...page, items: patch(page.items) })),
          }
        : current,
  );
}

function applySaved(queryClient: QueryClient, saved: QcFormDto): void {
  const summary = toQcFormSummary(saved);
  patchPages(queryClient, (items) =>
    items.map((entry) => (entry.id === saved.id ? summary : entry)),
  );
  queryClient.setQueryData(qcFormKeys.one(saved.id), saved);
}

/** Form memengaruhi Tipe tertaut (item) dan log audit, jadi keduanya ditandai basi. */
function useQcFormMutation<TInput>(
  mutationFn: (input: TInput) => Promise<QcFormDto>,
  apply: (queryClient: QueryClient, saved: QcFormDto) => void = applySaved,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (saved) => {
      // `qcFormKeys.all` mencakup daftar, detail, dan riwayat versi.
      markStale(queryClient, qcFormKeys.list, qcFormKeys.all, itemKeys.all, accessKeys.audit);
      apply(queryClient, saved);
    },
  });
}

export const useSaveQcForm = () =>
  useQcFormMutation((input: SaveQcFormInput) => api('qcForms.save', input));

export const useSetQcFormStatus = () =>
  useQcFormMutation((input: SetQcFormStatusInput) => api('qcForms.setStatus', input));

export const useRestoreQcForm = () =>
  useQcFormMutation(
    (input: { id: string }) => api('qcForms.restore', input),
    (queryClient, saved) => {
      patchPages(queryClient, (items) => items.filter((entry) => entry.id !== saved.id));
      queryClient.setQueryData(qcFormKeys.one(saved.id), saved);
    },
  );

export function useRemoveQcForm() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string }) => api('qcForms.remove', input),
    onSuccess: (result) => {
      markStale(
        queryClient,
        qcFormKeys.list,
        qcFormKeys.one(result.id),
        itemKeys.all,
        accessKeys.audit,
      );
      patchPages(queryClient, (items) => items.filter((entry) => entry.id !== result.id));
    },
  });
}
