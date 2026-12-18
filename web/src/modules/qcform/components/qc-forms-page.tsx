import type { ListStatusFilter } from '@shared/batch';
import type { QcFormSummaryDto } from '@shared/contract';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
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

/** Halaman daftar Form QC (`ListPage` + `DataTable`); filter dipegang rute lewat search param. */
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
  const [deleteTarget, setDeleteTarget] = useState<QcFormSummaryDto | null>(null);
  const forms = list.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = query.trim() !== '' || effective !== 'all';
  const statusOptions = statusFilterOptions(canManage);
  const statusLabel = statusOptions.find((option) => option.value === effective)?.label;
  const busyId = remove.isPending
    ? (remove.variables?.id ?? null)
    : restore.isPending
      ? (restore.variables?.id ?? null)
      : null;
  const countLabel =
    list.isSuccess && (forms.length > 0 || filtered)
      ? `${forms.length}${list.hasNextPage ? '+' : ''} form`
      : undefined;

  function confirmDelete() {
    const target = deleteTarget;
    if (!target) return;
    remove.mutate(
      { id: target.id },
      {
        onSuccess: () => toast.success('Form QC dihapus'),
        onError: (error) => toast.error(describeError(error)),
        onSettled: () => setDeleteTarget(null),
      },
    );
  }

  return (
    <>
      <ListPage
        title="Form QC"
        count={countLabel}
        createAction={canEdit ? { label: 'Tambah Form QC', onClick: onCreate } : undefined}
        filters={
          <FilterBar
            search={{
              value: query,
              onChange: onQueryChange,
              placeholder: 'Cari nama form',
              label: 'Cari Form QC',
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
          onEdit={onEdit}
          onDelete={setDeleteTarget}
          onRestore={(form) =>
            restore.mutate(
              { id: form.id },
              {
                onSuccess: () => toast.success('Form QC dipulihkan'),
                onError: (error) => toast.error(describeError(error)),
              },
            )
          }
          filtered={filtered}
          onClearFilters={onClearFilters}
          emptyAction={
            canEdit && !filtered ? (
              <Button type="button" onClick={onCreate}>
                Tambah Form QC pertama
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
      </ListPage>
      <ConfirmDeleteDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        count={1}
        subject="Form QC"
        {...(deleteTarget && deleteTarget.itemCount > 0
          ? { usage: `Dipakai ${deleteTarget.itemCount} Tipe; Tipe itu akan dilepas dari form ini` }
          : {})}
        onConfirm={confirmDelete}
        busy={remove.isPending}
      />
    </>
  );
}
