import type { SerialReportTimelineItemDto } from '@shared/contract';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { MarkdownView } from '@/modules/markdown/markdown-view';
import { formatDay, formatStamp, SERVICE_STAGE_LABEL, TEAM_LABEL } from '../lib/labels';
import { reportServiceNotes, type UnitServiceNote } from '../lib/service-notes';

function StageBadge({ stage }: { stage: string }) {
  if (stage === '') return null;
  return (
    <Badge variant="soft" color={stage === 'broken' ? 'destructive' : 'info'}>
      {SERVICE_STAGE_LABEL[stage as keyof typeof SERVICE_STAGE_LABEL] ?? stage}
    </Badge>
  );
}

/** Catatan Update Servis di bawah catatan laporan (satu kartu yang sama, hanya baca), dipisah garis per update. */
export function ReportServiceNotes({
  timeline,
  mentions,
}: {
  timeline: readonly SerialReportTimelineItemDto[];
  mentions: { serials: ReadonlySet<string>; onMentionClick?: (serial: string) => void };
}) {
  const notes = reportServiceNotes(timeline);
  if (notes.length === 0) return null;
  return (
    <ul aria-label="Catatan servis" className="mt-4 space-y-4">
      {notes.map((note) => (
        <li key={note.id} className="space-y-2 border-t pt-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <p className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold">{note.actorName}</span>
              <Badge variant="outline" color="primary">
                {TEAM_LABEL.service}
              </Badge>
            </p>
            <p className="text-xs text-muted-foreground">
              {formatDay(note.occurredOn)} · dicatat {formatStamp(note.createdAt)}
            </p>
          </div>
          {note.message !== '' ? <MarkdownView source={note.message} mentions={mentions} /> : null}
          {note.rows.length > 0 ? (
            <ul className="space-y-3 border-l-2 pl-3">
              {note.rows.map((row) => (
                <li key={`${row.stage}|${row.serials.join()}`} className="space-y-0.5">
                  <p className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs font-medium">{row.serials.join(', ')}</span>
                    <StageBadge stage={row.stage} />
                  </p>
                  {row.message !== '' ? (
                    <MarkdownView source={row.message} mentions={mentions} />
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Catatan servis satu Serial Number di kolom Catatan (hanya baca). */
export function UnitServiceNotes({
  notes,
  divided,
}: {
  notes: readonly UnitServiceNote[];
  divided: boolean;
}) {
  return notes.map((note, index) => (
    <div
      key={note.id}
      className={cn('space-y-1 text-xs', (divided || index > 0) && 'mt-2 border-t pt-2')}
    >
      <p className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
        <StageBadge stage={note.stage} />
        {note.actorName} · {formatDay(note.occurredOn)}
      </p>
      <MarkdownView source={note.message} className="text-xs" />
    </div>
  ));
}
