import type { ItemStickerMarkDto, StickerDto, StickerTypeDto } from '@shared/contract';
import { INSTRUCTION_LIMITS } from '@shared/stickers';
import { Plus, Trash2 } from 'lucide-react';
import { useId, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isInactiveTarget } from '../lib/sticker-instructions';
import type { ItemFormInput } from '../schemas';
import { StickerTargetField } from './mark-row';

type Need = ItemFormInput['stickerNeeds'][number];

const NEED_ERROR = /^Stiker tanpa foto (\d+): (.+)$/;
const EMPTY_TARGET: ItemStickerMarkDto['target'] = { kind: 'sticker', stickerId: '' };

export interface StickerNeedsFieldProps {
  value: ItemFormInput['stickerNeeds'];
  onChange: (needs: ItemFormInput['stickerNeeds']) => void;
  stickers: readonly StickerDto[];
  types: readonly StickerTypeDto[];
  /** Sama dengan penanda foto: dialog tambah stiker milik pemanggil (di luar `<form>`). */
  onCreateSticker?: (onCreated: (sticker: StickerDto) => void) => void;
  errors?: readonly string[];
}

/** Stiker yang dibutuhkan item tetapi belum difoto: daftar sasaran (jenis atau stiker) dengan catatan. */
export function StickerNeedsField({
  value,
  onChange,
  stickers,
  types,
  onCreateSticker,
  errors = [],
}: StickerNeedsFieldProps) {
  const id = useId();
  // Nilai terbaru: callback "stiker baru dibuat" berjalan belakangan.
  const valueRef = useRef(value);
  valueRef.current = value;
  const commit = (next: Need[]) => {
    valueRef.current = next;
    onChange(next);
  };
  /** Baris dikenali lewat identitas objeknya: nomornya dapat bergeser selama dialog terbuka. */
  const replace = (row: Need, next: Need) =>
    commit(valueRef.current.map((need) => (need === row ? next : need)));

  const rowErrors = new Map<number, string[]>();
  const general: string[] = [];
  for (const message of new Set(errors)) {
    const match = NEED_ERROR.exec(message);
    if (!match) general.push(message);
    else {
      const index = Number(match[1]) - 1;
      rowErrors.set(index, [...(rowErrors.get(index) ?? []), match[2] as string]);
    }
  }

  return (
    <div className="min-w-0 space-y-2">
      {value.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada stiker tanpa foto.</p>
      ) : null}
      {value.map((need, index) => {
        const number = index + 1;
        const problem = rowErrors.get(index)?.join('. ');
        return (
          <fieldset
            // biome-ignore lint/suspicious/noArrayIndexKey: entri tak punya id; nomor = urutan
            key={index}
            aria-label={`Stiker tanpa foto ${number}`}
            className="m-0 min-w-0 space-y-2 rounded-lg border p-2"
          >
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <StickerTargetField
                  id={`${id}-${index}`}
                  target={need.target}
                  stickerOptions={stickers}
                  typeOptions={types}
                  onChange={(target) => replace(need, { ...need, target })}
                  {...(onCreateSticker
                    ? {
                        onCreateSticker: () =>
                          onCreateSticker((sticker) =>
                            replace(need, {
                              ...need,
                              target: { kind: 'sticker', stickerId: sticker.id },
                            }),
                          ),
                      }
                    : {})}
                />
              </div>
              <Button
                type="button"
                variant="ghost"
                color="primary"
                size="icon"
                className="shrink-0"
                aria-label={`Hapus stiker tanpa foto ${number}`}
                onClick={() => commit(valueRef.current.filter((entry) => entry !== need))}
              >
                <Trash2 />
              </Button>
            </div>
            <Input
              aria-label={`Catatan stiker tanpa foto ${number}`}
              placeholder="Catatan (opsional), mis. di bawah unit"
              value={need.note}
              onChange={(event) => replace(need, { ...need, note: event.target.value })}
            />
            {isInactiveTarget(need.target, stickers, types) ? (
              <p role="status" className="text-sm text-warning-text">
                Sasaran nonaktif: simpan akan ditolak bila baru bagi item. Pilih yang lain.
              </p>
            ) : null}
            {problem ? (
              <p role="alert" className="text-sm text-destructive-text">
                {problem}
              </p>
            ) : null}
          </fieldset>
        );
      })}
      <Button
        type="button"
        variant="outline"
        color="primary"
        size="sm"
        disabled={value.length >= INSTRUCTION_LIMITS.needs}
        onClick={() => commit([...valueRef.current, { target: { ...EMPTY_TARGET }, note: '' }])}
      >
        <Plus />
        Tambah stiker tanpa foto
      </Button>
      {general.map((message) => (
        <p key={message} role="alert" className="text-sm text-destructive-text">
          {message}
        </p>
      ))}
    </div>
  );
}
