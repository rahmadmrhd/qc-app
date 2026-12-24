import { Pencil } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { MarkdownView } from '@/modules/markdown/markdown-view';

export interface UnitNotePreviewProps {
  note: string;
  /** Tombol ikon ubah kecil; tanpa ini hanya tampilan baca. */
  onEdit?: (() => void) | undefined;
  editLabel?: string;
  disabled?: boolean;
  /** Teks saat catatan kosong (bawaan: tak menampilkan apa pun selain tombol ubah). */
  emptyText?: string;
}

const LONG_NOTE_CHARS = 140;
const LONG_NOTE_LINES = 3;

/** Catatan per Serial Number langsung terlihat di sel, ringkas (maks. ±4 baris) dengan "selengkapnya". */
export function UnitNotePreview({
  note,
  onEdit,
  editLabel = 'Ubah catatan',
  disabled = false,
  emptyText,
}: UnitNotePreviewProps) {
  const [expanded, setExpanded] = useState(false);
  const trimmed = note.trim();
  const long = trimmed.length > LONG_NOTE_CHARS || trimmed.split('\n').length > LONG_NOTE_LINES;
  return (
    <div className="flex items-start gap-1">
      <div className="min-w-0 flex-1 text-left">
        {trimmed === '' ? (
          emptyText ? (
            <span className="text-xs text-muted-foreground">{emptyText}</span>
          ) : null
        ) : (
          <>
            <div className={expanded || !long ? undefined : 'max-h-20 overflow-hidden'}>
              <MarkdownView source={trimmed} className="space-y-1 text-xs" />
            </div>
            {long ? (
              <button
                type="button"
                className="text-xs text-primary-text underline"
                onClick={() => setExpanded((v) => !v)}
              >
                {expanded ? 'Ringkas' : 'selengkapnya'}
              </button>
            ) : null}
          </>
        )}
      </div>
      {onEdit ? (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          color="secondary"
          className="size-7 shrink-0"
          disabled={disabled}
          onClick={onEdit}
          aria-label={editLabel}
        >
          <Pencil className="size-3.5" aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}
