import { createFileRoute } from '@tanstack/react-router';
import { type DataColumn, DataTable } from '@/components/data-table';
import { ListPage } from '@/components/page/list-page';
import { requirePermission } from '@/modules/auth/permissions';

/** Baris contoh: ganti dengan DTO dari shared/contract.ts dan data dari modules/{{module}}/queries.ts. */
interface {{pascal}}Row {
  id: string;
  name: string;
}

const COLUMNS: DataColumn<{{pascal}}Row>[] = [
  { id: 'name', header: 'Nama', mobile: 'title', cell: (row) => row.name },
];

// Halaman daftar yang bukan tujuan butir menu wajib punya `crumb`; daftar tidak menyatakan `pageWidth`.
// Mau masuk menu? Tambahkan butirnya di web/src/app/navigation.ts lalu HAPUS `crumb` di bawah.
export const Route = createFileRoute('/_app/{{module}}/{{page}}/')({
  staticData: { crumb: '{{title}}' },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, '{{permission}}', 'view'),
  component: {{pascal}}Page,
});

function {{pascal}}Page() {
  // Ganti dengan `useQuery(...)` dari queries.ts modul (isLoading/isError/onRetry dioper ke DataTable).
  const rows: {{pascal}}Row[] = [];
  return (
    <ListPage title="{{title}}">
      <DataTable
        rows={rows}
        rowKey={(row) => row.id}
        columns={COLUMNS}
        label="Daftar {{titleLower}}"
        empty="Belum ada data."
      />
    </ListPage>
  );
}
