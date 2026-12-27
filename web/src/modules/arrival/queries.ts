import type { RemoveArrivalInput, RestoreArrivalInput, UpdateArrivalInput } from '@shared/contract';
import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { api } from '@/lib/api';
import { markStale } from '@/lib/query-cache';
import { serialKeys } from '@/modules/serial/keys';
import {
  type ArrivalListFilter,
  type ArrivalRowsFilter,
  type ArrivalSerialGroupsFilter,
  type ArrivalSerialsFilter,
  arrivalKeys,
} from './keys';

export type { ArrivalListFilter, ArrivalRowsFilter, ArrivalSerialsFilter } from './keys';

/** Daftar entry Barang Masuk (berkursor; `status: 'deleted'` hanya untuk pemegang `arrival: edit`). */
export function arrivalsQueryOptions(filter: ArrivalListFilter = {}) {
  return infiniteQueryOptions({
    queryKey: arrivalKeys.list(filter),
    queryFn: ({ pageParam }) =>
      api('arrivals.list', {
        ...filter,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
}

/** Daftar serial lintas entry Barang Masuk (berkursor offset; urutan mengikuti `groupBy`). */
export function arrivalSerialsQueryOptions(filter: ArrivalSerialsFilter = {}, enabled = true) {
  return infiniteQueryOptions({
    queryKey: arrivalKeys.serials(filter),
    queryFn: ({ pageParam }) =>
      api('arrivals.serials', {
        ...filter,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Grup tampilan Per Serial (tingkat 1, atau anak bila `parentId` diisi), berhitungan dari server. */
export function arrivalSerialGroupsQueryOptions(
  filter: ArrivalSerialGroupsFilter = {},
  enabled = true,
) {
  return infiniteQueryOptions({
    queryKey: arrivalKeys.serialGroups(filter),
    queryFn: ({ pageParam }) =>
      api('arrivals.serialGroups', {
        ...filter,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
  });
}

/** Pilihan filter Tipe daftar (`query` = pencarian di server; `ids` = nama tipe terpilih). */
export function arrivalTypeOptionsQueryOptions(query: string, ids: readonly string[] = []) {
  return queryOptions({
    queryKey: arrivalKeys.typeOptions(query, ids),
    queryFn: () =>
      api('arrivals.typeOptions', {
        ...(query === '' ? {} : { query }),
        ...(ids.length === 0 ? {} : { ids: [...ids] }),
      }),
    placeholderData: keepPreviousData,
  });
}

/** Detail satu entry Barang Masuk beserta grup per tipe. */
export function arrivalQueryOptions(id: string) {
  return queryOptions({
    queryKey: arrivalKeys.one(id),
    queryFn: () => api('arrivals.get', { id }),
    retry: false,
  });
}

/** Baris serial pada satu entry Barang Masuk (berkursor, dapat disaring per tipe dan kueri serial/karton). */
export function arrivalRowsQueryOptions(
  id: string,
  filter: ArrivalRowsFilter = {},
  enabled = true,
) {
  return infiniteQueryOptions({
    queryKey: arrivalKeys.rows(id, filter),
    queryFn: ({ pageParam }) =>
      api('arrivals.rows', {
        id,
        ...filter,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: id !== '' && enabled,
  });
}

/** Ubah kepala entry (tanggal kedatangan, No PO, catatan) dengan penjaga versi `expectedUpdatedAt`. */
export function useUpdateArrival() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateArrivalInput) => api('arrivals.update', input),
    onSuccess: (entry) => {
      queryClient.setQueryData(arrivalKeys.one(entry.id), entry);
      markStale(queryClient, arrivalKeys.listRoot, arrivalKeys.serialsRoot, serialKeys.all);
    },
  });
}

/** Soft delete satu entry Barang Masuk; rujukan serial otomatis mundur ke entry hidup sebelumnya di server. */
export function useRemoveArrival() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RemoveArrivalInput) => api('arrivals.remove', input),
    onSuccess: () => {
      markStale(queryClient, arrivalKeys.all, serialKeys.all);
    },
  });
}

/** Pulihkan satu entry Barang Masuk yang terhapus. */
export function useRestoreArrival() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RestoreArrivalInput) => api('arrivals.restore', input),
    onSuccess: (entry) => {
      queryClient.setQueryData(arrivalKeys.one(entry.id), entry);
      markStale(queryClient, arrivalKeys.all, serialKeys.all);
    },
  });
}
