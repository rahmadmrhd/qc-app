import type { QcFieldType, QcFormField } from '@shared/qc-form';
import { cn } from 'cn';
import { ArrowDown, ArrowUp, Copy, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { fieldTypeLabel } from '../lib/fields';

export interface FieldListProps {
  fields: readonly QcFormField[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onDuplicate: (index: number) => void;
  onRemove: (index: number) => void;
  /** Jenis isian terakhir yang tidak boleh ditambah lagi (batas isian). */
  disabled?: boolean;
}

const displayLabel = (field: QcFormField, index: number) =>
  field.label.trim() === '' ? `(isian ${index + 1} belum diberi label)` : field.label;

/**
 * Daftar isian builder. Urutan diubah lewat tombol naik/turun (dapat diakses keyboard); tiap baris dapat dipilih untuk
 * disunting di panel properti, diduplikat, atau dihapus.
 */
export function FieldList({
  fields,
  selectedKey,
  onSelect,
  onMove,
  onDuplicate,
  onRemove,
  disabled = false,
}: FieldListProps) {
  if (fields.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">Belum ada isian. Tambahkan isian pertama.</p>
    );
  }
  return (
    <ol aria-label="Daftar isian" className="space-y-1.5">
      {fields.map((field, index) => {
        const name = displayLabel(field, index);
        const selected = field.key === selectedKey;
        return (
          <li
            key={field.key}
            className={cn(
              'flex items-center gap-1 rounded-lg border bg-card p-1.5',
              selected && 'border-primary ring-1 ring-primary',
              field.type === 'section' && 'bg-muted/50',
            )}
          >
            <button
              type="button"
              aria-pressed={selected}
              aria-label={`Pilih isian ${name}`}
              onClick={() => onSelect(field.key)}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm touch:min-h-11"
            >
              <span className="w-5 shrink-0 text-xs text-muted-foreground">{index + 1}</span>
              <span
                className={cn(
                  'min-w-0 flex-1 truncate',
                  field.type === 'section' && 'font-semibold',
                )}
              >
                {name}
                {field.required ? (
                  <span aria-hidden className="ml-0.5 text-destructive-text">
                    *
                  </span>
                ) : null}
              </span>
              <TypeBadge type={field.type} />
            </button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              color="secondary"
              aria-label={`Naikkan ${name}`}
              disabled={index === 0}
              onClick={() => onMove(index, -1)}
            >
              <ArrowUp aria-hidden />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              color="secondary"
              aria-label={`Turunkan ${name}`}
              disabled={index === fields.length - 1}
              onClick={() => onMove(index, 1)}
            >
              <ArrowDown aria-hidden />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              color="secondary"
              aria-label={`Duplikat ${name}`}
              disabled={disabled}
              onClick={() => onDuplicate(index)}
            >
              <Copy aria-hidden />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              color="destructive"
              aria-label={`Hapus ${name}`}
              onClick={() => onRemove(index)}
            >
              <Trash2 aria-hidden />
            </Button>
          </li>
        );
      })}
    </ol>
  );
}

function TypeBadge({ type }: { type: QcFieldType }) {
  return (
    <Badge color="secondary" variant="soft" className="shrink-0">
      {fieldTypeLabel(type)}
    </Badge>
  );
}
