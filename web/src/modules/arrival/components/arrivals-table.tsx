import { formatBuLabel } from '@shared/business-units';
import type { ArrivalSummaryDto } from '@shared/contract';
import { type ReactNode, useMemo, useState } from 'react';
import { type DataColumn, DataTable, LinkCell, type RowAction } from '@/components/data-table';
import { DeletedBadge } from '@/components/soft-delete/deleted-badge';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatDay } from '@/modules/serial/lib/labels';

export interface ArrivalsTableProps {
  entries: readonly ArrivalSummaryDto[];
  /** Apakah pengguna berhak menghapus/memulihkan entry pada baris ini (`arrival: edit` pada BU entry). */
  canEdit?: (entry: ArrivalSummaryDto) => boolean;
  onDelete?: (entry: ArrivalSummaryDto) => void;
  onRestore?: (entry: ArrivalSummaryDto) => void;
  pendingId?: string | null;
  filtered?: boolean;
  onClearFilters?: () => void;
  emptyAction?: ReactNode;
  isLoading?: boolean;
  isError?: boolean;
  onRetry?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  loadMoreError?: boolean;
  onLoadMore?: () => void;
}

/** Kolom yang disembunyikan di kartu ponsel sampai "Tampilkan kolom lain" ditekan. */
const SECONDARY_COLUMNS = new Set(['poNumber', 'itemCount', 'createdBy', 'bu']);

const COLUMNS: DataColumn<ArrivalSummaryDto>[] = [
  {
    id: 'number',
    header: 'No Entry',
    mobile: 'title',
    cell: (entry) => (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <LinkCell to="/serial/barang-masuk/$entryId" params={{ entryId: entry.id }}>
          {entry.number}
        </LinkCell>
        {entry.deleted ? <DeletedBadge /> : null}
      </span>
    ),
  },
  {
    id: 'arrivedOn',
    header: 'Tanggal',
    cell: (entry) => formatDay(entry.arrivedOn),
  },
  {
    id: 'poNumber',
    header: 'No PO',
    cell: (entry) => entry.poNumber || '—',
  },
  {
    id: 'brandName',
    header: 'Brand',
    cell: (entry) => entry.brandName,
  },
  {
    id: 'bu',
    header: 'BU',
    cell: (entry) => formatBuLabel({ code: entry.buCode, name: entry.buName }),
  },
  {
    id: 'rowCount',
    header: 'Serial',
    align: 'right',
    className: 'tabular-nums',
    cell: (entry) => entry.rowCount,
  },
  {
    id: 'itemCount',
    header: 'Tipe',
    align: 'right',
    className: 'tabular-nums',
    cell: (entry) => entry.itemCount,
  },
  {
    id: 'createdBy',
    header: 'Dibuat oleh',
    cell: (entry) => entry.createdBy,
  },
];

/**
 * Tabel daftar entry Barang Masuk (kit `DataTable`): klik baris membuka detail (`rowTo`), ponsel (< 768 px) otomatis
 * merender kartu. Aksi baris Hapus/Pulihkan hanya muncul bila `onDelete`/`onRestore` diberikan untuk entry berhak edit.
 */
export function ArrivalsTable({
  entries,
  canEdit,
  onDelete,
  onRestore,
  pendingId,
  filtered,
  onClearFilters,
  emptyAction,
  isLoading,
  isError,
  onRetry,
  hasMore,
  loadingMore,
  loadMoreError,
  onLoadMore,
}: ArrivalsTableProps) {
  const mobile = useIsMobile();
  const [showOtherColumns, setShowOtherColumns] = useState(false);
  const columns = useMemo(
    () =>
      showOtherColumns
        ? COLUMNS
        : COLUMNS.map((column) =>
            SECONDARY_COLUMNS.has(column.id) ? { ...column, mobile: 'hide' as const } : column,
          ),
    [showOtherColumns],
  );
  const hasRowActions = Boolean(onDelete || onRestore);
  const actions = hasRowActions
    ? (entry: ArrivalSummaryDto): RowAction[] => {
        if (!canEdit?.(entry)) return [];
        const busy = pendingId === entry.id;
        if (entry.deleted) {
          return onRestore
            ? [
                {
                  id: 'restore',
                  action: 'restore',
                  label: `Pulihkan ${entry.number}`,
                  shortLabel: 'Pulihkan',
                  busy,
                  onSelect: () => onRestore(entry),
                },
              ]
            : [];
        }
        return onDelete
          ? [
              {
                id: 'delete',
                action: 'delete',
                label: `Hapus ${entry.number}`,
                shortLabel: 'Hapus',
                busy,
                onSelect: () => onDelete(entry),
              },
            ]
          : [];
      }
    : undefined;

  return (
    <>
      {mobile && entries.length > 0 ? (
        <div className="flex justify-end">
          <Button
            type="button"
            size="sm"
            variant="outline"
            color="secondary"
            aria-pressed={showOtherColumns}
            onClick={() => setShowOtherColumns((value) => !value)}
          >
            {showOtherColumns ? 'Sembunyikan kolom lain' : 'Tampilkan kolom lain'}
          </Button>
        </div>
      ) : null}
      <DataTable
        rows={entries}
        rowKey={(entry) => entry.id}
        columns={columns}
        label="Daftar Barang Masuk"
        rowTo={(entry) => ({
          to: '/serial/barang-masuk/$entryId',
          params: { entryId: entry.id },
        })}
        selectLabel={(entry) => entry.number}
        actions={actions}
        empty="Belum ada entry Barang Masuk."
        filtered={filtered}
        onClearFilters={onClearFilters}
        emptyAction={emptyAction}
        isLoading={isLoading}
        isError={isError}
        onRetry={onRetry}
        hasMore={hasMore}
        loadingMore={loadingMore}
        loadMoreError={loadMoreError}
        onLoadMore={onLoadMore}
      />
    </>
  );
}
