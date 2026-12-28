import type { ArrivalSerialGroupBy, ArrivalSerialGroupDto } from '@shared/contract';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Fragment, type ReactNode, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { describeError } from '@/lib/api/describe-error';
import { TreeGuides } from '@/modules/countrylock-admin/components/tree-guides';
import type { TreeGuide } from '@/modules/countrylock-admin/lib/file-tree';
import { formatDay } from '@/modules/serial/lib/labels';
import type { ArrivalSerialsFilter } from '../keys';
import { arrivalSerialGroupsQueryOptions, arrivalSerialsQueryOptions } from '../queries';

/** Filter bersama grup dan serial (tanpa `groupBy`, `parentId`, dan kursor). */
export type ArrivalSerialViewFilter = Pick<ArrivalSerialsFilter, 'q' | 'buIds' | 'itemIds'>;

export interface ArrivalSerialsViewProps {
  filter: ArrivalSerialViewFilter;
  groupBy: ArrivalSerialGroupBy;
  /** Tingkat 1, dimuat halaman (hitungannya tampil di judul). */
  groups: readonly ArrivalSerialGroupDto[];
  isLoading: boolean;
  isError: boolean;
  error?: unknown;
  filtered: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onRetry: () => void;
  onLoadMore: () => void;
}

const groupLabel = (group: ArrivalSerialGroupDto): string =>
  group.kind === 'entry' && group.arrivedOn
    ? `${group.label} · ${formatDay(group.arrivedOn)}`
    : group.label || 'Tanpa tipe';

/** `lanes[i]` = masih ada saudara sesudahnya pada tingkat i+1; lajur terakhir milik baris itu sendiri. */
function guidesOf(lanes: readonly boolean[]): TreeGuide[] {
  return lanes.map((more, index) => {
    const own = index === lanes.length - 1;
    return { vertical: more ? 'full' : own ? 'half' : 'none', elbow: own };
  });
}

interface TreeContext {
  filter: ArrivalSerialViewFilter;
  groupBy: ArrivalSerialGroupBy;
  columns: number;
  showAll: boolean;
  open: ReadonlySet<string>;
  toggle: (key: string) => void;
}

function StatusRow({
  columns,
  lanes,
  children,
}: {
  columns: number;
  lanes: readonly boolean[];
  children: ReactNode;
}) {
  return (
    <tr>
      <td colSpan={columns} className="border-b p-0 text-sm text-muted-foreground">
        <div className="flex items-stretch">
          <TreeGuides guides={guidesOf(lanes)} />
          <div className="flex flex-wrap items-center gap-2 px-3 py-2">{children}</div>
        </div>
      </td>
    </tr>
  );
}

/** Baris keadaan query anak: memuat, galat, atau muat lebih banyak. */
function ChildState({
  columns,
  lanes,
  query,
}: {
  columns: number;
  lanes: readonly boolean[];
  query: {
    isPending: boolean;
    isError: boolean;
    error: unknown;
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    refetch: () => unknown;
    fetchNextPage: () => unknown;
  };
}) {
  if (query.isPending) {
    return (
      <StatusRow columns={columns} lanes={lanes}>
        Memuat…
      </StatusRow>
    );
  }
  if (!query.isError && !query.hasNextPage) return null;
  return (
    <StatusRow columns={columns} lanes={lanes}>
      {query.isError ? (
        <span className="text-destructive-text">{describeError(query.error)}</span>
      ) : null}
      <Button
        type="button"
        size="sm"
        variant="outline"
        color="primary"
        disabled={query.isFetchingNextPage}
        onClick={() => void (query.hasNextPage ? query.fetchNextPage() : query.refetch())}
      >
        {query.isError ? 'Coba lagi' : 'Muat lebih banyak'}
      </Button>
    </StatusRow>
  );
}

function GroupRow({
  group,
  columns,
  lanes,
  isOpen,
  onToggle,
}: {
  group: ArrivalSerialGroupDto;
  columns: number;
  lanes: readonly boolean[];
  isOpen: boolean;
  onToggle: () => void;
}) {
  const Chevron = isOpen ? ChevronDown : ChevronRight;
  const nested = lanes.length > 0;
  const label = groupLabel(group);
  return (
    <tr>
      <th
        colSpan={columns}
        className={`border-b p-0 text-left ${nested ? 'bg-muted/50' : 'bg-muted'}`}
      >
        <div className="flex items-stretch">
          <TreeGuides guides={guidesOf(lanes)} />
          <button
            type="button"
            aria-expanded={isOpen}
            aria-label={`${isOpen ? 'Lipat' : 'Buka'} ${label}`}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-1.5 px-3 py-2 text-left hover:bg-muted"
            onClick={onToggle}
          >
            <Chevron className="size-4 shrink-0" aria-hidden="true" />
            <span className={nested ? 'text-xs font-medium' : 'text-sm font-semibold'}>
              {label}
            </span>
            <span className="text-xs font-normal text-muted-foreground">({group.count})</span>
          </button>
        </div>
      </th>
    </tr>
  );
}

/** Serial satu pasangan (entry, tipe), dimuat 100 per muat saat grup tingkat 2 dibuka. */
function LeafRows({
  entryId,
  itemId,
  lanes,
  tree,
}: {
  entryId: string;
  itemId: string;
  lanes: readonly boolean[];
  tree: TreeContext;
}) {
  const query = useInfiniteQuery(
    arrivalSerialsQueryOptions({
      ...tree.filter,
      groupBy: tree.groupBy,
      entryId,
      itemIds: [itemId],
      limit: 100,
    }),
  );
  const rows = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <>
      {rows.map((row, index) => (
        <tr key={row.id} className="hover:bg-muted/40">
          <td className="border-b p-0 font-mono text-xs">
            <div className="flex items-stretch">
              <TreeGuides
                guides={guidesOf([...lanes, index < rows.length - 1 || query.hasNextPage])}
              />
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
          {tree.showAll ? (
            <>
              <td className="border-b px-3 py-2 whitespace-nowrap">{row.sku}</td>
              <td className="border-b px-3 py-2 whitespace-nowrap">{row.buCode}</td>
              <td className="border-b px-3 py-2 whitespace-nowrap text-muted-foreground">
                {row.serialId ? 'Tercatat' : 'Belum dicatat'}
              </td>
            </>
          ) : null}
        </tr>
      ))}
      <ChildState columns={tree.columns} lanes={[...lanes, false]} query={query} />
    </>
  );
}

/** Grup tingkat 1 beserta anaknya (dimuat saat dibuka). */
function TopGroup({ group, tree }: { group: ArrivalSerialGroupDto; tree: TreeContext }) {
  const isOpen = tree.open.has(group.id);
  return (
    <>
      <GroupRow
        group={group}
        columns={tree.columns}
        lanes={[]}
        isOpen={isOpen}
        onToggle={() => tree.toggle(group.id)}
      />
      {isOpen ? <ChildGroups parent={group} tree={tree} /> : null}
    </>
  );
}

function ChildGroups({ parent, tree }: { parent: ArrivalSerialGroupDto; tree: TreeContext }) {
  const query = useInfiniteQuery(
    arrivalSerialGroupsQueryOptions({
      ...tree.filter,
      groupBy: tree.groupBy,
      parentId: parent.id,
    }),
  );
  const children = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <>
      {children.map((child, index) => {
        const key = `${parent.id}\u0000${child.id}`;
        const more = index < children.length - 1 || query.hasNextPage;
        const isOpen = tree.open.has(key);
        return (
          <Fragment key={key}>
            <GroupRow
              group={child}
              columns={tree.columns}
              lanes={[more]}
              isOpen={isOpen}
              onToggle={() => tree.toggle(key)}
            />
            {isOpen ? (
              <LeafRows
                entryId={parent.kind === 'entry' ? parent.id : child.id}
                itemId={parent.kind === 'item' ? parent.id : child.id}
                lanes={[more]}
                tree={tree}
              />
            ) : null}
          </Fragment>
        );
      })}
      <ChildState columns={tree.columns} lanes={[false]} query={query} />
    </>
  );
}

/**
 * Daftar serial lintas entry Barang Masuk sebagai pohon (Kode BM lalu Tipe, atau Tipe lalu Kode BM): hitungan dari
 * server, mulai tertutup, anak dan serial dimuat saat dibuka. Ponsel hanya menampilkan kolom penting; "Tampilkan kolom
 * lain" menambah SKU, BU, dan status.
 */
export function ArrivalSerialsView({
  filter,
  groupBy,
  groups,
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
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  if (isLoading) return <p className="p-4 text-sm text-muted-foreground">Memuat serial…</p>;
  if (isError && groups.length === 0) {
    return (
      <div className="space-y-2 p-4 text-sm">
        <p className="text-destructive-text">{describeError(error)}</p>
        <Button type="button" size="sm" variant="outline" color="primary" onClick={onRetry}>
          Coba lagi
        </Button>
      </div>
    );
  }
  if (groups.length === 0) {
    return (
      <p className="p-4 text-sm text-muted-foreground">
        {filtered ? 'Tidak ada serial yang cocok.' : 'Belum ada serial Barang Masuk.'}
      </p>
    );
  }

  const tree: TreeContext = {
    filter,
    groupBy,
    columns: showAll ? 5 : 2,
    showAll,
    open,
    toggle: (key) =>
      setOpen((prev) => {
        const next = new Set(prev);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
  };

  return (
    <div className="space-y-2">
      <div className="flex justify-end gap-2">
        {mobile ? (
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
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="outline"
          color="secondary"
          onClick={() => setOpen(new Set())}
        >
          Lipat semua
        </Button>
      </div>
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
          <tbody>
            {groups.map((group) => (
              <TopGroup key={group.id} group={group} tree={tree} />
            ))}
          </tbody>
        </table>
      </div>
      {isError ? (
        <p className="text-sm text-destructive-text">
          Gagal memuat grup berikutnya. {describeError(error)}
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
