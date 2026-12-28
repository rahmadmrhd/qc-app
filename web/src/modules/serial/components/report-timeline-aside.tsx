import type { SerialReportTimelineItemDto } from '@shared/contract';
import { useId, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { MarkdownView } from '@/modules/markdown/markdown-view';
import { formatDay, formatStamp, serialLabel, TEAM_LABEL } from '../lib/labels';
import { noteSummary } from '../lib/note-summary';
import { ProofGallery } from './proof-gallery';
import {
  AuthEventPhotoThumb,
  formatChange,
  type PhotoGroup,
  PhotoLightbox,
  timelineTitle,
} from './report-timeline-list';

interface Mentions {
  serials: ReadonlySet<string>;
  onMentionClick?: (serial: string) => void;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** Satu baris ringkasan isi kejadian (dipotong 2 baris lewat CSS). */
function summaryOf(item: SerialReportTimelineItemDto): string {
  const msg = noteSummary(item.message);
  if (msg) return msg;
  if (item.units.length > 0) {
    const first = item.units[0];
    const note = first?.message ? noteSummary(first.message) : '';
    const head =
      item.units.length > 1
        ? `${item.units.length} Serial Number`
        : first
          ? serialLabel(first)
          : '';
    return note ? `${head}: ${note}` : head;
  }
  if (item.changes.length > 0) return `${item.changes.length} perubahan data`;
  const from = str(item.data.fromLocationName);
  const to = str(item.data.toLocationName);
  return from || to ? `${from || '—'} → ${to || '—'}` : '';
}

function hasDetail(item: SerialReportTimelineItemDto): boolean {
  return (
    item.changes.length > 0 ||
    item.photoIds.length > 0 ||
    item.proofPhotos.length > 0 ||
    item.units.some(
      (u) =>
        Boolean(u.message?.trim()) || (u.changes?.length ?? 0) > 0 || (u.photoIds?.length ?? 0) > 0,
    ) ||
    item.message.length > 100 ||
    item.message.includes('\n') ||
    str(item.data.shipmentNote) !== ''
  );
}

function Detail({
  item,
  mentions,
  onOpenPhoto,
}: {
  item: SerialReportTimelineItemDto;
  mentions?: Mentions;
  onOpenPhoto: (group: PhotoGroup) => void;
}) {
  const shipmentNote = str(item.data.shipmentNote);
  const photos = (ids: readonly string[]) => (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {ids.map((pid) => (
        <AuthEventPhotoThumb key={pid} id={pid} onOpen={() => onOpenPhoto({ id: pid, ids })} />
      ))}
    </div>
  );
  return (
    <div className="mt-2 space-y-2 rounded-md border bg-muted/30 p-2.5 text-xs">
      {item.message.trim() !== '' ? (
        <MarkdownView
          source={item.message}
          className="text-xs"
          {...(mentions ? { mentions } : {})}
        />
      ) : null}
      {shipmentNote ? (
        <p className="text-muted-foreground">Catatan pengiriman: {shipmentNote}</p>
      ) : null}
      {item.changes.length > 0 ? (
        <ul className="space-y-1" aria-label="Perubahan">
          {item.changes.map((c) => (
            <li key={`${c.field}|${c.from}|${c.to}`}>{formatChange(c)}</li>
          ))}
        </ul>
      ) : null}
      {item.units.map((u) => (
        <div
          key={`${u.caseId}-${u.serialId}`}
          className="space-y-1 border-t pt-2 first:border-t-0 first:pt-0"
        >
          <p className="font-mono font-semibold">{serialLabel(u)}</p>
          {u.message?.trim() ? (
            <MarkdownView
              source={u.message}
              className="text-xs"
              {...(mentions ? { mentions } : {})}
            />
          ) : null}
          {(u.changes ?? []).map((c) => (
            <p key={`${c.field}|${c.from}|${c.to}`}>{formatChange(c)}</p>
          ))}
          {(u.photoIds ?? []).length > 0 ? photos(u.photoIds ?? []) : null}
        </div>
      ))}
      {item.photoIds.length > 0 ? photos(item.photoIds) : null}
      {item.proofPhotos.length > 0 ? <ProofGallery photos={item.proofPhotos} /> : null}
    </div>
  );
}

function Entry({
  item,
  latest,
  mentions,
  onOpenPhoto,
}: {
  item: SerialReportTimelineItemDto;
  latest: boolean;
  mentions?: Mentions;
  onOpenPhoto: (group: PhotoGroup) => void;
}) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const summary = summaryOf(item);
  const team = item.actorTeam === 'system' ? 'Sistem' : TEAM_LABEL[item.actorTeam];
  return (
    <li className="relative pb-4 last:pb-0">
      <span
        aria-hidden="true"
        className={`absolute top-1.5 -left-[1.4rem] size-2.5 rounded-full border-2 border-background ${
          latest ? 'bg-primary' : 'bg-muted-foreground/50'
        }`}
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-semibold">{timelineTitle(item)}</span>
        {latest ? (
          <Badge variant="solid" color="primary" className="text-[11px]">
            Terbaru
          </Badge>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {item.actorName} ({team}) ·{' '}
        {item.createdAt ? formatStamp(item.createdAt) : formatDay(item.occurredOn)}
      </p>
      {summary ? <p className="mt-1 line-clamp-2 text-xs break-words">{summary}</p> : null}
      {hasDetail(item) ? (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={detailId}
            onClick={() => setOpen((v) => !v)}
            className="mt-1 rounded text-xs font-medium text-primary-text underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {open ? 'Sembunyikan rincian' : 'Lihat rincian'}
          </button>
          <div id={detailId} hidden={!open}>
            {open ? (
              <Detail item={item} onOpenPhoto={onOpenPhoto} {...(mentions ? { mentions } : {})} />
            ) : null}
          </div>
        </>
      ) : null}
    </li>
  );
}

export interface ReportTimelineAsideProps {
  items: readonly SerialReportTimelineItemDto[];
  mentions?: Mentions;
}

/** Linimasa ringkas untuk panel kanan Detail LP: terbaru di atas, rincian dibuka di tempat. */
export function ReportTimelineAside({ items, mentions }: ReportTimelineAsideProps) {
  const [lightbox, setLightbox] = useState<PhotoGroup | null>(null);
  if (items.length === 0) {
    return <p className="text-xs text-muted-foreground">Belum ada riwayat pada laporan ini.</p>;
  }
  const latestId = items[items.length - 1]?.id;
  return (
    <>
      <ol aria-label="Linimasa laporan" className="relative ml-1 border-l-2 border-border pl-5">
        {[...items].reverse().map((item) => (
          <Entry
            key={item.id}
            item={item}
            latest={item.id === latestId}
            onOpenPhoto={setLightbox}
            {...(mentions ? { mentions } : {})}
          />
        ))}
      </ol>
      <PhotoLightbox group={lightbox} onChange={setLightbox} />
    </>
  );
}
