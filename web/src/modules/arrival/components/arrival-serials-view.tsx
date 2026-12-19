import type { ArrivalSerialGroupBy, ArrivalSerialRowDto } from '@shared/contract';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { describeError } from '@/lib/api/describe-error';
import { formatDay } from '@/modules/serial/lib/labels';

export interface ArrivalSerialsViewProps {
  rows: readonly ArrivalSerialRowDto[];
  groupBy: ArrivalSerialGroupBy;
  isLoading: boolean;
  isError: boolean;
  error?: unknown;
  filtered: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onRetry: () => void;
  onLoadMore: () => void;
}

const itemLabel = (row: ArrivalSerialRowDto): string => row.itemName || row.sku;
const entryLabel = (row: ArrivalSerialRowDto): string =>
  `${row.entryNumber} · ${formatDay(row.arrivedOn)}`;

/** Kunci dan label dua tingkat pengelompokan menurut urutan yang dipilih. */
interface Level {
  key: (row: ArrivalSerialRowDto) => string;
  label: (row: ArrivalSerialRowDto) => string;
}

function levelsOf(groupBy: ArrivalSerialGroupBy): [Level, Level] {
  const entry: Level = {
    key: (r: ArrivalSerialRowDto) => r.entryId,
    label: entryLabel,
  };
  const item: Level = {
    key: (r: ArrivalSerialRowDto) => r.itemId || r.sku,
    label: itemLabel,
  };
  return groupBy === 'item-entry' ? [item, entry] : [entry, item];
}

/**
 * Daftar serial lintas entry Barang Masuk dengan pengelompokan bersarang (Kode BM lalu Tipe, atau Tipe lalu Kode BM).
 * Baris sudah terurut dari server menurut `groupBy`, jadi judul grup cukup muncul saat kuncinya berganti. Ponsel hanya
 * menampilkan kolom penting; "Tampilkan kolom lain" menambah SKU dan BU.
 */
export function ArrivalSerialsView({
  rows,
  groupBy,
  isLoading,
  isError,
  error,
  filtered,
  hasMore,
  loadingMore,
  onRetry,
  onLoadMore,
}: ArrivalSerialsViewProps) {
  const mobile = useIsMobile();
  const [expanded, setExpanded] = useState(false);
  const showAll = !mobile || expanded;
  const [first, second] = levelsOf(groupBy);

  if (isLoading) return <p className="p-4 text-sm text-muted-foreground">Memuat serial…</p>;
  if (isError && rows.length === 0) {
    return (
      <div className="space-y-2 p-4 text-sm">
        <p className="text-destructive-text">{describeError(error)}</p>
        <Button type="button" size="sm" variant="outline" color="primary" onClick={onRetry}>
          Coba lagi
        </Button>
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <p className="p-4 text-sm text-muted-foreground">
        {filtered ? 'Tidak ada serial yang cocok.' : 'Belum ada serial Barang Masuk.'}
      </p>
    );
  }

  const columns = showAll ? 5 : 2;
  let prevFirst = '';
  let prevSecond = '';
  const body: ReactNode[] = [];
  for (const row of rows) {
    const k1 = first.key(row);
    const k2 = `${k1}\u0000${second.key(row)}`;
    if (k1 !== prevFirst) {
      body.push(
        <tr key={`g1-${k1}-${row.id}`}>
          <th
            colSpan={columns}
            className="border-b bg-muted px-3 py-2 text-left text-sm font-semibold"
          >
            {first.label(row)}
          </th>
        </tr>,
      );
      prevFirst = k1;
      prevSecond = '';
    }
    if (k2 !== prevSecond) {
      body.push(
        <tr key={`g2-${k2}-${row.id}`}>
          <th
            colSpan={columns}
            className="border-b bg-muted/50 px-3 py-1.5 pl-6 text-left text-xs font-medium text-muted-foreground"
          >
            {second.label(row)}
          </th>
        </tr>,
      );
      prevSecond = k2;
    }
    body.push(
      <tr key={row.id} className="hover:bg-muted/40">
        <td className="border-b px-3 py-2 font-mono text-xs">
          {row.serialId ? (
            <Link
              to="/serial/$serialId"
              params={{ serialId: row.serialId }}
              className="font-medium text-info-text underline-offset-4 hover:underline"
            >
              {row.serial}
            </Link>
          ) : (
            row.serial
          )}
        </td>
        <td className="border-b px-3 py-2 font-mono text-xs">
          {row.cartonId || <span className="text-muted-foreground">—</span>}
        </td>
        {showAll ? (
          <>
            <td className="border-b px-3 py-2 whitespace-nowrap">{row.sku}</td>
            <td className="border-b px-3 py-2 whitespace-nowrap">{row.buCode}</td>
            <td className="border-b px-3 py-2 whitespace-nowrap text-muted-foreground">
              {row.serialId ? 'Tercatat' : 'Belum dicatat'}
            </td>
          </>
        ) : null}
      </tr>,
    );
  }

  return (
    <div className="space-y-2">
      {mobile ? (
        <div className="flex justify-end">
          <Button
            type="button"
            size="sm"
            variant="outline"
            color="secondary"
            aria-pressed={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? 'Sembunyikan kolom lain' : 'Tampilkan kolom lain'}
          </Button>
        </div>
      ) : null}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table
          className="w-full border-separate border-spacing-0 text-sm"
          aria-label="Daftar serial Barang Masuk"
        >
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="border-b px-3 py-2 text-left font-medium">Serial</th>
              <th className="border-b px-3 py-2 text-left font-medium">Carton ID</th>
              {showAll ? (
                <>
                  <th className="border-b px-3 py-2 text-left font-medium">SKU</th>
                  <th className="border-b px-3 py-2 text-left font-medium">BU</th>
                  <th className="border-b px-3 py-2 text-left font-medium">Status</th>
                </>
              ) : null}
            </tr>
          </thead>
          <tbody>{body}</tbody>
        </table>
      </div>
      {isError ? (
        <p className="text-sm text-destructive-text">
          Gagal memuat serial berikutnya. {describeError(error)}
        </p>
      ) : null}
      {hasMore ? (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            color="primary"
            disabled={loadingMore}
            onClick={onLoadMore}
          >
            {loadingMore ? 'Memuat…' : 'Muat lebih banyak'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
