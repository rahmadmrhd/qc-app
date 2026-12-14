import { normalizeSerial, SERIAL_LIMITS, serialProblem } from '@shared/serials';
import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export interface PairSerialValue {
  serial: string;
  serial2: string;
}

export interface PairSerialFieldProps {
  serial: string;
  serial2: string;
  /**
   * Nilai baru (ternormalisasi) setelah satu slot diisi dan field ditinggalkan. Mengembalikan pesan galat bila ditolak
   * (mis. ganda di tabel): nilai lama dikembalikan dan pesan tampil di bawah field.
   */
  onChange(next: PairSerialValue): string | null | undefined;
  readOnly?: boolean;
  disabled?: boolean;
  /** SN 1 tak dapat diubah (serial dari perangkat Country Lock); SN 2 tetap bisa diisi. */
  lockedFirst?: boolean;
  /** Slot yang berikutnya diisi scan (disorot). */
  activeSlot?: 1 | 2;
  /** Nama dasar aksesibel (mis. nomor baris); kosong = memakai nomor serial. */
  label?: string;
  className?: string;
}

const PROBLEM_TEXT = 'Serial tidak sah';

/**
 * Dua nomor serial satu unit berpasangan berjejer di SATU sel (SN 1 dan SN 2). Slot 2 boleh kosong: ia tampil sebagai
 * "menunggu scan" sampai diisi lewat scan atau ketikan. Nomor dinormalisasi saat field ditinggalkan; kedua nomor dalam
 * satu unit tidak boleh sama.
 */
export function PairSerialField({
  serial,
  serial2,
  onChange,
  readOnly = false,
  disabled = false,
  lockedFirst = false,
  activeSlot,
  label,
  className,
}: PairSerialFieldProps) {
  const name = label ?? serial;
  return (
    <div className={cn('flex gap-1', className)} data-slot="pair-serial-field">
      <Slot
        slot={1}
        name={name}
        value={serial}
        readOnly={readOnly || lockedFirst}
        disabled={disabled}
        active={activeSlot === 1}
        onCommit={(value) => onChange({ serial: value, serial2 })}
        other={serial2}
      />
      <Slot
        slot={2}
        name={name}
        value={serial2}
        readOnly={readOnly}
        disabled={disabled}
        active={activeSlot === 2}
        onCommit={(value) => onChange({ serial, serial2: value })}
        other={serial}
      />
    </div>
  );
}

interface SlotProps {
  slot: 1 | 2;
  name: string;
  value: string;
  other: string;
  readOnly: boolean;
  disabled: boolean;
  active: boolean;
  onCommit(value: string): string | null | undefined;
}

function Slot({ slot, name, value, other, readOnly, disabled, active, onCommit }: SlotProps) {
  const [text, setText] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setText(value);
  }
  function commit() {
    const normalized = normalizeSerial(text);
    if (normalized === value) {
      setText(value);
      setError(null);
      return;
    }
    // Slot 2 boleh dikosongkan oleh pemanggil (mis. cadangan); slot 1 tidak.
    const problem = normalized === '' && slot === 2 ? null : serialProblem(normalized);
    const message =
      problem === 'empty'
        ? 'Serial tidak boleh kosong'
        : problem !== null
          ? PROBLEM_TEXT
          : normalized !== '' && normalized === other
            ? 'Kedua serial dalam satu unit tidak boleh sama'
            : (onCommit(normalized) ?? null);
    if (message !== null) {
      setError(message);
      setText(value);
      return;
    }
    setError(null);
    setText(normalized);
  }
  const mini = `SN ${slot}`;
  return (
    <div className="min-w-0 flex-1">
      <p className="mb-px text-[10px] text-muted-foreground">{mini}</p>
      {readOnly ? (
        <span
          className={cn(
            'block h-8 w-full min-w-20 max-w-32 truncate px-2 font-mono text-sm leading-8',
            value === '' && 'text-muted-foreground',
          )}
          title={value === '' ? 'menunggu scan' : value}
        >
          {value === '' ? 'menunggu scan' : value}
        </span>
      ) : (
        <Input
          aria-label={`${mini} ${name}`}
          aria-invalid={error ? true : undefined}
          placeholder={slot === 2 ? 'menunggu scan' : ''}
          className={cn(
            'h-8 w-full min-w-20 max-w-32 font-mono',
            value === '' && 'border-dashed border-warning-text/60 bg-warning/10',
            active && 'ring-2 ring-primary/40',
          )}
          value={text}
          disabled={disabled}
          maxLength={SERIAL_LIMITS.serialMax * 4}
          onChange={(event) => setText(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      )}
      {error ? (
        <p role="alert" className="mt-0.5 text-xs text-destructive-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}
