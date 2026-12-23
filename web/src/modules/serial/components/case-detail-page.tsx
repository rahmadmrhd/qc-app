import { formatBuLabel } from '@shared/business-units';
import type { SerialReportDetailDto, SerialReportUnitDto } from '@shared/contract';
import { MAX_IMAGE_BYTES } from '@shared/files';
import { SERVICE_STATUSES } from '@shared/serial-flow';
import {
  normalizeSerial,
  SERIAL_REPORT_LIMITS,
  SERIAL_STATUSES,
  type SerialStatus,
} from '@shared/serials';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Clock, MoreHorizontal, Pencil, Plus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { BulkBar } from '@/components/data-table';
import { FileDropZone } from '@/components/file-dialog';
import { intakeFiles } from '@/components/file-dialog/intake';
import { useBackgroundUploads } from '@/components/file-dialog/use-background-uploads';
import { PageContent } from '@/components/page/page-container';
import {
  DetailList,
  type ViewAction,
  ViewMeta,
  ViewPage,
  ViewSection,
} from '@/components/page/view-page';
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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { useIsMobile } from '@/hooks/use-mobile';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { cn } from '@/lib/utils';
import { createImageFileSource } from '@/modules/files/file-source';
import { MarkdownView } from '@/modules/markdown/markdown-view';
import {
  CUSTODY_LABEL,
  daysSpan,
  formatDay,
  SERVICE_STAGE_LABEL,
  STATUS_LABEL,
  serialLabel,
} from '../lib/labels';
import { unitServiceNotes } from '../lib/service-notes';
import {
  serialReportDetailQueryOptions,
  useUpdateSerialReport,
  useUpdateSerialReportUnit,
} from '../queries';
import { ReportAddUnitsDialog } from './report-add-units-dialog';
import { ReportEditDialog } from './report-edit-dialog';
import { ReportPhotoGallery } from './report-photo-gallery';
import { type QcBatchAction, ReportQcBatchDialog } from './report-qc-batch-dialog';
import { ReportRemoveUnitsDialog } from './report-remove-units-dialog';
import { ReportServiceBatchDialog } from './report-service-batch-dialog';
import { ReportServiceNotes, UnitServiceNotes } from './report-service-notes';
import { ReportTimelineAside } from './report-timeline-aside';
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
const unitPhotoDropSource = createImageFileSource({ key: 'serial-unit-photos' });

type FlowKind = 'service' | 'send' | 'receive' | 'recheck_pass' | 'recheck_fail';

interface FlowEligible {
  send: SerialReportUnitDto[];
  receive: SerialReportUnitDto[];
  recheck: SerialReportUnitDto[];
  remove: SerialReportUnitDto[];
  service: SerialReportUnitDto[];
}

/** Unit yang memenuhi syarat tiap aksi alur/keluarkan, dari himpunan `units` menurut hak pengguna di laporan. */
function flowEligible(
  report: SerialReportDetailDto | undefined,
  units: readonly SerialReportUnitDto[],
): FlowEligible {
  const qc = report?.canQcAct === true;
  return {
    send: qc ? units.filter((u) => u.status === 'reported' && u.custody === 'qc') : [],
    receive: qc ? units.filter((u) => u.status === 'recheck' && u.custody === 'transit') : [],
    recheck: qc ? units.filter((u) => u.status === 'recheck' && u.custody === 'qc') : [],
    remove: report?.canManageUnits ? units.filter((u) => u.canRemove) : [],
    service: report?.canServiceAct ? units.filter((u) => SERVICE_STATUS_SET.has(u.status)) : [],
  };
}

const FLOW_LABEL: Record<FlowKind, string> = {
  service: 'Update Servis',
  send: 'Kirim ke servis',
  receive: 'Terima di QC',
  recheck_pass: 'Cek ulang lolos',
  recheck_fail: 'Cek ulang gagal',
};
const FLOW_ORDER: readonly FlowKind[] = [
  'service',
  'send',
  'receive',
  'recheck_pass',
  'recheck_fail',
];

function flowUnits(eligible: FlowEligible, kind: FlowKind): SerialReportUnitDto[] {
  if (kind === 'service') return eligible.service;
  if (kind === 'send') return eligible.send;
  if (kind === 'receive') return eligible.receive;
  return eligible.recheck;
}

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

function UnitServiceSummary({ unit }: { unit: SerialReportUnitDto }) {
  const last = unit.lastServiceSummary;
  if (!last || unit.removedAt !== null) return null;
  return (
    <p className="text-xs text-muted-foreground">
      Servis ({formatDay(last.occurredOn)}):{' '}
      {SERVICE_STAGE_LABEL[last.stage as keyof typeof SERVICE_STAGE_LABEL] ?? last.stage}
      {last.photoCount > 0 ? ` · ${last.photoCount} foto` : ''}
    </p>
  );
}

/** Catatan Serial Number (Markdown), catatan servisnya (hanya baca), dan jumlah foto; foto dapat dijatuhkan ke baris ini. */
function UnitNoteCell({
  unit,
  timeline,
}: {
  unit: SerialReportUnitDto;
  timeline: SerialReportDetailDto['timeline'];
}) {
  const services = unitServiceNotes(timeline, unit.caseId);
  const hasNote = unit.unitNote.trim() !== '';
  const photos = unit.unitPhotoIds.length;
  if (!hasNote && photos === 0 && services.length === 0) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  return (
    <div className="space-y-1">
      {hasNote ? <MarkdownView source={unit.unitNote} className="text-xs" /> : null}
      <UnitServiceNotes notes={services} divided={hasNote} />
      {photos > 0 ? <p className="text-xs text-muted-foreground">{photos} foto</p> : null}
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
  const phone = useIsMobile();
  const [timelineOpen, setTimelineOpen] = useState(false);
  const detail = useQuery(serialReportDetailQueryOptions(caseId));
  const updateReport = useUpdateSerialReport();
  const updateUnit = useUpdateSerialReportUnit();
  const queryClient = useQueryClient();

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

  const bulkEligible = useMemo(() => flowEligible(report, selectedUnits), [report, selectedUnits]);
  const eligibleSend = bulkEligible.send;
  const eligibleReceive = bulkEligible.receive;
  const eligibleRecheck = bulkEligible.recheck;
  const eligibleRemove = bulkEligible.remove;
  const eligibleService = bulkEligible.service;

  // Aksi alur di header: berlaku pada unit terpilih bila ada pilihan, kalau tidak pada semua Serial Number terbuka.
  const openUnits = useMemo(() => activeUnits.filter((u) => u.closedOn === null), [activeUnits]);
  const scopeEligible = useMemo(
    () => flowEligible(report, selectedUnits.length > 0 ? selectedUnits : openUnits),
    [report, selectedUnits, openUnits],
  );

  // Seret-lepas foto ke baris Serial Number: unggah di latar lalu lampirkan ke baris itu (berurutan, CAS per langkah).
  const latestReportRef = useRef<SerialReportDetailDto | undefined>(undefined);
  latestReportRef.current = report;
  const dropQueueRef = useRef<Promise<void>>(Promise.resolve());
  const dropUploads = useBackgroundUploads({
    source: unitPhotoDropSource,
    concurrency: 2,
    onUploaded: (owner, item) => {
      dropQueueRef.current = dropQueueRef.current.then(async () => {
        // Satu percobaan ulang dengan data segar bila versi laporan basi (CAS), agar foto tak yatim di Drive.
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const current = latestReportRef.current;
          const unit = current?.units.find((u) => u.caseId === owner);
          if (!current || !unit) return;
          if (
            unit.unitPhotoIds.includes(item.id) ||
            unit.unitPhotoIds.length >= SERIAL_REPORT_LIMITS.unitPhotosMax
          ) {
            return;
          }
          try {
            const saved = await updateUnit.mutateAsync({
              id: current.id,
              caseId: unit.caseId,
              expectedUpdatedAt: current.updatedAt,
              unitNote: unit.unitNote,
              unitPhotoIds: [...unit.unitPhotoIds, item.id],
            });
            latestReportRef.current = saved;
            toast.success(`Foto ${serialLabel(unit)} ditambahkan`);
            return;
          } catch (caught) {
            if (attempt === 0 && caught instanceof ApiError && caught.code === 'CONFLICT') {
              try {
                latestReportRef.current = await queryClient.fetchQuery({
                  ...serialReportDetailQueryOptions(current.id),
                  staleTime: 0,
                });
                continue;
              } catch {
                // jatuh ke toast galat di bawah
              }
            }
            toast.error(describeError(caught));
            return;
          }
        }
      });
      return true;
    },
  });

  function dropTargetUnit(target: Element): SerialReportUnitDto | null {
    const id = target.closest('[data-unit-case]')?.getAttribute('data-unit-case');
    const unit = id ? report?.units.find((u) => u.caseId === id) : undefined;
    if (!unit || unit.removedAt !== null || !report?.isOpen || !report.canEditReport) return null;
    return unit;
  }

  function handleUnitDrop(files: readonly File[], target: Element) {
    const unit = dropTargetUnit(target);
    if (!unit) {
      toast.error('Jatuhkan foto tepat di baris Serial Number yang masih aktif.');
      return;
    }
    const pending = dropUploads
      .forOwner(unit.caseId)
      .entries.filter((e) => e.phase !== 'failed').length;
    const room = SERIAL_REPORT_LIMITS.unitPhotosMax - unit.unitPhotoIds.length - pending;
    const { queued, rejected } = intakeFiles(files, {
      accept: ['image'],
      maxBytes: MAX_IMAGE_BYTES,
      room,
      max: SERIAL_REPORT_LIMITS.unitPhotosMax,
    });
    if (rejected.length > 0) {
      toast.error(rejected.map((r) => `${r.name}: ${r.reason}`).join('\n'));
    }
    dropUploads.forOwner(unit.caseId).add(queued);
  }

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

  function runFlow(kind: FlowKind, units: SerialReportUnitDto[]) {
    setQuickUnits(units);
    if (kind === 'service') setServiceBatchOpen(true);
    else setQcAction(kind);
  }

  const flowKinds = FLOW_ORDER.filter((kind) => flowUnits(scopeEligible, kind).length > 0);
  const actionItems: ViewAction[] = [
    ...(report.isOpen && report.canEditReport
      ? [
          {
            id: 'edit-report',
            action: 'edit' as const,
            label: 'Ubah laporan',
            primary: true,
            onSelect: () => setEditOpen(true),
          },
        ]
      : []),
    ...flowKinds.map((kind, index): ViewAction => {
      const units = flowUnits(scopeEligible, kind);
      return {
        id: `flow-${kind}`,
        action: 'edit',
        label: `${FLOW_LABEL[kind]} (${units.length})`,
        shortLabel: FLOW_LABEL[kind],
        // Aksi alur pertama jadi tombol utama (solid primary); sisanya di menu "Aksi lainnya".
        ...(index === 0
          ? { primary: true, color: 'primary' as const, variant: 'solid' as const }
          : {}),
        onSelect: () => runFlow(kind, units),
      };
    }),
    ...(report.isOpen && report.canManageUnits
      ? [
          {
            id: 'add-units',
            action: 'create' as const,
            label: 'Tambah Serial Number',
            primary: true,
            color: 'primary' as const,
            variant: 'outline' as const,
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

  /** Aksi per baris: aksi alur pertama jadi tombol utama, sisanya (alur lain, catatan, foto, keluarkan) di menu ⋯. */
  function renderUnitActions(unit: SerialReportUnitDto) {
    if (!report?.isOpen || unit.removedAt !== null) return null;
    interface UnitAction {
      id: string;
      label: string;
      destructive?: boolean;
      run: () => void;
    }
    const flow: UnitAction[] = [];
    if (unit.closedOn === null) {
      const eligible = flowEligible(report, [unit]);
      for (const kind of FLOW_ORDER) {
        if (flowUnits(eligible, kind).length > 0) {
          flow.push({ id: kind, label: FLOW_LABEL[kind], run: () => runFlow(kind, [unit]) });
        }
      }
    }
    const rest: UnitAction[] = [];
    if (report.canEditReport) {
      rest.push(
        {
          id: 'note',
          label: unit.unitNote.trim() !== '' ? 'Ubah catatan' : 'Catatan',
          run: () => setNoteUnit(unit),
        },
        {
          id: 'photo',
          label: unit.unitPhotoIds.length > 0 ? `Foto (${unit.unitPhotoIds.length})` : 'Foto',
          run: () => setPhotoUnit(unit),
        },
      );
    }
    if (unit.closedOn === null && report.canManageUnits && unit.canRemove) {
      rest.push({
        id: 'remove',
        label: 'Keluarkan dari laporan',
        destructive: true,
        run: () => {
          setQuickUnits([unit]);
          setRemoveUnitsOpen(true);
        },
      });
    }
    const main = flow[0];
    const menu = [...flow.slice(1), ...rest];
    if (!main && menu.length === 0) return null;
    return (
      <div className="flex items-center justify-end gap-1.5">
        {main ? (
          <Button
            type="button"
            size="sm"
            color="primary"
            aria-label={`${main.label} ${serialLabel(unit)}`}
            onClick={main.run}
          >
            {main.label}
          </Button>
        ) : null}
        {menu.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="icon"
                variant="outline"
                color="secondary"
                className="size-8"
                aria-label={`Aksi lainnya ${serialLabel(unit)}`}
              >
                <MoreHorizontal className="size-4" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {menu.map((entry) => (
                <DropdownMenuItem
                  key={entry.id}
                  variant={entry.destructive ? 'destructive' : 'default'}
                  onSelect={entry.run}
                >
                  {entry.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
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
    <>
      <ViewPage
        title={<span className="font-mono">{report.number}</span>}
        badge={
          report.isOpen ? (
            <Badge variant="soft" color="warning">
              Laporan aktif ·{' '}
              {report.activeUnitCount === nonRemovedCount
                ? `${nonRemovedCount} Serial Number`
                : `${report.activeUnitCount}/${nonRemovedCount} Serial Number aktif`}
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
        hideMobileBar={selectedUnits.length > 0 && report.isOpen}
        aside={
          <>
            <ViewMeta createdBy={report.reporter} />
            {phone ? null : (
              <section className="space-y-2" aria-labelledby="report-timeline-title">
                <h2 id="report-timeline-title" className="text-sm font-semibold">
                  Linimasa
                </h2>
                <ReportTimelineAside items={report.timeline} mentions={mentionsConfig} />
              </section>
            )}
          </>
        }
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
            <section className="flex flex-wrap gap-1.5" aria-label="Ringkasan status Serial Number">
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

        <ViewSection
          title="Catatan laporan"
          actions={
            report.isOpen && report.canEditReport ? (
              <Button
                type="button"
                size="sm"
                color="primary"
                variant="outline"
                onClick={() => setEditOpen(true)}
              >
                <Pencil className="size-3.5 sm:mr-1.5" aria-hidden="true" />
                <span className="max-sm:sr-only">Ubah catatan</span>
              </Button>
            ) : undefined
          }
        >
          <div className="rounded-lg border bg-card p-4">
            <MarkdownView source={report.note} className="text-sm" mentions={mentionsConfig} />
            <ReportServiceNotes timeline={report.timeline} mentions={mentionsConfig} />
          </div>
        </ViewSection>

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

        <ViewSection
          title={`Daftar Serial Number (${nonRemovedCount}${
            report.removedUnitCount > 0 ? `, ${report.removedUnitCount} dikeluarkan` : ''
          })`}
          actions={
            report.isOpen && report.canManageUnits ? (
              <Button
                type="button"
                size="sm"
                color="primary"
                variant="outline"
                onClick={() => setAddUnitsOpen(true)}
              >
                <Plus className="mr-1.5 size-3.5" aria-hidden="true" />
                Tambah Serial Number
              </Button>
            ) : undefined
          }
        >
          <div className="space-y-3">
            <div className="w-56">
              <Select
                id="report-unit-status-filter"
                label="Filter status Serial Number"
                hideLabel
                value={statusFilter}
                options={filterOptions}
                onValueChange={setStatusFilter}
              />
            </div>

            {report.isOpen ? (
              <BulkBar count={selectedUnits.length} onClear={() => setSelectedIds(new Set())}>
                {eligibleSend.length > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    color="primary"
                    onClick={() => setQcAction('send')}
                  >
                    Kirim ke servis ({eligibleSend.length})
                  </Button>
                ) : null}
                {eligibleService.length > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    color="primary"
                    onClick={() => setServiceBatchOpen(true)}
                  >
                    Update Servis ({eligibleService.length})
                  </Button>
                ) : null}
                {eligibleReceive.length > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    color="primary"
                    onClick={() => setQcAction('receive')}
                  >
                    Terima ({eligibleReceive.length})
                  </Button>
                ) : null}
                {eligibleRecheck.length > 0 ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      color="success"
                      onClick={() => setQcAction('recheck_pass')}
                    >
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
                    Tidak ada aksi massal yang cocok.
                  </span>
                ) : null}
              </BulkBar>
            ) : null}

            <FileDropZone
              disabled={!(report.isOpen && report.canEditReport)}
              onEntries={(dropped, target) =>
                handleUnitDrop(
                  dropped.files.map((picked) => picked.file),
                  target,
                )
              }
              labelFor={(target) => {
                const unit = dropTargetUnit(target);
                return unit
                  ? `Lepaskan foto ke ${serialLabel(unit)}`
                  : 'Lepaskan tepat di baris Serial Number';
              }}
            >
              {desktop ? (
                <div className="overflow-x-auto rounded-lg border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        {report.isOpen ? (
                          <TableHead className="w-10">
                            <Checkbox
                              aria-label="Pilih semua Serial Number yang tampil"
                              checked={allVisibleSelected}
                              disabled={selectableVisible.length === 0}
                              onCheckedChange={(on) => toggleAllVisible(on === true)}
                            />
                          </TableHead>
                        ) : null}
                        <TableHead>Serial Number</TableHead>
                        <TableHead>Item</TableHead>
                        <TableHead>Lokasi & Posisi</TableHead>
                        <TableHead>Status & Servis</TableHead>
                        <TableHead>Catatan</TableHead>
                        <TableHead className="sticky right-0 z-10 bg-muted text-right shadow-[-8px_0_8px_-8px_rgb(0_0_0/0.25)]">
                          Aksi
                        </TableHead>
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
                            data-unit-case={u.caseId}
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
                                    <p className="text-xs text-muted-foreground">
                                      {u.removedReason}
                                    </p>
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
                                  <UnitServiceSummary unit={u} />
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="min-w-48 max-w-80 align-top">
                              <UnitNoteCell unit={u} timeline={report.timeline} />
                            </TableCell>
                            <TableCell className="sticky right-0 z-10 bg-card align-top text-right shadow-[-8px_0_8px_-8px_rgb(0_0_0/0.25)]">
                              {renderUnitActions(u)}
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
                        Pilih semua Serial Number yang tampil ({selectableVisible.length})
                      </label>
                    </div>
                  ) : null}
                  <ul className="space-y-2.5" aria-label="Daftar Serial Number laporan">
                    {visibleUnits.map((u) => {
                      const removed = u.removedAt !== null;
                      const isHighlighted = highlightedId === u.serialId;
                      return (
                        <li
                          key={u.caseId}
                          id={`report-unit-${u.serialId}`}
                          data-unit-case={u.caseId}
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
                              <p className="text-xs text-muted-foreground">{u.itemLabel}</p>
                              <UnitRowLocation unit={u} />
                              <UnitServiceSummary unit={u} />
                              {removed && u.removedReason ? (
                                <p className="text-xs text-muted-foreground">
                                  Alasan keluar: {u.removedReason}
                                </p>
                              ) : null}
                              {u.unitNote.trim() !== '' ||
                              u.unitPhotoIds.length > 0 ||
                              unitServiceNotes(report.timeline, u.caseId).length > 0 ? (
                                <UnitNoteCell unit={u} timeline={report.timeline} />
                              ) : null}
                            </div>
                          </div>
                          {renderUnitActions(u)}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </FileDropZone>
          </div>
        </ViewSection>

        {phone ? (
          <Button
            type="button"
            variant="outline"
            color="primary"
            className="w-full"
            onClick={() => setTimelineOpen(true)}
          >
            <Clock aria-hidden="true" />
            Linimasa ({report.timeline.length})
          </Button>
        ) : null}
      </ViewPage>

      {phone ? (
        <Sheet open={timelineOpen} onOpenChange={setTimelineOpen}>
          <SheetContent
            side="bottom"
            className="max-h-[85dvh] gap-0 pb-[env(safe-area-inset-bottom)]"
          >
            <SheetHeader className="border-b px-4 py-3 pr-12">
              <SheetTitle>Linimasa</SheetTitle>
              <SheetDescription className="sr-only">Riwayat kejadian laporan</SheetDescription>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
              <ReportTimelineAside items={report.timeline} mentions={mentionsConfig} />
            </div>
          </SheetContent>
        </Sheet>
      ) : null}

      <ReportEditDialog open={editOpen} onOpenChange={setEditOpen} report={report} />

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
    </>
  );
}
