import { formatBuLabel } from '@shared/business-units';
import type { SerialReportTimelineItemDto } from '@shared/contract';
import type { SerialPublicEventDto } from '@shared/serial-public';
import { normalizeSerial } from '@shared/serials';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { MarkdownView } from '@/modules/markdown/markdown-view';
import { formatDay, SERVICE_STAGE_LABEL, STATUS_LABEL, serialLabel } from '../lib/labels';
import { fetchPublicReport, PublicReportError, publicFileUrl } from '../lib/public-api';
import { ReportPhotoGallery } from './report-photo-gallery';
import { ReportTimelineList } from './report-timeline-list';

export interface PublicReportPageProps {
  token: string;
  /** Pemegang tautan yang login dan berizin: pindah ke halaman biasa (`reportId` atau `caseId`). */
  onOpenSerial: (serialId: string, caseId: string) => void;
}

function useNoReferrer(): void {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'referrer';
    meta.content = 'no-referrer';
    document.head.append(meta);
    return () => meta.remove();
  }, []);
}

function toTimelineItem(event: SerialPublicEventDto): SerialReportTimelineItemDto {
  return {
    id: event.id ?? `seq-${event.seq}`,
    kind: event.kind ?? 'unit',
    seq: event.seq,
    type: event.type,
    occurredOn: event.occurredOn,
    createdAt: event.createdAt ?? '',
    actorName: event.actorName,
    actorTeam: event.actorTeam,
    message: event.message,
    changes: event.changes,
    units: (event.unitNotes ?? []).map((un, i) => ({
      caseId: `pub-u-${event.seq}-${i}`,
      serialId: `pub-s-${event.seq}-${i}`,
      serial: un.serial,
      ...(un.serial2 ? { serial2: un.serial2 } : {}),
      itemLabel: un.itemLabel,
      ...(un.stage ? { stage: un.stage } : {}),
      ...(un.message ? { message: un.message } : {}),
      ...(un.photoIds.length > 0 ? { photoIds: un.photoIds } : {}),
      ...(un.changes && un.changes.length > 0 ? { changes: un.changes } : {}),
    })),
    photoIds: event.photoIds ?? [],
    proofPhotos: [],
    data: {
      ...(event.leg ? { leg: event.leg } : {}),
      ...(event.fromLocationName ? { fromLocationName: event.fromLocationName } : {}),
      ...(event.toLocationName ? { toLocationName: event.toLocationName } : {}),
      ...(event.shipmentNote ? { shipmentNote: event.shipmentNote } : {}),
      ...(event.stage ? { stage: event.stage } : {}),
    },
  };
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-svh bg-muted/40 p-4">
      <main className="mx-auto max-w-4xl space-y-5 py-4">{children}</main>
    </div>
  );
}

/**
 * Halaman publik laporan rusak lewat tautan bertanda tangan: hanya baca, mendukung 1..100 unit, catatan global dengan
 * tautan `@SN`, galeri foto global & unit bertoken, ringkasan per unit, serta linimasa terpadu.
 */
export function PublicReportPage({ token, onOpenSerial }: PublicReportPageProps) {
  useNoReferrer();
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const report = useQuery({
    queryKey: ['serial', 'public-report', token],
    queryFn: () => fetchPublicReport(token),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });

  const viewerCanOpen = report.data?.viewerCanOpen === true;
  const serialId = report.data?.serialId;
  const targetReportId = report.data?.reportId || report.data?.caseId;
  useEffect(() => {
    if (viewerCanOpen && serialId !== undefined && targetReportId) {
      onOpenSerial(serialId, targetReportId);
    }
  }, [viewerCanOpen, serialId, targetReportId, onOpenSerial]);

  const data = report.data;
  const unitSerialSet = useMemo(() => {
    const set = new Set<string>();
    for (const u of data?.units ?? []) {
      set.add(normalizeSerial(u.serial));
      if (u.serial2) set.add(normalizeSerial(u.serial2));
    }
    return set;
  }, [data?.units]);

  const handleMentionClick = useCallback(
    (sn: string) => {
      const norm = normalizeSerial(sn);
      const match = (data?.units ?? []).find(
        (u) =>
          normalizeSerial(u.serial) === norm ||
          (u.serial2 !== undefined && normalizeSerial(u.serial2) === norm),
      );
      if (!match) return;
      setHighlightedId(match.serialId);
      document
        .getElementById(`pub-unit-${match.serialId}`)
        ?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    },
    [data?.units],
  );

  const mentionsConfig = useMemo(
    () => ({ serials: unitSerialSet, onMentionClick: handleMentionClick }),
    [unitSerialSet, handleMentionClick],
  );

  if (report.isPending || viewerCanOpen) {
    return (
      <Shell>
        <p className="text-sm text-muted-foreground">Memuat laporan…</p>
      </Shell>
    );
  }
  if (report.isError || !data) {
    const invalid = report.error instanceof PublicReportError && report.error.isInvalidLink;
    return (
      <Shell>
        <section role="alert" className="space-y-2 rounded-lg border bg-card p-5">
          <h1 className="text-xl font-semibold">
            {invalid ? 'Tautan tidak berlaku atau sudah kedaluwarsa' : 'Laporan belum bisa dimuat'}
          </h1>
          <p className="text-sm text-muted-foreground">
            {invalid
              ? 'Tautan ke laporan ini salah, sudah lewat masa berlakunya, atau terlalu sering dicoba. Minta tautan baru ke tim QC kalau masih perlu.'
              : 'Koneksi bermasalah atau server sedang sibuk. Coba lagi sebentar lagi.'}
          </p>
          {invalid ? null : (
            <Button
              type="button"
              variant="outline"
              color="primary"
              size="sm"
              onClick={() => void report.refetch()}
            >
              Coba lagi
            </Button>
          )}
        </section>
      </Shell>
    );
  }

  const outcome =
    data.outcome === 'broken'
      ? { label: 'Rusak', variant: 'soft' as const, color: 'destructive' as const }
      : data.outcome === 'good'
        ? { label: 'Selesai: lolos', variant: 'soft' as const, color: 'secondary' as const }
        : { label: 'Masih terbuka', variant: 'outline' as const, color: 'primary' as const };

  const timelineItems = data.events.map(toTimelineItem);
  const hasAnyPhoto = data.photoIds.length > 0 || data.units.some((u) => u.unitPhotoIds.length > 0);
  const fileUrlForToken = (fileId: string) => publicFileUrl(token, fileId);

  return (
    <Shell>
      <header className="space-y-2">
        <p className="text-xs text-muted-foreground">Laporan Serial Number rusak</p>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-mono text-2xl font-semibold">{data.number}</h1>
          <Badge variant="outline" color="primary">
            {formatBuLabel({ code: data.buCode, name: data.buName })}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={outcome.variant} color={outcome.color}>
            {outcome.label}
          </Badge>
          <span className="text-xs text-muted-foreground">
            Dibuka {formatDay(data.openedOn)} · Pelapor {data.reporterName}
            {data.closedOn ? ` · selesai ${formatDay(data.closedOn)}` : ''}
          </span>
        </div>
      </header>

      <p role="note" className="rounded-md border bg-card px-3 py-2 text-xs text-muted-foreground">
        {data.isOpen || data.expiresOn === null
          ? 'Tampilan baca-saja lewat tautan. Tautan ini tetap berlaku selama laporan terbuka hingga 60 hari setelah seluruh unit selesai.'
          : `Tampilan baca-saja lewat tautan. Tautan ini berlaku sampai ${formatDay(data.expiresOn)}.`}
      </p>

      {data.note.trim() !== '' ? (
        <section aria-label="Catatan laporan" className="space-y-2 rounded-lg border bg-card p-4">
          <h2 className="text-sm font-semibold">Catatan laporan</h2>
          <MarkdownView source={data.note} className="text-sm" mentions={mentionsConfig} />
        </section>
      ) : null}

      {hasAnyPhoto ? (
        <ReportPhotoGallery
          reportPhotoIds={data.photoIds}
          unitPhotos={data.units.map((u) => ({
            key: u.caseId,
            serial: serialLabel(u),
            itemLabel: u.itemLabel,
            photoIds: u.unitPhotoIds,
            editable: false,
          }))}
          canEditGlobal={false}
          publicFileUrl={fileUrlForToken}
        />
      ) : null}

      <section aria-label="Daftar unit" className="space-y-2.5">
        <h2 className="text-sm font-semibold">Unit pada laporan ({data.units.length})</h2>
        <ul className="space-y-2.5">
          {data.units.map((u) => (
            <li
              key={u.caseId}
              id={`pub-unit-${u.serialId}`}
              className={cn(
                'space-y-2 rounded-lg border bg-card p-4',
                highlightedId === u.serialId && 'ring-2 ring-primary bg-primary/5',
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-mono text-sm font-semibold">{serialLabel(u)}</p>
                  <p className="text-xs text-muted-foreground">
                    {u.itemLabel} · {u.locationName || '—'} · Uji {formatDay(u.testDate)}
                    {u.sample ? ' · Sample' : ''}
                  </p>
                </div>
                <Badge variant="outline" color="primary">
                  {STATUS_LABEL[u.status]}
                </Badge>
              </div>
              {u.unitNote.trim() !== '' ? (
                <div className="rounded-md border bg-muted/30 p-2.5 text-xs">
                  <MarkdownView source={u.unitNote} className="text-xs" />
                </div>
              ) : null}
              {u.lastServiceSummary ? (
                <p className="text-xs text-muted-foreground">
                  Servis terakhir ({formatDay(u.lastServiceSummary.occurredOn)}):{' '}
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
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Linimasa laporan" className="space-y-3">
        <h2 className="text-sm font-semibold">Linimasa laporan</h2>
        <ReportTimelineList
          items={timelineItems}
          mentions={mentionsConfig}
          publicFileUrl={fileUrlForToken}
        />
      </section>
    </Shell>
  );
}
