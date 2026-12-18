import { QC_FORM_LIMITS, type QcFieldType, type QcFormField } from '@shared/qc-form';
import { Plus, X } from 'lucide-react';
import { Select } from '@/components/select';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { changeFieldType, FIELD_TYPE_OPTIONS, hasOptions } from '../lib/fields';

export interface FieldPropertiesProps {
  field: QcFormField;
  onChange: (next: QcFormField) => void;
}

/** Panel properti satu isian: label, jenis, wajib, bantuan, satuan (angka), dan pilihan (tunggal/ganda). */
export function FieldProperties({ field, onChange }: FieldPropertiesProps) {
  const isSection = field.type === 'section';
  const patch = (next: Partial<QcFormField>) => onChange({ ...field, ...next });
  const setOption = (index: number, value: string) =>
    patch({ options: field.options.map((option, i) => (i === index ? value : option)) });
  return (
    <section className="space-y-4" aria-label="Properti isian">
      <div className="space-y-1.5">
        <Label htmlFor="qcfield-label" required>
          {isSection ? 'Judul seksi' : 'Label'}
        </Label>
        <Input
          id="qcfield-label"
          value={field.label}
          maxLength={QC_FORM_LIMITS.labelMax}
          aria-required="true"
          onChange={(event) => patch({ label: event.target.value })}
        />
      </div>
      <Select
        id="qcfield-type"
        label="Jenis isian"
        value={field.type}
        options={FIELD_TYPE_OPTIONS}
        onValueChange={(next) => onChange(changeFieldType(field, next as QcFieldType))}
      />
      {isSection ? null : (
        <>
          <div className="flex items-center gap-2 text-sm">
            <Checkbox
              id="qcfield-required"
              checked={field.required}
              onCheckedChange={(on) => patch({ required: on === true })}
            />
            <Label htmlFor="qcfield-required" className="font-normal">
              Wajib diisi
            </Label>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="qcfield-help">Teks bantuan</Label>
            <Input
              id="qcfield-help"
              value={field.help}
              maxLength={QC_FORM_LIMITS.helpMax}
              onChange={(event) => patch({ help: event.target.value })}
            />
          </div>
        </>
      )}
      {field.type === 'number' ? (
        <div className="space-y-1.5">
          <Label htmlFor="qcfield-unit">Satuan</Label>
          <Input
            id="qcfield-unit"
            className="max-w-40"
            value={field.unit}
            maxLength={30}
            placeholder="mis. V, mm, °C"
            onChange={(event) => patch({ unit: event.target.value })}
          />
        </div>
      ) : null}
      {hasOptions(field.type) ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Pilihan</legend>
          {field.options.map((option, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: pilihan disunting di tempat; indeks = identitas barisnya
            <div key={index} className="flex items-center gap-1.5">
              <Input
                aria-label={`Pilihan ${index + 1}`}
                value={option}
                maxLength={QC_FORM_LIMITS.labelMax}
                onChange={(event) => setOption(index, event.target.value)}
              />
              <Button
                type="button"
                size="icon"
                variant="ghost"
                color="destructive"
                aria-label={`Hapus pilihan ${index + 1}`}
                disabled={field.options.length <= 1}
                onClick={() => patch({ options: field.options.filter((_, i) => i !== index) })}
              >
                <X aria-hidden />
              </Button>
            </div>
          ))}
          <Button
            type="button"
            size="sm"
            variant="outline"
            color="primary"
            disabled={field.options.length >= QC_FORM_LIMITS.optionsMax}
            onClick={() =>
              patch({ options: [...field.options, `Pilihan ${field.options.length + 1}`] })
            }
          >
            <Plus aria-hidden /> Tambah pilihan
          </Button>
        </fieldset>
      ) : null}
    </section>
  );
}
