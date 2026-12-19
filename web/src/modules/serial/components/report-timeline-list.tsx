import type { SerialReportTimelineItemDto } from '@shared/contract';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useFileUrl } from '@/modules/files/queries';
import { MarkdownView } from '@/modules/markdown/markdown-view';
import {
  EVENT_LABEL,
  FIELD_LABEL,
  formatDay,
  formatStamp,
  legEventLabel,
  REPORT_EVENT_LABEL,
  SERVICE_STAGE_LABEL,
  serialLabel,
  TEAM_LABEL,
} from '../lib/labels';
import { noteSummary } from '../lib/note-summary';
import { ProofGallery } from './proof-gallery';

function AuthEventPhotoThumb({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
  const { url, isLoading } = useFileUrl(id);
  return <EventPhotoThumbFrame url={url} isLoading={isLoading} onOpen={() => onOpen(id)} />;
}

function EventPhotoThumbFrame({
  url,
  isLoading,
  onOpen,
}: {
  url: string | null;
  isLoading: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="size-14 overflow-hidden rounded-md border bg-muted/30 transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {isLoading ? (
        <span className="block size-full animate-pulse bg-muted" />
      ) : url ? (
        <img src={url} alt="Lampiran foto" className="size-full object-cover" />
      ) : (
        <span className="flex size-full items-center justify-center text-[10px] text-muted-foreground">
          Foto
        </span>
      )}
    </button>
  );
}

function AuthLightboxImage({ id }: { id: string }) {
  const { url, isLoading } = useFileUrl(id);
  if (isLoading) return <p className="text-sm text-muted-foreground">Memuat foto…</p>;
  if (!url) return <p className="text-sm text-destructive-text">Foto tidak tersedia.</p>;
  return (
    <img
      src={url}
      alt="Foto lampiran"
      className="max-h-[75dvh] max-w-full rounded object-contain"
    />
  );
}

function timelineTitle(item: SerialReportTimelineItemDto): string {
  if (item.kind === 'report') {
    if (item.type === 'report_updated' && item.data.kind === 'report_updated') {
      const note = item.data.noteChanged === true;
      const photos = item.data.photosChanged === true;
      if (note && photos) return 'Catatan dan foto laporan diubah';
      if (note) return 'Catatan diubah';
      if (photos) return 'Foto laporan diubah';
    }
    return REPORT_EVENT_LABEL[item.type as keyof typeof REPORT_EVENT_LABEL] ?? item.type;
  }
  if (item.type === 'send' || item.type === 'receive') {
    return legEventLabel(item.type, item.data.leg);
  }
  return (
    EVENT_LABEL[item.type as keyof typeof EVENT_LABEL] ??
    REPORT_EVENT_LABEL[item.type as keyof typeof REPORT_EVENT_LABEL] ??
    item.type
  );
}

export interface ReportTimelineListProps {
  items: readonly SerialReportTimelineItemDto[];
  mentions?: {
    serials: ReadonlySet<string>;
    onMentionClick?: (serial: string) => void;
  };
  /** Mode publik: pakai URL foto bertoken alih-alih `/api/v1/files`. */
  publicFileUrl?: (fileId: string) => string;
  /** Terbaru di atas (bawaan: terlama di atas, seperti sebelumnya). Penanda "Terbaru" tetap pada entri terakhir. */
  newestFirst?: boolean;
}

/**
 * Daftar linimasa terpadu pada Detail LP & Halaman Publik: menggabungkan kejadian tingkat LP, aksi batch QC/servis,
 * dan kejadian per unit beserta foto lampiran dan sebutan `@SN` yang dapat diklik.
 */
export function ReportTimelineList({
  items,
  mentions,
  publicFileUrl,
  newestFirst = false,
}: ReportTimelineListProps) {
  const [lightboxId, setLightboxId] = useState<string | null>(null);

  if (items.length === 0) {
    return <p className="text-sm text-muted-foreground">Belum ada riwayat pada laporan ini.</p>;
  }

  return (
    <>
      <ol
        aria-label="Linimasa laporan"
        className="relative space-y-4 border-l-2 border-border pl-5"
      >
        {(newestFirst ? [...items].reverse() : items).map((item) => {
          const isLatest = item.id === items[items.length - 1]?.id;
          const teamLabel = item.actorTeam === 'system' ? 'Sistem' : TEAM_LABEL[item.actorTeam];
          const fromLoc =
            typeof item.data.fromLocationName === 'string' ? item.data.fromLocationName : '';
          const toLoc =
            typeof item.data.toLocationName === 'string' ? item.data.toLocationName : '';
          const shipmentNote =
            typeof item.data.shipmentNote === 'string' ? item.data.shipmentNote : '';
          const stageValue = typeof item.data.stage === 'string' ? item.data.stage : '';

          return (
            <li key={item.id} className="relative rounded-lg border bg-card p-3 sm:p-4">
              <span
                aria-hidden="true"
                className={`absolute top-5 -left-[1.72rem] size-3 rounded-full border-2 border-background ${
                  isLatest ? 'bg-primary' : 'bg-muted-foreground/50'
                }`}
              />
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold">{timelineTitle(item)}</span>
                    {item.kind === 'batch' && item.units.length > 1 ? (
                      <Badge variant="outline" color="primary" className="text-[11px]">
                        {item.units.length} Serial Number
                      </Badge>
                    ) : null}
                    {stageValue &&
                    SERVICE_STAGE_LABEL[stageValue as keyof typeof SERVICE_STAGE_LABEL] ? (
                      <Badge variant="soft" color="info" className="text-[11px]">
                        {SERVICE_STAGE_LABEL[stageValue as keyof typeof SERVICE_STAGE_LABEL]}
                      </Badge>
                    ) : null}
                    {isLatest ? (
                      <Badge variant="solid" color="primary" className="text-[11px]">
                        Terbaru
                      </Badge>
                    ) : null}
                  </div>
                  <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>{item.actorName}</span>
                    <Badge variant="outline" color="primary">
                      {teamLabel}
                    </Badge>
                  </p>
                </div>
                <div className="text-left sm:text-right">
                  <p className="text-sm font-semibold tabular-nums">{formatDay(item.occurredOn)}</p>
                  {item.createdAt !== '' ? (
                    <p className="text-xs text-muted-foreground">
                      dicatat {formatStamp(item.createdAt)}
                    </p>
                  ) : null}
                </div>
              </div>

              {fromLoc || toLoc ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  {fromLoc || '—'} → {toLoc || '—'}
                </p>
              ) : null}
              {shipmentNote ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  Catatan pengiriman: {shipmentNote}
                </p>
              ) : null}

              {item.units.length > 0 ? (
                <ul className="mt-2.5 space-y-1.5" aria-label="Serial Number terkait">
                  {item.units.map((u) => {
                    const rowStageLabel = u.stage
                      ? (SERVICE_STAGE_LABEL[u.stage as keyof typeof SERVICE_STAGE_LABEL] ??
                        u.stage)
                      : null;
                    const rowPhotos = u.photoIds ?? [];
                    const rowChanges = u.changes ?? [];
                    return (
                      <li
                        key={`${item.id}-${u.caseId}-${u.serialId}`}
                        className="rounded-md border bg-muted/25 px-2.5 py-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-semibold">{serialLabel(u)}</span>
                          {u.itemLabel ? (
                            <span className="text-muted-foreground">· {u.itemLabel}</span>
                          ) : null}
                          {rowStageLabel ? (
                            <Badge variant="soft" color="info" className="text-[10px]">
                              {rowStageLabel}
                            </Badge>
                          ) : null}
                        </div>
                        {u.message && u.message.trim() !== '' ? (
                          <MarkdownView
                            source={u.message}
                            className="mt-1 text-xs"
                            {...(mentions ? { mentions } : {})}
                          />
                        ) : null}
                        {rowChanges.length > 0 ? (
                          <ul
                            className="mt-1.5 flex flex-wrap gap-1"
                            aria-label={`Perubahan ${serialLabel(u)}`}
                          >
                            {rowChanges.map((c) => (
                              <li key={`${c.field}|${c.from}|${c.to}`}>
                                <Badge
                                  variant="soft"
                                  color="secondary"
                                  className="h-auto whitespace-normal py-0.5 text-[11px]"
                                >
                                  {`${FIELD_LABEL[c.field] ?? c.field}: ${
                                    c.field === 'note' && c.from !== null
                                      ? noteSummary(c.from)
                                      : c.from || '—'
                                  } → ${
                                    c.field === 'note' && c.to !== null
                                      ? noteSummary(c.to)
                                      : c.to || '—'
                                  }`}
                                </Badge>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {rowPhotos.length > 0 ? (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {rowPhotos.map((pid) =>
                              publicFileUrl ? (
                                <EventPhotoThumbFrame
                                  key={pid}
                                  url={publicFileUrl(pid)}
                                  isLoading={false}
                                  onOpen={() => setLightboxId(pid)}
                                />
                              ) : (
                                <AuthEventPhotoThumb key={pid} id={pid} onOpen={setLightboxId} />
                              ),
                            )}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : null}

              {item.message.trim() !== '' ? (
                <MarkdownView
                  source={item.message}
                  className="mt-2.5 text-sm"
                  {...(mentions ? { mentions } : {})}
                />
              ) : null}

              {item.photoIds.length > 0 ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {item.photoIds.map((pid) =>
                    publicFileUrl ? (
                      <EventPhotoThumbFrame
                        key={pid}
                        url={publicFileUrl(pid)}
                        isLoading={false}
                        onOpen={() => setLightboxId(pid)}
                      />
                    ) : (
                      <AuthEventPhotoThumb key={pid} id={pid} onOpen={setLightboxId} />
                    ),
                  )}
                </div>
              ) : null}

              {item.changes.length > 0 ? (
                <ul className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Perubahan">
                  {item.changes.map((c) => (
                    <li key={`${c.field}|${c.from}|${c.to}`}>
                      <Badge
                        variant="soft"
                        color="secondary"
                        className="h-auto whitespace-normal py-0.5"
                      >
                        {`${FIELD_LABEL[c.field] ?? c.field}: ${
                          c.field === 'note' && c.from !== null
                            ? noteSummary(c.from)
                            : c.from || '—'
                        } → ${
                          c.field === 'note' && c.to !== null ? noteSummary(c.to) : c.to || '—'
                        }`}
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : null}

              {item.proofPhotos.length > 0 && !publicFileUrl ? (
                <ProofGallery photos={item.proofPhotos} />
              ) : null}
            </li>
          );
        })}
      </ol>

      {lightboxId ? (
        <Dialog open onOpenChange={(next) => !next && setLightboxId(null)}>
          <DialogContent className="max-w-3xl">
            <DialogHeader>
              <DialogTitle>Lampiran Foto</DialogTitle>
            </DialogHeader>
            <div className="flex justify-center">
              {publicFileUrl ? (
                <img
                  src={publicFileUrl(lightboxId)}
                  alt="Lampiran foto"
                  referrerPolicy="no-referrer"
                  className="max-h-[75dvh] max-w-full rounded object-contain"
                />
              ) : (
                <AuthLightboxImage id={lightboxId} />
              )}
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
