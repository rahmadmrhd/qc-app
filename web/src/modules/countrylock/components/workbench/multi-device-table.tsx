// Tabel perangkat Multi (butir 62, gaya kit `DataTable`): kolom checkbox paling kiri untuk aksi massal (Inject, Stop,
// Hapus lewat `BulkBar`), kolom Aksi berisi SATU dropdown per baris dari `rowActions(row)`. Klik badan baris (bukan
// checkbox/sel Aksi) memilihnya sebagai baris yang ditampilkan di penampil dan panel bawah (menggantikan tombol
// "Lihat" dan tab-per-perangkat lama). Baris `credentialsExhausted` menampilkan badge "Ditolak" dan tombol inline
// "Isi kredensial…" (butir dinamis kredensial, §5.10).

import {
  BulkBar,
  type DataColumn,
  DataTable,
  type RowAction,
  type RowSelection,
  useBulkAction,
} from '@/components/data-table';
import { Spinner } from '@/components/spinner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface MultiRow {
  mac: string;
  ip: string;
  model: string;
  serial: string;
  status: string;
  /** Warna badge status; tiada = netral. */
  tone?: 'secondary' | 'primary' | 'info' | 'warning' | 'success' | 'destructive';
  /** Inject sedang berjalan: badge memuat ikon berputar. */
  busy?: boolean;
  country?: string;
  pingable?: boolean;
  credentialsExhausted: boolean;
}

interface BulkActions {
  inject(macs: string[]): void;
  stop(macs: string[]): void;
  /**
   * OPSIONAL (Task 9): mesin Multi (`countrylock/src/multi/engine.ts`, tidak boleh disentuh) tidak punya aksi
   * "hapus perangkat" manual — baris hilang sendiri saat lease DHCP-nya berakhir (`res.removed`, otomatis). Pemanggil
   * yang memang punya aksi hapus (mis. tabel serupa di luar Multi) boleh mengisinya; tanpa ini tombol "Hapus" di bar
   * massal TIDAK dirender sama sekali, bukan ditampilkan nonaktif beralasan (ia memang tak berlaku di sini).
   */
  remove?(macs: string[]): void;
}

/** Tahap bulk sinkron: dibungkus jadi promise agar cocok dengan kontrak `useBulkAction.send`. */
async function runSync(
  ids: string[],
  action: (macs: string[]) => void,
): Promise<{ mac: string }[]> {
  action(ids);
  return ids.map((mac) => ({ mac }));
}

export function MultiDeviceTable(p: {
  rows: readonly MultiRow[];
  /** MAC baris yang sedang ditampilkan di penampil; `null` = belum ada yang dipilih. */
  selectedMac: string | null;
  onSelectRow(mac: string): void;
  selection: RowSelection;
  onBulk: BulkActions;
  rowActions(row: MultiRow): RowAction[];
  onFillCredential(mac: string): void;
}) {
  const inject = useBulkAction<{ mac: string }>({
    selection: p.selection,
    send: (ids) => runSync(ids, p.onBulk.inject),
    verb: 'di-inject',
    subject: 'perangkat',
  });
  const stop = useBulkAction<{ mac: string }>({
    selection: p.selection,
    send: (ids) => runSync(ids, p.onBulk.stop),
    verb: 'dihentikan',
    subject: 'perangkat',
  });
  const removeAction = p.onBulk.remove;
  const remove = useBulkAction<{ mac: string }>({
    selection: p.selection,
    send: (ids) => runSync(ids, removeAction ?? (() => undefined)),
    verb: 'dihapus',
    subject: 'perangkat',
  });
  const busy = inject.busy || stop.busy || remove.busy;

  const columns: DataColumn<MultiRow>[] = [
    {
      id: 'ping',
      header: 'Ping',
      cell: (row) => {
        const label = row.pingable ? 'Merespon ping' : 'Tidak merespon ping';
        return (
          <span
            role="img"
            aria-label={label}
            title={label}
            className={cn(
              'inline-block size-2.5 rounded-full',
              row.pingable ? 'bg-success' : 'bg-muted-foreground/40',
            )}
          />
        );
      },
    },
    {
      id: 'ip',
      header: 'Alamat',
      mobile: 'title',
      cell: (row) => <span className="font-mono text-xs">{row.ip}</span>,
    },
    { id: 'model', header: 'Tipe', cell: (row) => (row.model === '' ? '—' : row.model) },
    {
      id: 'serial',
      header: 'Serial',
      cell: (row) => (
        <span className="font-mono text-xs">{row.serial === '' ? '—' : row.serial}</span>
      ),
    },
    { id: 'country', header: 'Negara', cell: (row) => row.country || '—' },
    {
      id: 'status',
      header: 'Status',
      mobile: 'badge',
      cell: (row) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            variant="soft"
            color={row.credentialsExhausted ? 'destructive' : (row.tone ?? 'secondary')}
          >
            {row.busy ? <Spinner /> : null}
            {row.credentialsExhausted ? 'Ditolak' : row.status === '' ? '—' : row.status}
          </Badge>
          {row.credentialsExhausted ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              color="primary"
              data-no-open=""
              aria-label={`Isi kredensial perangkat ${row.mac}`}
              onClick={() => p.onFillCredential(row.mac)}
            >
              Isi kredensial…
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2">
      <BulkBar count={p.selection.count} onClear={p.selection.clear} busy={busy}>
        <Button type="button" size="sm" variant="outline" color="primary" onClick={inject.run}>
          Inject
        </Button>
        <Button type="button" size="sm" variant="outline" color="secondary" onClick={stop.run}>
          Stop
        </Button>
        {removeAction ? (
          <Button type="button" size="sm" variant="soft" color="destructive" onClick={remove.run}>
            Hapus
          </Button>
        ) : null}
      </BulkBar>
      <div className="flex min-h-0 flex-1 flex-col narrow:overflow-auto">
        <DataTable
          rows={p.rows}
          rowKey={(row) => row.mac}
          columns={columns}
          label="Perangkat Multi"
          selectLabel={(row) => `perangkat ${row.mac}`}
          selection={p.selection}
          actions={p.rowActions}
          onOpen={(row) => p.onSelectRow(row.mac)}
          rowClassName={(row) => (row.mac === p.selectedMac ? 'bg-primary/5' : undefined)}
          fit="parent"
          empty="Belum ada perangkat yang terdeteksi."
        />
      </div>
    </div>
  );
}
