import { INVALID_DATE_RANGE_MESSAGE } from '@shared/serials';
import { useChipDraft } from '@/components/page/filter-draft';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface DateRange {
  from: string | undefined;
  to: string | undefined;
}

/** Dua kolom tanggal; di dalam chip ditahan sebagai SATU draf dan diterapkan sekali saat chip menutup. */
export function DateRangeFields({
  idPrefix,
  fromLabel,
  toLabel,
  from,
  to,
  onCommit,
}: {
  idPrefix: string;
  fromLabel: string;
  toLabel: string;
  from: string | undefined;
  to: string | undefined;
  onCommit: (range: DateRange) => void;
}) {
  const [range, setRange] = useChipDraft<DateRange>(
    { from: from || undefined, to: to || undefined },
    onCommit,
  );
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-from`} className="text-xs text-muted-foreground">
          {fromLabel}
        </Label>
        <Input
          id={`${idPrefix}-from`}
          type="date"
          value={range.from ?? ''}
          onChange={(event) => setRange({ ...range, from: event.target.value || undefined })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-to`} className="text-xs text-muted-foreground">
          {toLabel}
        </Label>
        <Input
          id={`${idPrefix}-to`}
          type="date"
          value={range.to ?? ''}
          onChange={(event) => setRange({ ...range, to: event.target.value || undefined })}
        />
      </div>
      {range.from && range.to && range.from > range.to ? (
        <p role="alert" className="text-xs text-destructive-text">
          {INVALID_DATE_RANGE_MESSAGE}
        </p>
      ) : null}
    </div>
  );
}
