import { formatBuLabel } from '@shared/business-units';
import type { SerialCaseRowDto, SerialReportSummaryDto } from '@shared/contract';
import { SERIAL_STATUSES, type SerialStatus } from '@shared/serials';
import { useInfiniteQuery } from '@tanstack/react-query';
import { type DataColumn, DataTable, LinkCell } from '@/components/data-table';
import { LinkMultiField, type LinkOption } from '@/components/link-field';
import { FilterBar, FilterChip, multiFilterDisplay } from '@/components/page/filter-bar';
import { ListPage } from '@/components/page/list-page';
import { Select } from '@/components/select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FILTER_LIST_MAX } from '@/lib/filter-limits';
import { useUrlSyncedText } from '@/modules/access/lib/use-url-synced-text';
import { buIdsWithLevelOf } from '@/modules/auth/permissions';
import { useMe } from '@/modules/auth/use-me';
import {
  type CaseSearch,
  caseFilterOfSearch,
  effectiveBuIds,
  effectiveCaseStatus,
  effectiveCaseView,
  effectiveReportStatuses,
  reportFilterOfSearch,
} from '../lib/case-filter';
import { CUSTODY_LABEL, daysSpan, formatDay, STATUS_LABEL, serialLabel } from '../lib/labels';
import { serialCaseListQueryOptions, serialReportListQueryOptions } from '../queries';
import { SerialStatusBadge } from './serial-status-badge';

export interface CaseListPageProps {
  search: CaseSearch;
  onSearchChange: (patch: Partial<CaseSearch>) => void;
  /** Buka halaman Lapor Rusak; tidak diberikan bagi pengguna tanpa hak menulis serial. */
  onReport?: (() => void) | undefined;
}

const STATUS_OPTIONS = [
  { value: 'all', label: 'Semua laporan' },
  { value: 'active', label: 'Laporan aktif' },
  { value: 'closed', label: 'Laporan selesai' },
];

const UNIT_STATUS_OPTIONS: LinkOption[] = SERIAL_STATUSES.map((s) => ({
  id: s,
  label: STATUS_LABEL[s],
}));

/**
 * Daftar Laporan Rusak (`LP/<BU>/YYMM-iiii`): satu baris per induk LP beserta jumlah unit, sebaran status unit /
 * hasil penutupan, BU, durasi, pelapor, dan ringkasan catatan global.
 */
export function CaseListPage({ search, onSearchChange, onReport }: CaseListPageProps) {
  const me = useMe();
  const view = effectiveCaseView(search);
  const reportList = useInfiniteQuery({
    ...serialReportListQueryOptions(reportFilterOfSearch(search)),
    enabled: view === 'reports',
  });
  const unitList = useInfiniteQuery({
    ...serialCaseListQueryOptions(caseFilterOfSearch(search)),
    enabled: view === 'units',
  });
  const activeQuery = view === 'units' ? unitList : reportList;
  const items = reportList.data?.pages.flatMap((page) => page.items) ?? [];
  const unitItems = unitList.data?.pages.flatMap((page) => page.items) ?? [];
  const shownCount = view === 'units' ? unitItems.length : items.length;
  const readable = new Set([
    ...buIdsWithLevelOf(me, 'serial', 'view'),
    ...buIdsWithLevelOf(me, 'serialservice', 'view'),
  ]);
  const buOptions: LinkOption[] = (me.businessUnits ?? [])
    .filter((bu) => !bu.deleted && readable.has(bu.id))
    .map((bu) => ({ id: bu.id, label: formatBuLabel(bu) }));
  const buLabel = (id: string) =>
    buOptions.find((option) => option.id === id)?.label ?? 'BU tidak dikenal';
  const [text, setText] = useUrlSyncedText(search.q ?? '', (value) =>
    onSearchChange({ q: value.trim() === '' ? undefined : value.trim() }),
  );
  const status = effectiveCaseStatus(search);
  const buIds = effectiveBuIds(search);
  const unitStatuses = effectiveReportStatuses(search);
  const filtered =
    search.q !== undefined || buIds.length > 0 || status !== 'all' || unitStatuses.length > 0;

  const columns: DataColumn<SerialReportSummaryDto>[] = [
    {
      id: 'number',
      header: 'Nomor LP',
      mobile: 'title',
      cell: (entry) => (
        <>
          <span className="font-mono">
            <LinkCell to="/serial/reports/$caseId" params={{ caseId: entry.id }} tour="case-open">
              {entry.number}
            </LinkCell>
          </span>
          <div className="text-xs text-muted-foreground">{formatDay(entry.openedOn)}</div>
        </>
      ),
    },
    {
      id: 'units',
      header: 'Serial Number',
      cell: (entry) => (
        <div className="space-y-0.5 text-sm">
          <div className="font-medium tabular-nums">
            {Math.max(0, entry.totalUnitCount - entry.removedUnitCount)} Serial Number
          </div>
          {entry.removedUnitCount > 0 ? (
            <div className="text-xs text-muted-foreground tabular-nums">
              {entry.removedUnitCount} dikeluarkan
            </div>
          ) : null}
          {entry.photoCount > 0 ? (
            <div className="text-xs text-muted-foreground tabular-nums">
              {entry.photoCount} foto
            </div>
          ) : null}
        </div>
      ),
    },
    {
      id: 'bu',
      header: 'BU',
      cell: (entry) => formatBuLabel({ code: entry.buCode, name: entry.buName }),
    },
    {
      id: 'status',
      header: 'Status',
      mobile: 'badge',
      cell: (entry) =>
        entry.isOpen ? (
          <div className="space-y-1">
            <Badge variant="soft" color="warning">
              Laporan aktif
            </Badge>
            <div className="flex flex-wrap gap-1">
              {Object.entries(entry.statusCounts).map(([st, count]) =>
                count && count > 0 ? (
                  <span key={st} className="text-[11px] text-muted-foreground">
                    {STATUS_LABEL[st as SerialStatus] ?? st}: {count}
                  </span>
                ) : null,
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-1">
            <Badge
              variant="soft"
              color={
                entry.outcomeCounts.broken > 0 && entry.outcomeCounts.good === 0
                  ? 'destructive'
                  : 'success'
              }
            >
              Selesai ({entry.outcomeCounts.good} Lolos · {entry.outcomeCounts.broken} Rusak)
            </Badge>
            {entry.closedOn ? (
              <div className="text-xs text-muted-foreground">
                Selesai {formatDay(entry.closedOn)}
              </div>
            ) : null}
          </div>
        ),
    },
    {
      id: 'duration',
      header: 'Durasi',
      cell: (entry) =>
        entry.isOpen
          ? `Berjalan ${daysSpan(entry.durationDays)}`
          : `Selesai dalam ${daysSpan(entry.durationDays)}`,
    },
    {
      id: 'reporter',
      header: 'Pelapor',
      className: 'max-w-44 truncate',
      cell: (entry) => <span title={entry.reporter}>{entry.reporterName || entry.reporter}</span>,
    },
    {
      id: 'summary',
      header: 'Ringkasan',
      className: 'max-w-80',
      cell: (entry) => (
        <span title={entry.summary} className="line-clamp-4 whitespace-pre-line break-words">
          {entry.summary || '—'}
        </span>
      ),
    },
  ];

  const unitColumns: DataColumn<SerialCaseRowDto>[] = [
    {
      id: 'serial',
      header: 'Serial Number',
      mobile: 'title',
      cell: (entry) => (
        <>
          <span className="font-mono">
            <LinkCell
              to="/serial/reports/$caseId"
              params={{ caseId: entry.reportId || entry.id }}
              search={{ highlight: entry.serialId }}
              tour="case-open"
            >
              {serialLabel(entry)}
            </LinkCell>
          </span>
          <div className="font-mono text-xs text-muted-foreground">{entry.number}</div>
        </>
      ),
    },
    {
      id: 'item',
      header: 'Item',
      cell: (entry) => entry.itemLabel || '—',
    },
    {
      id: 'bu',
      header: 'BU & Lokasi',
      cell: (entry) => (
        <div className="space-y-0.5 text-sm">
          <div>{formatBuLabel({ code: entry.buCode, name: entry.buName })}</div>
          <div className="text-xs text-muted-foreground">
            {entry.locationName || '—'} · {CUSTODY_LABEL[entry.custody]}
          </div>
        </div>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      mobile: 'badge',
      cell: (entry) => (
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <SerialStatusBadge status={entry.status} />
            <span className="text-xs text-muted-foreground">{daysSpan(entry.daysInStatus)}</span>
          </div>
          {entry.removedAt ? (
            <div className="text-xs text-muted-foreground">
              Dikeluarkan{entry.removedReason ? `: ${entry.removedReason}` : ''}
            </div>
          ) : entry.closedOn ? (
            <div className="text-xs text-muted-foreground">Selesai {formatDay(entry.closedOn)}</div>
          ) : null}
        </div>
      ),
    },
    {
      id: 'duration',
      header: 'Durasi',
      cell: (entry) =>
        entry.closedOn === null
          ? `Berjalan ${daysSpan(entry.durationDays)}`
          : `Selesai dalam ${daysSpan(entry.durationDays)}`,
    },
    {
      id: 'summary',
      header: 'Ringkasan',
      className: 'max-w-72 truncate',
      cell: (entry) => {
        const text = entry.unitNote || entry.summary;
        return <span title={text}>{text || '—'}</span>;
      },
    },
  ];

  return (
    <ListPage
      title="Laporan"
      count={
        activeQuery.isSuccess && (shownCount > 0 || filtered)
          ? `${shownCount}${activeQuery.hasNextPage ? '+' : ''} ${view === 'units' ? 'Serial Number' : 'laporan'}`
          : undefined
      }
      createAction={
        onReport ? { label: 'Lapor Rusak', onClick: onReport, tour: 'case-report' } : undefined
      }
      filters={
        <div className="space-y-3" data-tour="case-filters">
          <fieldset
            aria-label="Mode tampilan laporan"
            className="inline-flex items-center gap-1 rounded-md border bg-muted/30 p-0.5"
          >
            <Button
              type="button"
              size="sm"
              variant={view === 'reports' ? 'solid' : 'ghost'}
              color={view === 'reports' ? 'primary' : 'secondary'}
              aria-pressed={view === 'reports'}
              onClick={() => onSearchChange({ view: undefined })}
            >
              Per laporan
            </Button>
            <Button
              type="button"
              size="sm"
              variant={view === 'units' ? 'solid' : 'ghost'}
              color={view === 'units' ? 'primary' : 'secondary'}
              aria-pressed={view === 'units'}
              onClick={() => onSearchChange({ view: 'units' })}
            >
              Per unit
            </Button>
          </fieldset>
          <FilterBar
            search={{
              value: text,
              onChange: setText,
              placeholder: 'Awalan nomor LP atau serial',
              label: 'Cari nomor LP atau Serial Number',
            }}
          >
            <FilterChip
              label="Status"
              display={
                status === 'all' ? null : STATUS_OPTIONS.find((o) => o.value === status)?.label
              }
              onClear={() => onSearchChange({ status: undefined })}
            >
              <Select
                id="case-filter-status"
                label="Filter status laporan"
                hideLabel
                options={STATUS_OPTIONS}
                value={status}
                onValueChange={(next) =>
                  onSearchChange({
                    status: next === 'all' ? undefined : (next as CaseSearch['status']),
                  })
                }
              />
            </FilterChip>
            <FilterChip
              label="BU"
              display={multiFilterDisplay(buIds.map(buLabel))}
              onClear={() => onSearchChange({ buIds: undefined, bu: undefined })}
            >
              <LinkMultiField
                maxSelected={FILTER_LIST_MAX}
                id="case-filter-bu"
                label="Filter BU"
                hideLabel
                placeholder="Semua BU"
                localFilter
                highlight
                value={buIds}
                labelOf={buLabel}
                options={buOptions}
                onChange={(next) =>
                  onSearchChange({ buIds: next.length > 0 ? next : undefined, bu: undefined })
                }
              />
            </FilterChip>
            <FilterChip
              label="Status Serial Number"
              display={multiFilterDisplay(unitStatuses.map((s) => STATUS_LABEL[s] ?? s))}
              onClear={() => onSearchChange({ statuses: undefined })}
            >
              <LinkMultiField
                maxSelected={FILTER_LIST_MAX}
                id="case-filter-unit-statuses"
                label="Filter status Serial Number"
                hideLabel
                placeholder="Semua status Serial Number"
                localFilter
                highlight
                value={unitStatuses}
                labelOf={(id) => STATUS_LABEL[id as SerialStatus] ?? id}
                options={UNIT_STATUS_OPTIONS}
                onChange={(next) =>
                  onSearchChange({
                    statuses: next.length > 0 ? (next as SerialStatus[]) : undefined,
                  })
                }
              />
            </FilterChip>
          </FilterBar>
        </div>
      }
    >
      <div data-tour="case-table">
        {view === 'units' ? (
          <DataTable
            rows={unitItems}
            rowKey={(entry) => entry.id}
            columns={unitColumns}
            label="Daftar unit laporan rusak"
            rowTo={(entry) => ({
              to: '/serial/reports/$caseId',
              params: { caseId: entry.reportId || entry.id },
              search: { highlight: entry.serialId },
            })}
            empty={
              onReport
                ? 'Belum ada laporan di sini. Kalau ada unit bermasalah, laporkan lewat tombol Lapor Rusak.'
                : 'Belum ada laporan di sini.'
            }
            filtered={filtered}
            onClearFilters={() =>
              onSearchChange({
                q: undefined,
                buIds: undefined,
                bu: undefined,
                status: undefined,
                statuses: undefined,
              })
            }
            isLoading={unitList.isPending}
            isError={unitList.isLoadingError}
            onRetry={() => void unitList.refetch()}
            hasMore={unitList.hasNextPage}
            loadingMore={unitList.isFetchingNextPage}
            loadMoreError={unitList.isFetchNextPageError}
            onLoadMore={() => void unitList.fetchNextPage()}
          />
        ) : (
          <DataTable
            rows={items}
            rowKey={(entry) => entry.id}
            columns={columns}
            label="Daftar laporan rusak"
            rowTo={(entry) => ({ to: '/serial/reports/$caseId', params: { caseId: entry.id } })}
            empty={
              onReport
                ? 'Belum ada laporan di sini. Kalau ada unit bermasalah, laporkan lewat tombol Lapor Rusak.'
                : 'Belum ada laporan di sini.'
            }
            filtered={filtered}
            onClearFilters={() =>
              onSearchChange({
                q: undefined,
                buIds: undefined,
                bu: undefined,
                status: undefined,
                statuses: undefined,
              })
            }
            isLoading={reportList.isPending}
            isError={reportList.isLoadingError}
            onRetry={() => void reportList.refetch()}
            hasMore={reportList.hasNextPage}
            loadingMore={reportList.isFetchingNextPage}
            loadMoreError={reportList.isFetchNextPageError}
            onLoadMore={() => void reportList.fetchNextPage()}
          />
        )}
      </div>
    </ListPage>
  );
}
