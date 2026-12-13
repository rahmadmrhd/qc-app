import { useMemo } from 'react';
import { cn } from '@/lib/utils';
import { type DiffSegment, diffWords } from '../lib/word-diff';

const SIDES = {
  removed: {
    Tag: 'del',
    sign: '−',
    line: 'bg-destructive-text/10',
    signColor: 'text-destructive-text',
    mark: 'bg-destructive text-destructive-foreground',
  },
  added: {
    Tag: 'ins',
    sign: '+',
    line: 'bg-success-text/10',
    signColor: 'text-success-text',
    mark: 'bg-success text-success-foreground',
  },
} as const;

function Line({ side, segments }: { side: keyof typeof SIDES; segments: DiffSegment[] }) {
  const { Tag, sign, line, signColor, mark } = SIDES[side];
  return (
    <Tag className={cn('flex gap-1.5 rounded px-1.5 py-0.5 no-underline', line)}>
      <span aria-hidden="true" className={cn('font-semibold select-none', signColor)}>
        {sign}
      </span>
      <code className="min-w-0 break-all whitespace-pre-wrap">
        {segments.map((segment, index) =>
          segment.changed ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: potongan satu baris yang tetap; tak ada id.
            <mark key={index} className={cn('rounded-sm', mark)}>
              {segment.text}
            </mark>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: potongan satu baris yang tetap; tak ada id.
            <span key={index}>{segment.text}</span>
          ),
        )}
      </code>
    </Tag>
  );
}

/**
 * Satu perubahan baris seperti diff git (spek 2026-12-05 §5.4): baris lama bertanda "−", baris baru bertanda "+", dan
 * bagian yang berbeda di dalamnya disorot pekat. Tanda tetap ada agar tidak bergantung pada warna.
 */
export function ChangeDiff({
  caption,
  before,
  after,
  note,
}: {
  caption: string;
  before: string;
  after: string;
  note?: string;
}) {
  const diff = useMemo(() => diffWords(before, after), [before, after]);
  return (
    <div className="space-y-1 rounded-md border p-2 text-xs">
      <span className="block break-all text-muted-foreground">{caption}</span>
      <Line side="removed" segments={diff.before} />
      <Line side="added" segments={diff.after} />
      {note === undefined ? null : <span className="block text-muted-foreground">{note}</span>}
    </div>
  );
}
