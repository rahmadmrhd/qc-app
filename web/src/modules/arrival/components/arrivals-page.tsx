import type { ArrivalSummaryDto } from '@shared/contract';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { ListPage } from '@/components/page/list-page';
import { ConfirmDeleteDialog } from '@/components/soft-delete/confirm-delete-dialog';
import { Button } from '@/components/ui/button';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { describeError } from '@/lib/api/describe-error';
import { can } from '@/modules/auth/permissions';
import { useMe } from '@/modules/auth/use-me';
import { brandsQueryOptions } from '@/modules/brand/queries';
import {
  arrivalFilterBus,
  canEditAnyArrival,
  canEditArrivalBu,
  canImportArrival,
} from '../lib/access';
import { type ArrivalsSearch, arrivalFilterOfSearch } from '../lib/list-filter';
import {
  arrivalSerialGroupsQueryOptions,
  arrivalsQueryOptions,
  useRemoveArrival,
  useRestoreArrival,
} from '../queries';
import { ArrivalSerialsView } from './arrival-serials-view';
import { ArrivalsFilters } from './arrivals-filters';
import { ArrivalsTable } from './arrivals-table';

export interface ArrivalsPageProps {
  search: ArrivalsSearch;
  onSearchChange: (patch: Partial<ArrivalsSearch>) => void;
}

/**
 * Halaman daftar Barang Masuk (kit `ListPage` + `DataTable` + `FilterBar`): tombol "Impor Barang Masuk" (FAB di
 * ponsel) hanya bagi pemegang `arrival: edit` pada BU hidup; filter Brand/BU memakai `LinkMultiField`, dan tampilan
 * Terhapus hanya bagi `arrival: edit`.
 */
export function ArrivalsPage({ search, onSearchChange }: ArrivalsPageProps) {
  const me = useMe();
  const stack = useStackNavigation();
  const canEditAny = canEditAnyArrival(me);
  const canImport = canImportArrival(me);
  const filter = arrivalFilterOfSearch(search, canEditAny);
  const serialView = search.view === 'serial';
  const groupBy = search.groupBy === 'item-entry' ? 'item-entry' : 'entry-item';
  const list = useInfiniteQuery({ ...arrivalsQueryOptions(filter), enabled: !serialView });
  const serialFilter = {
    ...(filter.q ? { q: filter.q } : {}),
    ...(filter.buIds ? { buIds: filter.buIds } : {}),
    ...(filter.itemIds ? { itemIds: filter.itemIds } : {}),
  };
  const groups = useInfiniteQuery(
    arrivalSerialGroupsQueryOptions({ ...serialFilter, groupBy }, serialView),
  );
  const serialGroups = groups.data?.pages.flatMap((page) => page.items) ?? [];
  const entries = list.data?.pages.flatMap((page) => page.items) ?? [];
  // Daftar merk dimuat bagi pemegang `item: view` atau `arrival: view` (`brands.list` terbuka bagi keduanya).
  const canReadBrands = can(me, 'item', 'view') || can(me, 'arrival', 'view');
  const brands = useQuery({ ...brandsQueryOptions(), enabled: canReadBrands, retry: false });
  const businessUnits = arrivalFilterBus(me);

  const removeArrival = useRemoveArrival();
  const restoreArrival = useRestoreArrival();
  const [deleteTarget, setDeleteTarget] = useState<ArrivalSummaryDto | null>(null);

  const filtered =
    Boolean(filter.q) ||
    Boolean(filter.brandIds && filter.brandIds.length > 0) ||
    Boolean(filter.buIds && filter.buIds.length > 0) ||
    Boolean(filter.itemIds) ||
    filter.status === 'deleted';

  const pendingId = removeArrival.isPending
    ? (removeArrival.variables?.id ?? null)
    : restoreArrival.isPending
      ? (restoreArrival.variables?.id ?? null)
      : null;

  function restore(entry: ArrivalSummaryDto) {
    restoreArrival.mutate(
      { id: entry.id },
      {
        onSuccess: () => toast.success(`Entry ${entry.number} dipulihkan`),
        onError: (error) => toast.error(describeError(error)),
      },
    );
  }

  function confirmDelete() {
    const target = deleteTarget;
    if (!target) return;
    removeArrival.mutate(
      { id: target.id },
      {
        onSuccess: () => {
          setDeleteTarget(null);
          toast.success(`Entry ${target.number} dihapus`, {
            action: { label: 'Pulihkan', onClick: () => restore(target) },
          });
        },
        onError: (error) => {
          setDeleteTarget(null);
          toast.error(describeError(error));
        },
      },
    );
  }

  const openImport = () => stack.push({ to: '/serial/barang-masuk/import' as never });

  return (
    <>
      <ListPage
        title="Barang Masuk"
        count={
          serialView
            ? groups.isSuccess
              ? `${serialGroups.length}${groups.hasNextPage ? '+' : ''} ${groupBy === 'item-entry' ? 'tipe' : 'entry'}`
              : undefined
            : list.isSuccess && (entries.length > 0 || filtered)
              ? `${entries.length}${list.hasNextPage ? '+' : ''} entry`
              : undefined
        }
        {...(canImport
          ? {
              createAction: {
                label: 'Impor Barang Masuk',
                kind: 'upload' as const,
                onClick: openImport,
              },
            }
          : {})}
        filters={
          <ArrivalsFilters
            search={search}
            onChange={onSearchChange}
            brands={brands.data}
            rows={entries}
            businessUnits={businessUnits}
            canEdit={canEditAny}
          />
        }
      >
        {serialView ? (
          <ArrivalSerialsView
            // Filter atau urutan berganti = pohon mulai tertutup lagi.
            key={JSON.stringify([groupBy, serialFilter])}
            filter={serialFilter}
            groupBy={groupBy}
            groups={serialGroups}
            isLoading={groups.isPending}
            isError={groups.isError}
            error={groups.error}
            filtered={Boolean(filter.q || filter.buIds || filter.itemIds)}
            hasMore={groups.hasNextPage}
            loadingMore={groups.isFetchingNextPage}
            onRetry={() => void groups.refetch()}
            onLoadMore={() => void groups.fetchNextPage()}
          />
        ) : (
          <ArrivalsTable
            entries={entries}
            canEdit={(entry) => canEditArrivalBu(me, entry.buId)}
            onDelete={canEditAny ? (entry) => setDeleteTarget(entry) : undefined}
            onRestore={canEditAny ? restore : undefined}
            pendingId={pendingId}
            filtered={filtered}
            onClearFilters={() =>
              onSearchChange({
                q: undefined,
                brandIds: undefined,
                buIds: undefined,
                itemIds: undefined,
                status: undefined,
              })
            }
            emptyAction={
              canImport ? (
                <Button type="button" onClick={openImport}>
                  Impor Barang Masuk
                </Button>
              ) : undefined
            }
            isLoading={list.isPending}
            isError={list.isLoadingError}
            onRetry={() => void list.refetch()}
            hasMore={list.hasNextPage}
            loadingMore={list.isFetchingNextPage}
            loadMoreError={list.isFetchNextPageError}
            onLoadMore={() => void list.fetchNextPage()}
          />
        )}
      </ListPage>
      <ConfirmDeleteDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        count={1}
        subject="entry Barang Masuk"
        usage={
          deleteTarget
            ? `${deleteTarget.number} memuat ${deleteTarget.rowCount} serial. Rujukan serial akan kembali ke entry sebelumnya bila ada.`
            : undefined
        }
        onConfirm={confirmDelete}
        busy={removeArrival.isPending}
      />
    </>
  );
}
