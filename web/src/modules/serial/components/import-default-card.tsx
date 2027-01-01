import { SERIAL_LIMITS } from '@shared/serials';
import { Select } from '@/components/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { TOO_MANY_STICKERS_MESSAGE } from '../lib/import-save';
import type { PickedItem } from './import-type-card';
import { RecheckBuField } from './recheck-bu-field';
import { SerialItemPicker } from './serial-item-picker';
import { SerialLocationField } from './serial-location-field';
import { defaultStickerChoice, StickerChecklist, useApplicableStickers } from './sticker-checklist';

function ItemStickers({
  item,
  buId,
  chosen,
  onChange,
  disabled,
}: {
  item: PickedItem;
  buId: string;
  chosen: Map<string, number> | undefined;
  onChange: (next: Map<string, number>) => void;
  disabled: boolean;
}) {
  const applicable = useApplicableStickers(item.itemId, buId);
  return (
    <fieldset disabled={disabled} className="space-y-1">
      <p className="text-sm font-medium">{item.itemLabel}</p>
      <StickerChecklist
        idPrefix={`import-${item.itemId}`}
        state={applicable.state}
        options={applicable.options}
        chosen={chosen ?? defaultStickerChoice(applicable.options)}
        onChange={onChange}
      />
      {(chosen?.size ?? applicable.options.length) > SERIAL_LIMITS.picksMax ? (
        <p role="alert" className="text-sm text-destructive-text">
          {TOO_MANY_STICKERS_MESSAGE}
        </p>
      ) : null}
    </fieldset>
  );
}

/** Kartu "Data default" di langkah 2 impor, termasuk pilihan stiker per Tipe. */
export function ImportDefaultCard(props: {
  locked: boolean;
  choices: Parameters<typeof RecheckBuField>[0]['choices'];
  bu: Parameters<typeof RecheckBuField>[0]['value'];
  onBu: Parameters<typeof RecheckBuField>[0]['onChange'];
  location: { id: string; label: string };
  onLocation: (next: { id: string; label: string }) => void;
  fallback: PickedItem;
  onFallback: (next: PickedItem) => void;
  note: string;
  onNote: (next: string) => void;
  sample: boolean;
  onSample: (next: boolean) => void;
  stickerMode: 'none' | 'apply';
  onStickerMode: (next: 'none' | 'apply') => void;
  /** Tipe yang stikernya bisa dipilih; kosong = tidak ditampilkan. */
  stickerItems: readonly PickedItem[];
  stickerChoice: Record<string, Map<string, number>>;
  onStickerChoice: (itemId: string, next: Map<string, number>) => void;
}) {
  const { locked, bu, location, fallback, note, sample, stickerMode } = props;
  return (
    <section aria-label="Data default" className="rounded-lg border bg-card">
      <header className="border-b px-3 py-2.5">
        <h2 className="text-sm font-semibold">Data default</h2>
      </header>
      <div className="grid gap-4 p-3 md:grid-cols-2">
        <RecheckBuField
          id="serial-import-bu"
          label="Business Unit"
          required
          choices={props.choices}
          value={bu}
          onChange={(value) => {
            if (!locked) props.onBu(value);
          }}
        />
        <SerialLocationField
          id="serial-import-location"
          label="Lokasi"
          required
          disabled={locked}
          value={location.id}
          valueLabel={location.label}
          onChange={(id, label) => props.onLocation({ id, label })}
        />
        <SerialItemPicker
          id="serial-import-item"
          label="Tipe (baris tanpa tipe di berkas)"
          disabled={locked}
          value={fallback}
          onChange={(value) => props.onFallback(value ?? { itemId: '', itemLabel: '' })}
        />
        <div className="space-y-1">
          <Label htmlFor="serial-import-note">Catatan (baris tanpa catatan)</Label>
          <Input
            id="serial-import-note"
            value={note}
            maxLength={SERIAL_LIMITS.noteMax}
            disabled={locked}
            onChange={(event) => props.onNote(event.target.value)}
          />
        </div>
        <Label className="flex items-center gap-2">
          <Checkbox
            checked={sample}
            disabled={locked}
            onCheckedChange={(value) => props.onSample(value === true)}
          />
          Sample (bila tak ada kolom Sample)
        </Label>
        <Select
          id="serial-import-stickers"
          label="Stiker"
          value={stickerMode}
          disabled={locked}
          options={[
            { value: 'none', label: 'Tanpa stiker (stok tidak dipotong)' },
            { value: 'apply', label: 'Tempel stiker (stok dipotong)' },
          ]}
          onValueChange={(value) => props.onStickerMode(value as 'none' | 'apply')}
        />
        {props.stickerItems.length > 0 ? (
          <div className="space-y-3 md:col-span-2">
            <h3 className="text-sm font-semibold">Stiker per Tipe</h3>
            {props.stickerItems.map((item) => (
              <ItemStickers
                key={item.itemId}
                item={item}
                buId={bu.buId}
                disabled={locked}
                chosen={props.stickerChoice[item.itemId]}
                onChange={(value) => props.onStickerChoice(item.itemId, value)}
              />
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
