import type { QcFormSummaryDto } from '@shared/contract';
import type { ReactNode } from 'react';
import { type DataColumn, DataTable, LinkCell, type RowAction } from '@/components/data-table';
import type { RowSelection } from '@/components/data-table/use-row-selection';
import { DeletedBadge } from '@/components/soft-delete/deleted-badge';
import { ActiveStatusBadge } from '@/components/status-badge';
import { formatStamp } from '@/lib/format-stamp';

export interface QcFormsTableProps {
  forms: readonly QcFormSummaryDto[];
  /** `qcform: edit`: aksi Ubah. */
  canEdit: boolean;
  /** `qcform: manage`: Hapus dan Pulihkan. */
  canManage: boolean;
  deletedView?: boolean;
  /** Form yang sedang diproses (aksi barisnya dinonaktifkan). */
  busyId?: string | null;
  selection?: RowSelection | undefined;
  rowSelectable?: (form: QcFormSummaryDto) => boolean;
  onEdit: (form: QcFormSummaryDto) => void;
  onDelete: (form: QcFormSummaryDto) => void;
  onRestore: (form: QcFormSummaryDto) => void;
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

/**
 * Tabel Template Form QC (kit CRUD): [Aksi][Nama → View][Tipe terhubung][Versi][Isian][Hasil][Status]. Hapus hanya untuk form
 * Nonaktif (server menolak selain itu); di ponsel menjadi kartu (Nama = judul, Status = badge).
 */
export function QcFormsTable({
  forms,
  canEdit,
  canManage,
  deletedView = false,
  busyId = null,
  selection,
  rowSelectable,
  onEdit,
  onDelete,
  onRestore,
  ...rest
}: QcFormsTableProps) {
  const columns: DataColumn<QcFormSummaryDto>[] = [
    {
      id: 'name',
      header: 'Nama',
      mobile: 'title',
      cell: (form) => (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <LinkCell to="/qcform/$formId" params={{ formId: form.id }}>
            {form.name}
          </LinkCell>
          {form.deleted ? <DeletedBadge /> : null}
        </span>
      ),
    },
    { id: 'items', header: 'Tipe terhubung', align: 'right', cell: (form) => form.itemCount },
    { id: 'version', header: 'Versi', align: 'right', cell: (form) => `v${form.version}` },
    { id: 'fields', header: 'Isian', align: 'right', cell: (form) => form.fieldCount },
    { id: 'results', header: 'Hasil', align: 'right', cell: (form) => form.resultCount },
    ...(deletedView
      ? ([
          {
            id: 'deletedBy',
            header: 'Dihapus oleh',
            cell: (form) => form.deleted?.deletedBy ?? '—',
          },
          {
            id: 'deletedAt',
            header: 'Dihapus pada',
            cell: (form) => (form.deleted ? formatStamp(form.deleted.deletedAt) : '—'),
          },
        ] satisfies DataColumn<QcFormSummaryDto>[])
      : ([
          {
            id: 'status',
            header: 'Status',
            cell: (form) => <ActiveStatusBadge status={form.status} />,
          },
          {
            id: 'updatedAt',
            header: 'Diperbarui',
            className: 'text-sm text-muted-foreground',
            cell: (form) => formatStamp(form.updatedAt),
          },
        ] satisfies DataColumn<QcFormSummaryDto>[])),
  ];

  const actions = (form: QcFormSummaryDto): RowAction[] => {
    const busy = busyId === form.id;
    if (form.deleted || deletedView) {
      return [
        {
          id: 'restore',
          action: 'restore',
          label: `Pulihkan ${form.name}`,
          shortLabel: 'Pulihkan',
          hidden: !canManage,
          busy,
          onSelect: () => onRestore(form),
        },
      ];
    }
    return [
      {
        id: 'edit',
        action: 'edit',
        label: `Ubah ${form.name}`,
        shortLabel: 'Ubah',
        hidden: !canEdit,
        disabled: busy,
        onSelect: () => onEdit(form),
      },
      {
        id: 'delete',
        action: 'delete',
        label: `Hapus ${form.name}`,
        shortLabel: 'Hapus',
        hidden: !(canManage && form.status === 'inactive'),
        busy,
        onSelect: () => onDelete(form),
      },
    ];
  };

  return (
    <DataTable
      rows={forms}
      rowKey={(form) => form.id}
      columns={columns}
      label="Daftar Template Form QC"
      rowTo={(form) => ({ to: '/qcform/$formId', params: { formId: form.id } })}
      selectLabel={(form) => form.name}
      selection={selection}
      rowSelectable={rowSelectable}
      actions={actions}
      empty="Belum ada Template Form QC."
      {...rest}
    />
  );
}
