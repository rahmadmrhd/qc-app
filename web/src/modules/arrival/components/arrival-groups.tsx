import type { ArrivalGroupDto, ArrivalRowDto } from '@shared/contract';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { cn } from 'cn';
import { ChevronDown, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { describeError } from '@/lib/api/describe-error';
import { arrivalRowsQueryOptions } from '../queries';

export interface ArrivalGroupsProps {
  entryId: string;
  groups: readonly ArrivalGroupDto[];
}

function SerialValue({ row }: { row: ArrivalRowDto }) {
  if (row.serialId) {
    return (
      <Link
        to="/serial/$serialId"
        params={{ serialId: row.serialId }}
        className="font-mono font-medium text-info-text underline-offset-4 hover:underline"
      >
        {row.serial}
      </Link>
    );
  }
  return <span className="font-mono">{row.serial}</span>;
}

function RecordBadge({ recorded }: { recorded: boolean }) {
  return recorded ? (
    <Badge variant="soft" color="success">
      Tercatat
    </Badge>
  ) : (
    <Badge variant="soft" color="secondary">
      Belum dicatat
    </Badge>
  );
}

function RowsContent({
  rows,
  totalCount,
  showType,
  isPending,
  isError,
  error,
  hasNextPage,
  isFetchingNextPage,
  isFetchNextPageError,
  onRetry,
  onLoadMore,
  filtered,
}: {
  rows: readonly ArrivalRowDto[];
  totalCount?: number;
  showType?: boolean;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  onRetry: () => void;
  onLoadMore: () => void;
  filtered: boolean;
}) {
  const desktop = useIsDesktop();

  if (isPending) {
    return <p className="px-3 py-3 text-sm text-muted-foreground">Memuat daftar serial…</p>;
  }
  if (isError) {
    return (
      <div className="flex flex-wrap items-center gap-2 px-3 py-3 text-sm">
        <span role="alert" className="text-destructive-text">
          {describeError(error)}
        </span>
        <Button type="button" size="sm" variant="outline" color="primary" onClick={onRetry}>
          Coba lagi
        </Button>
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <p className="px-3 py-3 text-sm text-muted-foreground">
        {filtered ? 'Tidak ada serial atau karton yang cocok.' : 'Belum ada baris serial.'}
      </p>
    );
  }

  return (
    <div>
      {desktop ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                <th scope="col" className="px-3 py-2 font-medium">
                  Serial
                </th>
                {showType ? (
                  <th scope="col" className="px-3 py-2 font-medium">
                    Tipe
                  </th>
                ) : null}
                <th scope="col" className="px-3 py-2 font-medium">
                  Carton ID
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Pencatatan
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((row) => (
                <tr key={row.id} className="hover:bg-muted/30">
                  <td className="px-3 py-2">
                    <SerialValue row={row} />
                  </td>
                  {showType ? <td className="px-3 py-2">{row.itemName}</td> : null}
                  <td className="px-3 py-2 font-mono text-muted-foreground">
                    {row.cartonId || '—'}
                  </td>
                  <td className="px-3 py-2">
                    <RecordBadge recorded={row.serialId !== null} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="divide-y">
          {rows.map((row) => (
            <li key={row.id} className="flex items-start justify-between gap-3 px-3 py-2.5 text-sm">
              <div className="min-w-0 space-y-0.5">
                <div className="break-all">
                  <SerialValue row={row} />
                </div>
                {showType ? <div className="text-xs text-foreground">{row.itemName}</div> : null}
                <div className="font-mono text-xs text-muted-foreground">{row.cartonId || '—'}</div>
              </div>
              <div className="shrink-0">
                <RecordBadge recorded={row.serialId !== null} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-xs text-muted-foreground">
        <span>
          {!filtered && totalCount !== undefined
            ? `Menampilkan ${rows.length} dari ${totalCount}`
            : `Menampilkan ${rows.length} hasil`}
        </span>
        {isFetchNextPageError ? (
          <Button type="button" size="sm" variant="outline" color="primary" onClick={onLoadMore}>
            Coba lagi
          </Button>
        ) : hasNextPage ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            color="primary"
            disabled={isFetchingNextPage}
            onClick={onLoadMore}
          >
            {isFetchingNextPage ? 'Memuat…' : 'Muat lebih banyak'}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function ArrivalGroupItem({
  entryId,
  group,
  open,
  searchQuery,
  onToggle,
}: {
  entryId: string;
  group: ArrivalGroupDto;
  open: boolean;
  searchQuery: string;
  onToggle: () => void;
}) {
  const filter = useMemo(
    () => ({
      itemId: group.itemId,
      ...(searchQuery !== '' ? { q: searchQuery } : {}),
    }),
    [group.itemId, searchQuery],
  );
  const query = useInfiniteQuery(arrivalRowsQueryOptions(entryId, filter, open));
  const rows = query.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={cn(
          'flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-muted/50',
          open && 'border-b bg-muted/60',
        )}
      >
        <ChevronDown
          aria-hidden
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform',
            !open && '-rotate-90',
          )}
        />
        <span className="min-w-0 flex-1 font-semibold break-words">{group.itemName}</span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {group.count} serial · {group.recordedCount} tercatat
        </span>
      </button>
      {open ? (
        <RowsContent
          rows={rows}
          totalCount={group.count}
          isPending={query.isPending}
          isError={query.isLoadingError}
          error={query.error}
          hasNextPage={query.hasNextPage}
          isFetchingNextPage={query.isFetchingNextPage}
          isFetchNextPageError={query.isFetchNextPageError}
          onRetry={() => void query.refetch()}
          onLoadMore={() => void query.fetchNextPage()}
          filtered={searchQuery !== ''}
        />
      ) : null}
    </div>
  );
}

/**
 * Daftar serial pada detail entry Barang Masuk, dikelompokkan dan diurutkan menurut nama tipe (`itemName`).
 * Tiap tipe dimuat bertahap saat dibuka lewat `arrivalRowsQueryOptions`; pencarian menyaring berdasarkan serial atau
 * Carton ID (di dalam grup yang terbuka, atau lintas tipe bila semua grup tertutup).
 */
export function ArrivalGroups({ entryId, groups }: ArrivalGroupsProps) {
  const [rawSearch, setRawSearch] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    const trimmed = rawSearch.trim();
    if (trimmed === searchQuery) return;
    const timer = setTimeout(() => setSearchQuery(trimmed), 250);
    return () => clearTimeout(timer);
  }, [rawSearch, searchQuery]);

  const sortedGroups = useMemo(
    () =>
      [...groups].sort((a, b) =>
        a.itemName.localeCompare(b.itemName, undefined, { sensitivity: 'base' }),
      ),
    [groups],
  );

  // Bila pengguna mencari tanpa membuka grup mana pun, tampilkan hasil pencarian lintas tipe.
  const globalSearchEnabled = searchQuery !== '' && openIds.size === 0;
  const globalSearch = useInfiniteQuery(
    arrivalRowsQueryOptions(entryId, { q: searchQuery }, globalSearchEnabled),
  );
  const globalRows = globalSearch.data?.pages.flatMap((page) => page.items) ?? [];

  function toggleGroup(itemId: string) {
    setOpenIds((previous) => {
      const next = new Set(previous);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Badge variant="soft" color="success">
              Tercatat
            </Badge>
            sudah ada di modul Serial, bisa dibuka
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Badge variant="soft" color="secondary">
              Belum dicatat
            </Badge>
            belum dicatat QC
          </span>
          <span>Diurutkan menurut tipe</span>
        </div>
        <div className="relative w-full sm:w-64">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            aria-label="Cari serial atau karton"
            placeholder="Cari serial atau karton"
            className="pl-8"
            value={rawSearch}
            onChange={(event) => setRawSearch(event.target.value)}
          />
        </div>
      </div>

      {globalSearchEnabled ? (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="border-b bg-muted/60 px-3 py-2 text-xs font-medium text-muted-foreground">
            Hasil pencarian &ldquo;{searchQuery}&rdquo;
          </div>
          <RowsContent
            rows={globalRows}
            showType
            isPending={globalSearch.isPending}
            isError={globalSearch.isLoadingError}
            error={globalSearch.error}
            hasNextPage={globalSearch.hasNextPage}
            isFetchingNextPage={globalSearch.isFetchingNextPage}
            isFetchNextPageError={globalSearch.isFetchNextPageError}
            onRetry={() => void globalSearch.refetch()}
            onLoadMore={() => void globalSearch.fetchNextPage()}
            filtered
          />
        </div>
      ) : null}

      {sortedGroups.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada tipe pada entry ini.</p>
      ) : (
        <div className="space-y-2" data-testid="arrival-groups">
          {sortedGroups.map((group) => (
            <ArrivalGroupItem
              key={group.itemId}
              entryId={entryId}
              group={group}
              open={openIds.has(group.itemId)}
              searchQuery={searchQuery}
              onToggle={() => toggleGroup(group.itemId)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
