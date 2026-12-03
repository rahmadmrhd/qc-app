import type { {{dto}} } from '{{typesModule}}';
import { type DataColumn, DataTable, LinkCell } from '@/components/data-table';
@@status: import { ActiveStatusBadge } from '@/components/status-badge';

export interface {{pascal}}TableProps {
  rows: readonly {{dto}}[];
  filtered?: boolean;
  onClearFilters?: () => void;
  isLoading?: boolean;
  isError?: boolean;
  onRetry?: () => void;
}

@@status: /** Daftar {{label}} (kit CRUD): nama menaut ke View; di ponsel menjadi kartu (nama = judul, status = lencana). */
@@nostatus: /** Daftar {{label}} (kit CRUD): nama menaut ke View; di ponsel menjadi kartu (nama = judul). */
export function {{pascal}}Table({
  rows,
  filtered,
  onClearFilters,
  isLoading,
  isError,
  onRetry,
}: {{pascal}}TableProps) {
  const columns: DataColumn<{{dto}}>[] = [
    {
      id: 'name',
      header: '{{Label}}',
      mobile: 'title',
      cell: (row) => (
        <LinkCell to="/{{kebab}}/${{idParam}}" params={{ {{idParam}}: row.id }}>
          {row.name}
        </LinkCell>
      ),
    },
@@status:     {
@@status:       id: 'status',
@@status:       header: 'Status',
@@status:       cell: (row) => <ActiveStatusBadge status={row.status} />,
@@status:     },
  ];
  return (
    <DataTable
      rows={rows}
      rowKey={(row) => row.id}
      columns={columns}
      label="Daftar {{label}}"
      rowTo={(row) => ({ to: '/{{kebab}}/${{idParam}}', params: { {{idParam}}: row.id } })}
      empty="Belum ada {{label}}."
      filtered={filtered}
      onClearFilters={onClearFilters}
      isLoading={isLoading}
      isError={isError}
      onRetry={onRetry}
    />
  );
}
