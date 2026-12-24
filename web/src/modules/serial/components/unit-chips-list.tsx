import { X } from 'lucide-react';
import { serialLabel } from '../lib/labels';

export interface UnitChipEntry {
  serialId: string;
  serial: string;
  serial2?: string | null;
  itemLabel: string;
}

export interface UnitChipsListProps {
  units: readonly UnitChipEntry[];
  onRemove?: (serialId: string) => void;
  minRemaining?: number;
  disabled?: boolean;
}

/**
 * Daftar chip `Tipe · Serial` (keputusan pemilik: semua dialog QC massal dan dialog Keluarkan unit wajib menampilkan chip
 * dengan tombol `×` agar pelaku tahu persis unit mana yang ditindak dan bisa melepas satuan sebelum kirim).
 */
export function UnitChipsList({
  units,
  onRemove,
  minRemaining = 1,
  disabled = false,
}: UnitChipsListProps) {
  const canRemove = Boolean(onRemove) && units.length > minRemaining && !disabled;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Unit terpilih">
      {units.map((unit) => (
        <li
          key={unit.serialId}
          className="inline-flex max-w-full items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1 text-xs"
        >
          <span className="truncate text-muted-foreground">{unit.itemLabel || 'Unit'}</span>
          <span aria-hidden="true" className="text-muted-foreground/60">
            ·
          </span>
          <span className="font-mono font-semibold text-foreground">{serialLabel(unit)}</span>
          {canRemove ? (
            <button
              type="button"
              onClick={() => onRemove?.(unit.serialId)}
              aria-label={`Lepas ${serialLabel(unit)}`}
              className="ml-0.5 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
