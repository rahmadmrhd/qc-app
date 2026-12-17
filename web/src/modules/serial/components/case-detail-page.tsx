import { formatBuLabel } from '@shared/business-units';
import type { SerialReportDetailDto, SerialReportUnitDto } from '@shared/contract';
import { SERVICE_STATUSES } from '@shared/serial-flow';
import { normalizeSerial, SERIAL_STATUSES, type SerialStatus } from '@shared/serials';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  Camera,
  FileText,
  MoreHorizontal,
  Pencil,
  Plus,
  StickyNote,
  Wrench,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { PageContent } from '@/components/page/page-container';
import { DetailList, ViewMeta, ViewPage, ViewSection } from '@/components/page/view-page';
import { Select } from '@/components/select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { cn } from '@/lib/utils';
import { MarkdownView } from '@/modules/markdown/markdown-view';
import {
  CUSTODY_LABEL,
  daysSpan,
  formatDay,
  SERVICE_STAGE_LABEL,
  STATUS_LABEL,
  serialLabel,
} from '../lib/labels';
import {
  serialReportDetailQueryOptions,
  useUpdateSerialReport,
  useUpdateSerialReportUnit,
} from '../queries';
import { ReportAddUnitsDialog } from './report-add-units-dialog';
import { ReportEditDialog } from './report-edit-dialog';
import { ReportNoteDialog } from './report-note-dialog';
import { ReportPhotoGallery } from './report-photo-gallery';
import { type QcBatchAction, ReportQcBatchDialog } from './report-qc-batch-dialog';
import { ReportRemoveUnitsDialog } from './report-remove-units-dialog';
import { ReportServiceBatchDialog } from './report-service-batch-dialog';
import { ReportTimelineList } from './report-timeline-list';
import { SerialStatusBadge } from './serial-status-badge';
import { UnitNoteDialog } from './unit-note-dialog';
import { UnitPhotoDialog } from './unit-photo-dialog';

function isMissing(error: unknown): boolean {
  return error instanceof ApiError && (error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN');
}

export interface CaseDetailPageProps {
  caseId: string;
  highlightSerialId?: string | undefined;
  onRedirectToReport?: (reportId: string, highlightSerialId?: string) => void;
  onBack: () => void;
}

const SERVICE_STATUS_SET = new Set<string>(SERVICE_STATUSES);

function UnitRowLocation({ unit }: { unit: SerialReportUnitDto }) {
  if (unit.custody === 'transit') {
    return (
      <div className="space-y-0.5 text-xs">
        <div className="font-medium text-info-text">{CUSTODY_LABEL.transit}</div>
        {unit.transitToLocationName ? (
          <div className="text-muted-foreground">ke {unit.transitToLocationName}</div>
        ) : null}
      </div>
    );
  }
  return (
    <div className="space-y-0.5 text-xs">
      <div>{unit.locationName || '—'}</div>
      <div className="text-muted-foreground">{CUSTODY_LABEL[unit.custody]}</div>
    </div>
  );
}

/**
 * View Detail Laporan Rusak (`LP/<BU>/YYMM-iiii`): ringkasan status per LP, catatan global dengan tautan klik `@SN`
 * ke baris unit, galeri foto terpadu (global + unit), daftar unit multi-pilih dengan aksi massal QC & Update Servis,
 * serta linimasa terpadu.
 */
export function CaseDetailPage({
  caseId,
  highlightSerialId,
  onRedirectToReport,
  onBack,
}: CaseDetailPageProps) {
  const desktop = useIsDesktop();
  const detail = useQuery(serialReportDetailQueryOptions(caseId));
  const updateReport = useUpdateSerialReport();
  const updateUnit = useUpdateSerialReportUnit();

  const report = detail.data;
  const globalPhotoQueueRef = useRef<Promise<void>>(Promise.resolve());
  const latestReportMetaRef = useRef<{ updatedAt: string; note: string } | null>(null);
  useEffect(() => {
    if (report) {
      latestReportMetaRef.current = { updatedAt: report.updatedAt, note: report.note };
    }
  }, [report]);

  // Pengalihan otomatis bila pengguna membuka ID `serial_cases` lama -> arahkan ke induk LP + sorot serial.
  useEffect(() => {
    if (report?.redirectedFromCaseId && onRedirectToReport) {
      onRedirectToReport(report.id, report.highlightSerialId ?? highlightSerialId);
    }
  }, [
    report?.redirectedFromCaseId,
    report?.id,
    report?.highlightSerialId,
    highlightSerialId,
    onRedirectToReport,
  ]);

  const [highlightedId, setHighlightedId] = useState<string | null>(highlightSerialId ?? null);
  useEffect(() => {
    const next = report?.highlightSerialId ?? highlightSerialId ?? null;
    if (next) setHighlightedId(next);
  }, [report?.highlightSerialId, highlightSerialId]);

  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [editOpen, setEditOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [addUnitsOpen, setAddUnitsOpen] = useState(false);
  const [removeUnitsOpen, setRemoveUnitsOpen] = useState(false);
  const [serviceBatchOpen, setServiceBatchOpen] = useState(false);
  const [qcAction, setQcAction] = useState<QcBatchAction | null>(null);
  const [quickUnits, setQuickUnits] = useState<readonly SerialReportUnitDto[] | null>(null);
  const [noteUnit, setNoteUnit] = useState<SerialReportUnitDto | null>(null);
  const [photoUnit, setPhotoUnit] = useState<SerialReportUnitDto | null>(null);

  // Bersihkan pilihan saat berpindah laporan atau unit selesai/dikeluarkan.
  useEffect(() => {
    if (!report) return;
    const valid = new Set(report.units.filter((u) => u.removedAt === null).map((u) => u.serialId));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [report]);

  const activeUnits = useMemo(
    () => (report?.units ?? []).filter((u) => u.removedAt === null),
    [report?.units],
  );
  const removedUnits = useMemo(
    () => (report?.units ?? []).filter((u) => u.removedAt !== null),
    [report?.units],
  );

  const visibleUnits = useMemo(() => {
    const all = report?.units ?? [];
    if (statusFilter === 'all') return all;
    if (statusFilter === 'removed') return removedUnits;
    return all.filter((u) => u.removedAt === null && u.status === statusFilter);
  }, [report?.units, removedUnits, statusFilter]);

  const activeSerialSet = useMemo(() => {
    const set = new Set<string>();
    for (const u of activeUnits) {
      set.add(normalizeSerial(u.serial));
      if (u.serial2) set.add(normalizeSerial(u.serial2));
    }
    return set;
  }, [activeUnits]);

  const handleMentionClick = useCallback(
    (serial: string) => {
      const targetNorm = normalizeSerial(serial);
      const match = (report?.units ?? []).find(
        (u) =>
          normalizeSerial(u.serial) === targetNorm ||
          (u.serial2 !== undefined && normalizeSerial(u.serial2) === targetNorm),
      );
      if (!match) return;
      setHighlightedId(match.serialId);
      setStatusFilter('all');
      requestAnimationFrame(() => {
        document
          .getElementById(`report-unit-${match.serialId}`)
          ?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      });
    },
    [report?.units],
  );

  const mentionsConfig = useMemo(
    () => ({ serials: activeSerialSet, onMentionClick: handleMentionClick }),
    [activeSerialSet, handleMentionClick],
  );

  const selectableVisible = useMemo(
    () => visibleUnits.filter((u) => u.removedAt === null && report?.isOpen),
    [visibleUnits, report?.isOpen],
  );
  const allVisibleSelected =
    selectableVisible.length > 0 && selectableVisible.every((u) => selectedIds.has(u.serialId));

  function toggleOne(serialId: string, on: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(serialId);
      else next.delete(serialId);
      return next;
    });
  }

  function toggleAllVisible(on: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const u of selectableVisible) {
        if (on) next.add(u.serialId);
        else next.delete(u.serialId);
      }
      return next;
    });
  }

  const selectedUnits = useMemo(
    () => activeUnits.filter((u) => selectedIds.has(u.serialId)),
    [activeUnits, selectedIds],
  );

  const eligibleSend = useMemo(
    () =>
      report?.canQcAct
        ? selectedUnits.filter((u) => u.status === 'reported' && u.custody === 'qc')
        : [],
    [report?.canQcAct, selectedUnits],
  );
  const eligibleReceive = useMemo(
    () =>
      report?.canQcAct
        ? selectedUnits.filter((u) => u.status === 'recheck' && u.custody === 'transit')
        : [],
    [report?.canQcAct, selectedUnits],
  );
  const eligibleRecheck = useMemo(
    () =>
      report?.canQcAct
        ? selectedUnits.filter((u) => u.status === 'recheck' && u.custody === 'qc')
        : [],
    [report?.canQcAct, selectedUnits],
  );
  const eligibleRemove = useMemo(
    () => (report?.canManageUnits ? selectedUnits.filter((u) => u.canRemove) : []),
    [report?.canManageUnits, selectedUnits],
  );
  const eligibleService = useMemo(
    () =>
      report?.canServiceAct ? selectedUnits.filter((u) => SERVICE_STATUS_SET.has(u.status)) : [],
    [report?.canServiceAct, selectedUnits],
  );

  if (detail.isPending) {
    return (
      <PageContent>
        <p className="text-sm text-muted-foreground">Memuat…</p>
      </PageContent>
    );
  }
  if (detail.isError || !report) {
    const missing = isMissing(detail.error);
    return (
      <PageContent className="space-y-4">
        <h1 className="text-2xl font-semibold">
          {missing ? 'Laporan tidak ditemukan' : 'Laporan tidak dapat dimuat'}
        </h1>
        {missing ? null : (
          <p role="alert" className="text-sm text-destructive-text">
            {describeError(detail.error)}
          </p>
        )}
        <Button variant="outline" color="primary" onClick={onBack}>
          Kembali ke daftar Laporan
        </Button>
      </PageContent>
    );
  }

  const filterOptions = [
    { value: 'all', label: `Semua (${report.units.length})` },
    ...SERIAL_STATUSES.filter((s) => activeUnits.some((u) => u.status === s)).map((s) => ({
      value: s,
      label: `${STATUS_LABEL[s]} (${activeUnits.filter((u) => u.status === s).length})`,
    })),
    ...(removedUnits.length > 0
      ? [{ value: 'removed', label: `Dikeluarkan (${removedUnits.length})` }]
      : []),
  ];

  const actionItems = [
    ...(report.isOpen && report.canEditReport
      ? [
          {
            id: 'edit-report',
            action: 'edit' as const,
            label: 'Ubah laporan',
            primary: true,
            onSelect: () => setEditOpen(true),
          },
          {
            id: 'add-note',
            action: 'edit' as const,
            label: 'Tambah catatan',
            onSelect: () => setNoteOpen(true),
          },
        ]
      : []),
    ...(report.isOpen && report.canManageUnits
      ? [
          {
            id: 'add-units',
            action: 'create' as const,
            label: 'Tambah unit',
            primary: true,
            onSelect: () => setAddUnitsOpen(true),
          },
        ]
      : []),
  ];

  function saveGlobalPhotos(nextPhotoIds: string[], current: SerialReportDetailDto) {
    if (!latestReportMetaRef.current) {
      latestReportMetaRef.current = { updatedAt: current.updatedAt, note: current.note };
    }
    globalPhotoQueueRef.current = globalPhotoQueueRef.current.then(async () => {
      const snap = latestReportMetaRef.current ?? {
        updatedAt: current.updatedAt,
        note: current.note,
      };
      try {
        const saved = await updateReport.mutateAsync({
          id: current.id,
          expectedUpdatedAt: snap.updatedAt,
          note: snap.note,
          photoIds: nextPhotoIds,
        });
        latestReportMetaRef.current = { updatedAt: saved.updatedAt, note: saved.note };
        toast.success('Galeri foto laporan diperbarui');
      } catch (caught) {
        toast.error(describeError(caught));
      }
    });
  }

  async function removeUnitPhotoInline(
    unitKey: string,
    photoId: string,
    current: SerialReportDetailDto,
  ) {
    const unit = current.units.find((u) => u.caseId === unitKey);
    if (!unit) return;
    try {
      await updateUnit.mutateAsync({
        id: current.id,
        caseId: unit.caseId,
        expectedUpdatedAt: current.updatedAt,
        unitNote: unit.unitNote,
        unitPhotoIds: unit.unitPhotoIds.filter((x) => x !== photoId),
      });
      toast.success(`Foto unit ${serialLabel(unit)} diperbarui`);
    } catch (caught) {
      toast.error(describeError(caught));
    }
  }

  function renderUnitQuickMenu(unit: SerialReportUnitDto) {
    if (!report?.isOpen || unit.removedAt !== null || unit.closedOn !== null) {
      return null;
    }
    const canSend = report.canQcAct && unit.status === 'reported' && unit.custody === 'qc';
    const canReceive = report.canQcAct && unit.status === 'recheck' && unit.custody === 'transit';
    const canRecheck = report.canQcAct && unit.status === 'recheck' && unit.custody === 'qc';
    const canService = report.canServiceAct && SERVICE_STATUS_SET.has(unit.status);
    const canRemove = report.canManageUnits && unit.canRemove;
    if (!canSend && !canReceive && !canRecheck && !canService && !canRemove) return null;

    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            color="secondary"
            className="size-8"
            aria-label={`Aksi cepat ${serialLabel(unit)}`}
          >
            <MoreHorizontal className="size-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {canSend ? (
            <DropdownMenuItem
              onSelect={() => {
                setQuickUnits([unit]);
                setQcAction('send');
              }}
            >
              Kirim ke servis
            </DropdownMenuItem>
          ) : null}
          {canService ? (
            <DropdownMenuItem
              onSelect={() => {
                setQuickUnits([unit]);
                setServiceBatchOpen(true);
              }}
            >
              Update Servis
            </DropdownMenuItem>
          ) : null}
          {canReceive ? (
            <DropdownMenuItem
              onSelect={() => {
                setQuickUnits([unit]);
                setQcAction('receive');
              }}
            >
              Terima di QC
            </DropdownMenuItem>
          ) : null}
          {canRecheck ? (
            <>
              <DropdownMenuItem
                onSelect={() => {
                  setQuickUnits([unit]);
                  setQcAction('recheck_pass');
                }}
              >
                Cek ulang lolos
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  setQuickUnits([unit]);
                  setQcAction('recheck_fail');
                }}
              >
                Cek ulang gagal
              </DropdownMenuItem>
            </>
          ) : null}
          {canRemove ? (
            <DropdownMenuItem
              className="text-destructive-text"
              onSelect={() => {
                setQuickUnits([unit]);
                setRemoveUnitsOpen(true);
              }}
            >
              Keluarkan dari laporan
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  const hasBulkActions =
    eligibleSend.length > 0 ||
    eligibleReceive.length > 0 ||
    eligibleRecheck.length > 0 ||
    eligibleService.length > 0 ||
    eligibleRemove.length > 0;
  const nonRemovedCount = Math.max(0, report.totalUnitCount - report.removedUnitCount);

  return (
    <div className={cn(selectedUnits.length > 0 && report.isOpen && 'pb-24')}>
      <ViewPage
        title={<span className="font-mono">{report.number}</span>}
        badge={
          report.isOpen ? (
            <Badge variant="soft" color="warning">
              Laporan aktif ·{' '}
              {report.activeUnitCount === nonRemovedCount
                ? `${nonRemovedCount} unit`
                : `${report.activeUnitCount}/${nonRemovedCount} unit aktif`}
            </Badge>
          ) : (
            <Badge
              variant="soft"
              color={
                report.outcomeCounts.broken > 0 && report.outcomeCounts.good === 0
                  ? 'destructive'
                  : 'success'
              }
            >
              Selesai · {report.outcomeCounts.good} Lolos / {report.outcomeCounts.broken} Rusak
            </Badge>
          )
        }
        actionsTour="serial-actions"
        actionItems={actionItems}
        aside={<ViewMeta createdBy={report.reporter} />}
      >
        <ViewSection title="Ringkasan">
          <div className="space-y-4">
            <DetailList
              items={[
                {
                  label: 'Nomor laporan',
                  value: <span className="font-mono">{report.number}</span>,
                },
                {
                  label: 'Business Unit',
                  value: (
                    <Badge variant="outline" color="primary">
                      {formatBuLabel({ code: report.buCode, name: report.buName })}
                    </Badge>
                  ),
                },
                { label: 'Pelapor', value: report.reporterName || report.reporter },
                { label: 'Dibuka', value: formatDay(report.openedOn) },
                {
                  label: 'Ditutup',
                  value: report.closedOn ? formatDay(report.closedOn) : 'Masih terbuka',
                },
                {
                  label: 'Durasi',
                  value: `${daysSpan(report.durationDays)}${report.isOpen ? ' (berjalan)' : ''}`,
                },
              ]}
            />
            <section className="flex flex-wrap gap-1.5" aria-label="Ringkasan status unit">
              {Object.entries(report.statusCounts).map(([st, count]) =>
                count && count > 0 ? (
                  <Badge
                    key={st}
                    variant="outline"
                    color="secondary"
                    className="text-xs tabular-nums"
                  >
                    {STATUS_LABEL[st as SerialStatus] ?? st}: {count}
                  </Badge>
                ) : null,
              )}
              {report.removedUnitCount > 0 ? (
                <Badge variant="outline" color="secondary" className="text-xs tabular-nums">
                  Dikeluarkan: {report.removedUnitCount}
                </Badge>
              ) : null}
            </section>
          </div>
        </ViewSection>

        <ViewSection title="Catatan laporan">
          <div className="space-y-2 rounded-lg border bg-card p-4">
            <MarkdownView source={report.note} className="text-sm" mentions={mentionsConfig} />
            {report.isOpen && report.canEditReport ? (
              <div className="flex flex-wrap gap-2 pt-2">
                <Button
                  type="button"
                  size="sm"
                  color="secondary"
                  variant="outline"
                  onClick={() => setEditOpen(true)}
                >
                  <Pencil className="mr-1.5 size-3.5" aria-hidden="true" />
                  Ubah catatan & foto global
                </Button>
                <Button
                  type="button"
                  size="sm"
                  color="secondary"
                  variant="outline"
                  onClick={() => setNoteOpen(true)}
                >
                  <StickyNote className="mr-1.5 size-3.5" aria-hidden="true" />
                  Tambah catatan
                </Button>
              </div>
            ) : null}
          </div>
        </ViewSection>

        <ViewSection title="Galeri foto">
          <ReportPhotoGallery
            reportPhotoIds={report.photoIds}
            unitPhotos={activeUnits.map((u) => ({
              key: u.caseId,
              serial: serialLabel(u),
              itemLabel: u.itemLabel,
              photoIds: u.unitPhotoIds,
              editable: report.isOpen && report.canEditReport,
            }))}
            canEditGlobal={report.isOpen && report.canEditReport}
            onReportPhotoIdsChange={(next) => void saveGlobalPhotos(next, report)}
            onRemoveUnitPhoto={(unitKey, pid) => void removeUnitPhotoInline(unitKey, pid, report)}
          />
        </ViewSection>

        <ViewSection
          title={`Daftar unit (${nonRemovedCount} unit${
            report.removedUnitCount > 0 ? `, ${report.removedUnitCount} dikeluarkan` : ''
          })`}
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="w-56">
                <Select
                  id="report-unit-status-filter"
                  label="Filter status unit"
                  hideLabel
                  value={statusFilter}
                  options={filterOptions}
                  onValueChange={setStatusFilter}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {report.isOpen && report.canManageUnits ? (
                  <Button
                    type="button"
                    size="sm"
                    color="secondary"
                    variant="outline"
                    onClick={() => setAddUnitsOpen(true)}
                  >
                    <Plus className="mr-1.5 size-3.5" aria-hidden="true" />
                    Tambah unit
                  </Button>
                ) : null}
              </div>
            </div>

            {desktop ? (
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {report.isOpen ? (
                        <TableHead className="w-10">
                          <Checkbox
                            aria-label="Pilih semua unit yang tampil"
                            checked={allVisibleSelected}
                            disabled={selectableVisible.length === 0}
                            onCheckedChange={(on) => toggleAllVisible(on === true)}
                          />
                        </TableHead>
                      ) : null}
                      <TableHead>Unit</TableHead>
                      <TableHead>Item</TableHead>
                      <TableHead>Lokasi & Posisi</TableHead>
                      <TableHead>Status & Servis</TableHead>
                      <TableHead className="text-right">Catatan & Foto</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleUnits.map((u) => {
                      const removed = u.removedAt !== null;
                      const isHighlighted = highlightedId === u.serialId;
                      return (
                        <TableRow
                          key={u.caseId}
                          id={`report-unit-${u.serialId}`}
                          className={cn(
                            removed && 'opacity-55',
                            isHighlighted && 'bg-primary/5 ring-2 ring-inset ring-primary',
                          )}
                        >
                          {report.isOpen ? (
                            <TableCell className="align-top">
                              {!removed ? (
                                <Checkbox
                                  aria-label={`Pilih ${serialLabel(u)}`}
                                  checked={selectedIds.has(u.serialId)}
                                  onCheckedChange={(on) => toggleOne(u.serialId, on === true)}
                                />
                              ) : null}
                            </TableCell>
                          ) : null}
                          <TableCell className="align-top">
                            <div className="space-y-0.5">
                              <Link
                                to="/serial/$serialId"
                                params={{ serialId: u.serialId }}
                                className={cn(
                                  'font-mono text-sm font-medium text-info-text underline-offset-4 hover:underline',
                                  removed && 'line-through',
                                )}
                              >
                                {serialLabel(u)}
                              </Link>
                              <div className="font-mono text-xs text-muted-foreground">
                                {u.caseNumber}
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="align-top text-sm">{u.itemLabel}</TableCell>
                          <TableCell className="align-top">
                            <UnitRowLocation unit={u} />
                          </TableCell>
                          <TableCell className="align-top">
                            {removed ? (
                              <div className="space-y-1">
                                <Badge variant="soft" color="secondary">
                                  Dikeluarkan
                                </Badge>
                                {u.removedReason ? (
                                  <p className="text-xs text-muted-foreground">{u.removedReason}</p>
                                ) : null}
                              </div>
                            ) : (
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <SerialStatusBadge status={u.status} />
                                  <span className="text-xs text-muted-foreground">
                                    {daysSpan(u.daysInStatus)}
                                  </span>
                                </div>
                                {u.lastServiceSummary ? (
                                  <p className="text-xs text-muted-foreground">
                                    Servis ({formatDay(u.lastServiceSummary.occurredOn)}):{' '}
                                    {SERVICE_STAGE_LABEL[
                                      u.lastServiceSummary.stage as keyof typeof SERVICE_STAGE_LABEL
                                    ] ?? u.lastServiceSummary.stage}
                                    {u.lastServiceSummary.messageSummary
                                      ? ` — ${u.lastServiceSummary.messageSummary}`
                                      : ''}
                                    {u.lastServiceSummary.photoCount > 0
                                      ? ` · ${u.lastServiceSummary.photoCount} foto`
                                      : ''}
                                  </p>
                                ) : null}
                                {u.unitNote.trim() !== '' ? (
                                  <div className="rounded border bg-muted/30 p-2 text-xs">
                                    <MarkdownView source={u.unitNote} className="text-xs" />
                                  </div>
                                ) : null}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="align-top text-right">
                            {!removed && report.isOpen && report.canEditReport ? (
                              <div className="flex flex-wrap justify-end gap-1">
                                <Button
                                  type="button"
                                  size="sm"
                                  color={u.unitNote.trim() !== '' ? 'primary' : 'secondary'}
                                  variant={u.unitNote.trim() !== '' ? 'soft' : 'outline'}
                                  onClick={() => setNoteUnit(u)}
                                  aria-label={`Catatan ${serialLabel(u)}`}
                                >
                                  <FileText className="mr-1 size-3.5" aria-hidden="true" />
                                  {u.unitNote.trim() !== '' ? 'Catatan ✓' : 'Catatan'}
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  color={u.unitPhotoIds.length > 0 ? 'primary' : 'secondary'}
                                  variant={u.unitPhotoIds.length > 0 ? 'soft' : 'outline'}
                                  onClick={() => setPhotoUnit(u)}
                                  aria-label={`Foto ${serialLabel(u)}`}
                                >
                                  <Camera className="mr-1 size-3.5" aria-hidden="true" />
                                  {u.unitPhotoIds.length > 0
                                    ? `Foto (${u.unitPhotoIds.length})`
                                    : 'Foto'}
                                </Button>
                                {renderUnitQuickMenu(u)}
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                {u.unitPhotoIds.length > 0 ? `${u.unitPhotoIds.length} foto` : '—'}
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <div className="space-y-2.5">
                {report.isOpen && selectableVisible.length > 0 ? (
                  <div className="flex items-center gap-2 rounded-md border bg-muted/20 px-3 py-2">
                    <Checkbox
                      id="m-select-all-units"
                      checked={allVisibleSelected}
                      onCheckedChange={(on) => toggleAllVisible(on === true)}
                    />
                    <label htmlFor="m-select-all-units" className="text-xs font-medium">
                      Pilih semua unit yang tampil ({selectableVisible.length})
                    </label>
                  </div>
                ) : null}
                <ul className="space-y-2.5" aria-label="Daftar unit laporan">
                  {visibleUnits.map((u) => {
                    const removed = u.removedAt !== null;
                    const isHighlighted = highlightedId === u.serialId;
                    return (
                      <li
                        key={u.caseId}
                        id={`report-unit-${u.serialId}`}
                        className={cn(
                          'space-y-2 rounded-lg border bg-card p-3',
                          removed && 'opacity-55',
                          isHighlighted && 'ring-2 ring-primary bg-primary/5',
                        )}
                      >
                        <div className="flex items-start gap-2.5">
                          {report.isOpen && !removed ? (
                            <Checkbox
                              aria-label={`Pilih ${serialLabel(u)}`}
                              checked={selectedIds.has(u.serialId)}
                              onCheckedChange={(on) => toggleOne(u.serialId, on === true)}
                              className="mt-0.5"
                            />
                          ) : null}
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <Link
                                to="/serial/$serialId"
                                params={{ serialId: u.serialId }}
                                className={cn(
                                  'font-mono text-sm font-semibold text-info-text underline-offset-4 hover:underline',
                                  removed && 'line-through',
                                )}
                              >
                                {serialLabel(u)}
                              </Link>
                              {removed ? (
                                <Badge variant="soft" color="secondary">
                                  Dikeluarkan
                                </Badge>
                              ) : (
                                <SerialStatusBadge status={u.status} />
                              )}
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {u.itemLabel} · {u.caseNumber}
                            </p>
                            <UnitRowLocation unit={u} />
                            {u.lastServiceSummary ? (
                              <p className="text-xs text-muted-foreground">
                                Servis ({formatDay(u.lastServiceSummary.occurredOn)}):{' '}
                                {SERVICE_STAGE_LABEL[
                                  u.lastServiceSummary.stage as keyof typeof SERVICE_STAGE_LABEL
                                ] ?? u.lastServiceSummary.stage}
                                {u.lastServiceSummary.messageSummary
                                  ? ` — ${u.lastServiceSummary.messageSummary}`
                                  : ''}
                                {u.lastServiceSummary.photoCount > 0
                                  ? ` · ${u.lastServiceSummary.photoCount} foto`
                                  : ''}
                              </p>
                            ) : null}
                            {removed && u.removedReason ? (
                              <p className="text-xs text-muted-foreground">
                                Alasan keluar: {u.removedReason}
                              </p>
                            ) : null}
                            {u.unitNote.trim() !== '' ? (
                              <div className="rounded border bg-muted/30 p-2 text-xs">
                                <MarkdownView source={u.unitNote} className="text-xs" />
                              </div>
                            ) : null}
                          </div>
                        </div>
                        {!removed && report.isOpen && report.canEditReport ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              color={u.unitNote.trim() !== '' ? 'primary' : 'secondary'}
                              variant={u.unitNote.trim() !== '' ? 'soft' : 'outline'}
                              onClick={() => setNoteUnit(u)}
                            >
                              <FileText className="mr-1.5 size-3.5" aria-hidden="true" />
                              {u.unitNote.trim() !== '' ? 'Ubah catatan' : 'Catatan unit'}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              color={u.unitPhotoIds.length > 0 ? 'primary' : 'secondary'}
                              variant={u.unitPhotoIds.length > 0 ? 'soft' : 'outline'}
                              onClick={() => setPhotoUnit(u)}
                            >
                              <Camera className="mr-1.5 size-3.5" aria-hidden="true" />
                              {u.unitPhotoIds.length > 0
                                ? `Foto (${u.unitPhotoIds.length})`
                                : 'Foto unit'}
                            </Button>
                            {renderUnitQuickMenu(u)}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        </ViewSection>

        <ViewSection title="Linimasa laporan">
          <ReportTimelineList items={report.timeline} mentions={mentionsConfig} />
        </ViewSection>
      </ViewPage>

      {/* Sticky Bottom Bulk Action Bar */}
      {selectedUnits.length > 0 && report.isOpen ? (
        <section
          aria-label="Aksi unit terpilih"
          className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(0,0,0,0.08)] backdrop-blur-sm"
        >
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2">
            <span className="text-sm font-medium">{selectedUnits.length} unit dipilih</span>
            <Button
              type="button"
              size="sm"
              color="secondary"
              variant="ghost"
              onClick={() => setSelectedIds(new Set())}
            >
              <X className="mr-1 size-3.5" aria-hidden="true" />
              Batal pilih
            </Button>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {eligibleSend.length > 0 ? (
                <Button type="button" size="sm" onClick={() => setQcAction('send')}>
                  Kirim ke servis ({eligibleSend.length})
                </Button>
              ) : null}
              {eligibleService.length > 0 ? (
                <Button type="button" size="sm" onClick={() => setServiceBatchOpen(true)}>
                  <Wrench className="mr-1.5 size-3.5" aria-hidden="true" />
                  Update Servis ({eligibleService.length})
                </Button>
              ) : null}
              {eligibleReceive.length > 0 ? (
                <Button type="button" size="sm" onClick={() => setQcAction('receive')}>
                  Terima ({eligibleReceive.length})
                </Button>
              ) : null}
              {eligibleRecheck.length > 0 ? (
                <>
                  <Button type="button" size="sm" onClick={() => setQcAction('recheck_pass')}>
                    Cek ulang lolos ({eligibleRecheck.length})
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    color="destructive"
                    variant="outline"
                    onClick={() => setQcAction('recheck_fail')}
                  >
                    Cek ulang gagal ({eligibleRecheck.length})
                  </Button>
                </>
              ) : null}
              {eligibleRemove.length > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="soft"
                  color="destructive"
                  onClick={() => setRemoveUnitsOpen(true)}
                >
                  Keluarkan ({eligibleRemove.length})
                </Button>
              ) : null}
              {!hasBulkActions ? (
                <span className="text-xs text-muted-foreground">
                  Tidak ada aksi massal yang cocok dengan status unit terpilih.
                </span>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      <ReportEditDialog open={editOpen} onOpenChange={setEditOpen} report={report} />

      <ReportNoteDialog
        open={noteOpen}
        onOpenChange={setNoteOpen}
        reportId={report.id}
        candidates={activeUnits.map((u) => ({
          serial: u.serial,
          ...(u.serial2 ? { serial2: u.serial2 } : {}),
          itemLabel: u.itemLabel,
        }))}
      />

      <ReportAddUnitsDialog
        open={addUnitsOpen}
        onOpenChange={setAddUnitsOpen}
        reportId={report.id}
        buId={report.buId}
        buCode={report.buCode}
        buName={report.buName}
        existingSerials={activeSerialSet}
        totalUnitCount={report.totalUnitCount}
        removedUnitCount={report.removedUnitCount}
        mentionCandidates={activeUnits.map((u) => ({
          serial: u.serial,
          ...(u.serial2 ? { serial2: u.serial2 } : {}),
          itemLabel: u.itemLabel,
        }))}
      />

      <ReportRemoveUnitsDialog
        open={removeUnitsOpen}
        onOpenChange={(next) => {
          setRemoveUnitsOpen(next);
          if (!next) setQuickUnits(null);
        }}
        reportId={report.id}
        units={quickUnits ?? eligibleRemove}
        activeUnitCount={report.activeUnitCount}
        onDone={() => {
          setSelectedIds(new Set());
          setQuickUnits(null);
        }}
      />

      <ReportServiceBatchDialog
        open={serviceBatchOpen}
        onOpenChange={(next) => {
          setServiceBatchOpen(next);
          if (!next) setQuickUnits(null);
        }}
        reportId={report.id}
        units={quickUnits ?? eligibleService}
        onDone={() => {
          setSelectedIds(new Set());
          setQuickUnits(null);
        }}
      />

      {qcAction ? (
        <ReportQcBatchDialog
          open
          onOpenChange={(next) => {
            if (!next) {
              setQcAction(null);
              setQuickUnits(null);
            }
          }}
          reportId={report.id}
          buId={report.buId}
          buCode={report.buCode}
          buName={report.buName}
          action={qcAction}
          units={
            quickUnits ??
            (qcAction === 'send'
              ? eligibleSend
              : qcAction === 'receive'
                ? eligibleReceive
                : eligibleRecheck)
          }
          onDone={() => {
            setSelectedIds(new Set());
            setQuickUnits(null);
          }}
        />
      ) : null}

      {noteUnit ? (
        <UnitNoteDialog
          open
          onOpenChange={(next) => {
            if (!next) setNoteUnit(null);
          }}
          serial={noteUnit.serial}
          serial2={noteUnit.serial2 ?? null}
          itemLabel={noteUnit.itemLabel}
          initialNote={noteUnit.unitNote}
          busy={updateUnit.isPending}
          onSave={async (unitNote) => {
            try {
              await updateUnit.mutateAsync({
                id: report.id,
                caseId: noteUnit.caseId,
                expectedUpdatedAt: report.updatedAt,
                unitNote,
                unitPhotoIds: noteUnit.unitPhotoIds,
              });
              toast.success(`Catatan unit ${serialLabel(noteUnit)} disimpan`);
            } catch (caught) {
              toast.error(describeError(caught));
              throw caught;
            }
          }}
        />
      ) : null}

      {photoUnit ? (
        <UnitPhotoDialog
          open
          onOpenChange={(next) => {
            if (!next) setPhotoUnit(null);
          }}
          serial={photoUnit.serial}
          serial2={photoUnit.serial2 ?? null}
          itemLabel={photoUnit.itemLabel}
          initialPhotoIds={photoUnit.unitPhotoIds}
          busy={updateUnit.isPending}
          onSave={async (unitPhotoIds) => {
            try {
              await updateUnit.mutateAsync({
                id: report.id,
                caseId: photoUnit.caseId,
                expectedUpdatedAt: report.updatedAt,
                unitNote: photoUnit.unitNote,
                unitPhotoIds,
              });
              toast.success(`Foto unit ${serialLabel(photoUnit)} disimpan`);
            } catch (caught) {
              toast.error(describeError(caught));
              throw caught;
            }
          }}
        />
      ) : null}
    </div>
  );
}
