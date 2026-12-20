import type { ArrivalSerialGroupBy, ArrivalSerialRowDto } from '@shared/contract';
import { Link } from '@tanstack/react-router';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { describeError } from '@/lib/api/describe-error';
import { TreeGuides } from '@/modules/countrylock-admin/components/tree-guides';
import { treeGuides } from '@/modules/countrylock-admin/lib/file-tree';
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
  // Kunci grup yang dilipat (tingkat 1: `k1`, tingkat 2: `k1\0k2`); bawaan semua terbuka.
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setClosed((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const tree = useMemo(() => {
    type Node =
      | { kind: 'g1' | 'g2'; key: string; label: string; count: number; depth: number }
      | { kind: 'row'; row: ArrivalSerialRowDto; depth: number };
    const count1 = new Map<string, number>();
    const count2 = new Map<string, number>();
    for (const row of rows) {
      const k1 = first.key(row);
      const k2 = `${k1}\u0000${second.key(row)}`;
      count1.set(k1, (count1.get(k1) ?? 0) + 1);
      count2.set(k2, (count2.get(k2) ?? 0) + 1);
    }
    const nodes: Node[] = [];
    let prev1 = '';
    let prev2 = '';
    for (const row of rows) {
      const k1 = first.key(row);
      const k2 = `${k1}\u0000${second.key(row)}`;
      if (k1 !== prev1) {
        nodes.push({
          kind: 'g1',
          key: k1,
          label: first.label(row),
          count: count1.get(k1) ?? 0,
          depth: 0,
        });
        prev1 = k1;
        prev2 = '';
      }
      if (closed.has(k1)) continue;
      if (k2 !== prev2) {
        nodes.push({
          kind: 'g2',
          key: k2,
          label: second.label(row),
          count: count2.get(k2) ?? 0,
          depth: 1,
        });
        prev2 = k2;
      }
      if (closed.has(k2)) continue;
      nodes.push({ kind: 'row', row, depth: 2 });
    }
    return nodes;
  }, [rows, first, second, closed]);
  const guides = useMemo(() => treeGuides(tree.map((n) => n.depth)), [tree]);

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
  const body: ReactNode[] = tree.map((node, index) => {
    const lanes = <TreeGuides guides={guides[index] ?? []} />;
    if (node.kind !== 'row') {
      const isClosed = closed.has(node.key);
      const Chevron = isClosed ? ChevronRight : ChevronDown;
      return (
        <tr key={`${node.kind}-${node.key}`}>
          <th
            colSpan={columns}
            className={`border-b p-0 text-left ${node.kind === 'g1' ? 'bg-muted' : 'bg-muted/50'}`}
          >
            <div className="flex items-stretch">
              {lanes}
              <button
                type="button"
                aria-expanded={!isClosed}
                aria-label={`${isClosed ? 'Buka' : 'Lipat'} ${node.label}`}
                className="flex min-w-0 flex-1 items-center gap-1.5 px-3 py-2 text-left hover:bg-muted"
                onClick={() => toggle(node.key)}
              >
                <Chevron className="size-4 shrink-0" aria-hidden="true" />
                <span
                  className={node.kind === 'g1' ? 'text-sm font-semibold' : 'text-xs font-medium'}
                >
                  {node.label}
                </span>
                <span className="text-xs font-normal text-muted-foreground">({node.count})</span>
              </button>
            </div>
          </th>
        </tr>
      );
    }
    const { row } = node;
    return (
      <tr key={row.id} className="hover:bg-muted/40">
        <td className="border-b p-0 font-mono text-xs">
          <div className="flex items-stretch">
            {lanes}
            <span className="px-3 py-2">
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
            </span>
          </div>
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
      </tr>
    );
  });

  return (
    <div className="space-y-2">
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          color="secondary"
          onClick={() => setClosed(new Set())}
        >
          Buka semua
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          color="secondary"
          onClick={() => setClosed(new Set(rows.map((r) => first.key(r))))}
        >
          Lipat semua
        </Button>
      </div>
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
