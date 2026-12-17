import type { ItemFilter, ItemFilterCond, ItemFilterField } from '@shared/item-match';
import { ITEM_FILTER_LIMITS } from '@shared/item-match';
import { Plus, Trash2 } from 'lucide-react';
import { Select } from '@/components/select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ITEM_FILTER_FIELD_OPTIONS } from '../lib/item-filter';

type Side = 'include' | 'exclude';

interface SectionProps {
  side: Side;
  title: string;
  hint: string;
  conds: readonly ItemFilterCond[];
  issues: Readonly<Record<string, string>>;
  disabled?: boolean;
  onChange: (conds: ItemFilterCond[]) => void;
}

/** Satu daftar kondisi (sertakan atau kecualikan): baris [medan][pola][hapus] dan tombol tambah. */
function ConditionSection({ side, title, hint, conds, issues, disabled, onChange }: SectionProps) {
  const full = conds.length >= ITEM_FILTER_LIMITS.condsMax;
  const update = (index: number, patch: Partial<ItemFilterCond>) =>
    onChange(conds.map((cond, at) => (at === index ? { ...cond, ...patch } : cond)));
  return (
    <div className="space-y-2" data-testid={`item-filter-${side}`}>
      <div>
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {conds.map((cond, index) => {
        const issue = issues[`${side}:${index}`];
        const rowKey = `${side}-${index}`;
        return (
          // Baris tak punya id sendiri; urutan daftar = identitas (tambah/hapus selalu di ujung atau lewat indeks).
          <div key={rowKey} className="space-y-1">
            <div className="flex items-start gap-2">
              <div className="w-36 shrink-0">
                <Select
                  id={`item-filter-${rowKey}-field`}
                  label={`Medan kondisi ${title} ${index + 1}`}
                  hideLabel
                  disabled={disabled}
                  options={ITEM_FILTER_FIELD_OPTIONS}
                  value={cond.field}
                  onValueChange={(value) => update(index, { field: value as ItemFilterField })}
                />
              </div>
              <Input
                aria-label={`Pola kondisi ${title} ${index + 1}`}
                aria-invalid={issue ? true : undefined}
                className="min-w-0 flex-1"
                disabled={disabled}
                maxLength={ITEM_FILTER_LIMITS.patternMax}
                placeholder="mis. U-POE*"
                value={cond.pattern}
                onChange={(event) => update(index, { pattern: event.target.value })}
              />
              <Button
                type="button"
                variant="ghost"
                color="secondary"
                size="icon"
                aria-label={`Hapus kondisi ${title} ${index + 1}`}
                disabled={disabled}
                onClick={() => onChange(conds.filter((_, at) => at !== index))}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
            {issue ? (
              <p role="alert" className="text-sm text-destructive-text">
                {issue}
              </p>
            ) : null}
          </div>
        );
      })}
      <Button
        type="button"
        variant="outline"
        color="secondary"
        size="sm"
        disabled={disabled || full}
        onClick={() => onChange([...conds, { field: 'model', pattern: '' }])}
      >
        <Plus aria-hidden />
        Tambah kondisi
      </Button>
      {full ? (
        <p className="text-xs text-muted-foreground">
          Maksimal {ITEM_FILTER_LIMITS.condsMax} kondisi.
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Tiap pola maksimal {ITEM_FILTER_LIMITS.wildcardMax} tanda *.
      </p>
    </div>
  );
}

export interface ItemFilterEditorProps {
  value: ItemFilter;
  onChange: (value: ItemFilter) => void;
  /** Galat per baris (`include:<n>` / `exclude:<n>`), mis. dari `filterIssues`. */
  issues: Readonly<Record<string, string>>;
  disabled?: boolean;
}

/**
 * Editor aturan tipe (keputusan pemilik 2026-12-13): dua daftar kondisi, "hanya tipe berikut" (include; kosong = semua
 * tipe) dan "kecualikan tipe berikut" (exclude; menang atas include). Pola memakai `*` sebagai wildcard; huruf
 * besar/kecil dan pemisah diabaikan.
 */
export function ItemFilterEditor({ value, onChange, issues, disabled }: ItemFilterEditorProps) {
  return (
    <div className="space-y-4">
      <ConditionSection
        side="include"
        title="Hanya tipe berikut"
        hint="Kosong = semua tipe. Pola memakai * sebagai wildcard; huruf besar/kecil dan tanda pemisah diabaikan (U-POE* cocok dengan U-POE+, POE* tidak)."
        conds={value.include}
        issues={issues}
        disabled={disabled}
        onChange={(include) => onChange({ ...value, include })}
      />
      <ConditionSection
        side="exclude"
        title="Kecualikan tipe berikut"
        hint="Tipe yang cocok dikecualikan walau lolos daftar di atas."
        conds={value.exclude}
        issues={issues}
        disabled={disabled}
        onChange={(exclude) => onChange({ ...value, exclude })}
      />
    </div>
  );
}
