import type { ListStatusFilter } from '@shared/batch';
import type { QcFormSummaryDto } from '@shared/contract';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { ActionButton } from '@/components/action-button';
import { BulkBar, useBulkAction, useRowSelection } from '@/components/data-table';
import { FilterBar, FilterChip } from '@/components/page/filter-bar';
import { ListPage } from '@/components/page/list-page';
import { Select } from '@/components/select';
import { ConfirmDeleteDialog } from '@/components/soft-delete/confirm-delete-dialog';
import { statusFilterOptions } from '@/components/soft-delete/status-filter';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api/describe-error';
import { can } from '@/modules/auth/permissions';
import { useMe } from '@/modules/auth/use-me';
import { qcFormsInfiniteQueryOptions, useRemoveQcForm, useRestoreQcForm } from '../queries';
import { QcFormsTable } from './qc-forms-table';

export interface QcFormsPageProps {
  query: string;
  status: ListStatusFilter;
  onQueryChange: (query: string) => void;
  onStatusChange: (status: ListStatusFilter) => void;
  onClearFilters: () => void;
  onCreate: () => void;
  onEdit: (form: QcFormSummaryDto) => void;
}

type DeleteTarget = { kind: 'bulk' } | { kind: 'row'; form: QcFormSummaryDto };

/** Halaman daftar Template Form QC (`ListPage` + `DataTable`); filter dipegang rute lewat search param. */
export function QcFormsPage({
  query,
  status,
  onQueryChange,
  onStatusChange,
  onClearFilters,
  onCreate,
  onEdit,
}: QcFormsPageProps) {
  const me = useMe();
  const canEdit = can(me, 'qcform', 'edit');
  const canManage = can(me, 'qcform', 'manage');
  // Tampilan Terhapus hanya bagi pemegang `manage` (server menolak selain itu).
  const effective: ListStatusFilter = status === 'deleted' && !canManage ? 'all' : status;
  const deletedView = effective === 'deleted';
  const list = useInfiniteQuery(qcFormsInfiniteQueryOptions({ query, status: effective }));
  const remove = useRemoveQcForm();
  const restore = useRestoreQcForm();
  const selection = useRowSelection(JSON.stringify({ query, status: effective }));
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const forms = list.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = query.trim() !== '' || effective !== 'all';
  const statusOptions = statusFilterOptions(canManage);
  const statusLabel = statusOptions.find((option) => option.value === effective)?.label;
  const reload = () => void list.refetch();

  // Rute batch server belum ada: kirim per id secara berurutan lewat `runChunkedBatch(..., { size: 1 })`.
  const bulkRemove = useBulkAction({
    selection,
    subject: 'Template Form QC',
    verb: 'dihapus',
    chunkSize: 1,
    send: async ([id]) => (id ? [await remove.mutateAsync({ id })] : []),
    eligible: (id) => forms.find((entry) => entry.id === id)?.status === 'inactive',
    undo: {
      label: 'Pulihkan',
      run: async ([id]) => (id ? [await restore.mutateAsync({ id })] : []),
    },
    reload,
  });
  const bulkRestore = useBulkAction({
    selection,
    subject: 'Template Form QC',
    verb: 'dipulihkan',
    chunkSize: 1,
    send: async ([id]) => (id ? [await restore.mutateAsync({ id })] : []),
    eligible: (id) => forms.some((entry) => entry.id === id),
    reload,
  });
  const bulkBusy = bulkRemove.busy || bulkRestore.busy;

  const busyId = remove.isPending
    ? (remove.variables?.id ?? null)
    : restore.isPending
      ? (restore.variables?.id ?? null)
      : null;
  const countLabel =
    list.isSuccess && (forms.length > 0 || filtered)
      ? `${forms.length}${list.hasNextPage ? '+' : ''} form`
      : undefined;

  const usedItems =
    deleteTarget?.kind === 'row'
      ? deleteTarget.form.itemCount
      : forms
          .filter((form) => selection.selected.has(form.id) && form.status === 'inactive')
          .reduce((sum, form) => sum + form.itemCount, 0);

  function confirmDelete() {
    const target = deleteTarget;
    if (!target) return;
    if (target.kind === 'bulk') {
      void bulkRemove.run().finally(() => setDeleteTarget(null));
      return;
    }
    remove.mutate(
      { id: target.form.id },
      {
        onSuccess: () => toast.success('Template Form QC dihapus'),
        onError: (error) => toast.error(describeError(error)),
        onSettled: () => setDeleteTarget(null),
      },
    );
  }

  return (
    <>
      <ListPage
        title="Template Form QC"
        count={countLabel}
        createAction={canEdit ? { label: 'Tambah Template Form QC', onClick: onCreate } : undefined}
        filters={
          <FilterBar
            search={{
              value: query,
              onChange: onQueryChange,
              placeholder: 'Cari nama form',
              label: 'Cari Template Form QC',
            }}
          >
            <FilterChip
              label="Status"
              display={effective === 'all' ? null : statusLabel}
              onClear={() => onStatusChange('all')}
            >
              <Select
                id="qcform-filter-status"
                label="Filter status"
                hideLabel
                options={statusOptions}
                value={effective}
                onValueChange={(next) => onStatusChange(next as ListStatusFilter)}
              />
            </FilterChip>
          </FilterBar>
        }
        bulkBar={
          canManage ? (
            <BulkBar count={selection.count} onClear={selection.clear} busy={bulkBusy}>
              {deletedView ? (
                bulkRestore.eligibleCount > 0 ? (
                  <ActionButton action="restore" onClick={() => void bulkRestore.run()} />
                ) : null
              ) : bulkRemove.eligibleCount > 0 ? (
                <ActionButton action="delete" onClick={() => setDeleteTarget({ kind: 'bulk' })} />
              ) : null}
            </BulkBar>
          ) : null
        }
      >
        <p className="mb-3 text-sm text-muted-foreground">
          Form isian yang diisi saat mencatat Serial Number. Satu Tipe memakai paling banyak satu
          form.
        </p>
        <QcFormsTable
          forms={forms}
          canEdit={canEdit}
          canManage={canManage}
          deletedView={deletedView}
          busyId={busyId}
          selection={canManage ? selection : undefined}
          rowSelectable={(form) => deletedView || form.status === 'inactive'}
          onEdit={onEdit}
          onDelete={(form) => setDeleteTarget({ kind: 'row', form })}
          onRestore={(form) =>
            restore.mutate(
              { id: form.id },
              {
                onSuccess: () => toast.success('Template Form QC dipulihkan'),
                onError: (error) => toast.error(describeError(error)),
              },
            )
          }
          filtered={filtered}
          onClearFilters={onClearFilters}
          emptyAction={
            canEdit && !filtered ? (
              <Button type="button" onClick={onCreate}>
                Tambah Template Form QC pertama
              </Button>
            ) : undefined
          }
          isLoading={list.isPending}
          isError={list.isLoadingError}
          onRetry={reload}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          loadMoreError={list.isFetchNextPageError}
          onLoadMore={() => void list.fetchNextPage()}
        />
      </ListPage>
      <ConfirmDeleteDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        count={deleteTarget?.kind === 'bulk' ? bulkRemove.eligibleCount : 1}
        subject="Template Form QC"
        {...(usedItems > 0
          ? { usage: `Dipakai ${usedItems} Tipe; Tipe itu akan dilepas dari form ini` }
          : {})}
        onConfirm={confirmDelete}
        busy={bulkRemove.busy || remove.isPending}
      />
    </>
  );
}
