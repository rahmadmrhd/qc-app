import { QC_FORM_LIMITS, type QcFieldType, type QcFormField } from '@shared/qc-form';
import { Copy, Plus, Trash2, X } from 'lucide-react';
import { Select } from '@/components/select';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { WysiwygEditor } from '@/modules/markdown/wysiwyg-editor';
import { changeFieldType, FIELD_TYPE_OPTIONS, hasOptions } from '../lib/fields';

export interface FieldEditorProps {
  field: QcFormField;
  onChange: (next: QcFormField) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  canDuplicate: boolean;
}

/** Editor inline satu isian (kartu aktif builder): label, jenis, deskripsi, opsi, Yes/No, wajib, duplikat, hapus. */
export function FieldEditor({
  field,
  onChange,
  onDuplicate,
  onRemove,
  canDuplicate,
}: FieldEditorProps) {
  const isSection = field.type === 'section';
  const sid = (name: string) => `qcfield-${name}-${field.key}`;
  const patch = (next: Partial<QcFormField>) => onChange({ ...field, ...next });
  const setOption = (index: number, value: string) =>
    patch({ options: field.options.map((option, i) => (i === index ? value : option)) });
  return (
    <section className="space-y-4" aria-label="Properti isian">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
        <div className="space-y-1.5">
          <Label htmlFor={sid('label')} required>
            {isSection ? 'Judul section' : 'Label'}
          </Label>
          <Input
            id={sid('label')}
            value={field.label}
            maxLength={QC_FORM_LIMITS.labelMax}
            aria-required="true"
            onChange={(event) => patch({ label: event.target.value })}
          />
        </div>
        <Select
          id={sid('type')}
          label="Jenis isian"
          value={field.type}
          options={FIELD_TYPE_OPTIONS}
          onValueChange={(next) => onChange(changeFieldType(field, next as QcFieldType))}
        />
      </div>
      <div className="space-y-1.5">
        <Label id={sid('desc-label')}>Deskripsi</Label>
        <WysiwygEditor
          id={sid('desc')}
          labelledBy={sid('desc-label')}
          mode="note"
          allowImages={false}
          value={field.help}
          onChange={(markdown) => patch({ help: markdown })}
          maxLength={QC_FORM_LIMITS.helpMax}
          editorClassName="min-h-16"
        />
      </div>
      {field.type === 'number' ? (
        <div className="space-y-1.5">
          <Label htmlFor={sid('unit')}>Satuan</Label>
          <Input
            id={sid('unit')}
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
      {field.type === 'passfail' ? (
        <fieldset className="space-y-3 rounded-md border p-3">
          <legend className="px-1 text-sm font-medium">Yes/No</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={sid('yes')}>Label Yes</Label>
              <Input
                id={sid('yes')}
                value={field.yesLabel ?? ''}
                placeholder="Lulus"
                maxLength={QC_FORM_LIMITS.labelMax}
                onChange={(event) => patch({ yesLabel: event.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={sid('no')}>Label No</Label>
              <Input
                id={sid('no')}
                value={field.noLabel ?? ''}
                placeholder="Gagal"
                maxLength={QC_FORM_LIMITS.labelMax}
                onChange={(event) => patch({ noLabel: event.target.value })}
              />
            </div>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <Checkbox
              id={sid('allownote')}
              checked={field.allowNote === true}
              onCheckedChange={(on) =>
                patch({ allowNote: on === true, ...(on === true ? {} : { noteLabel: '' }) })
              }
            />
            <Label htmlFor={sid('allownote')} className="font-normal">
              Sediakan catatan
            </Label>
          </div>
          {field.allowNote === true ? (
            <div className="space-y-1.5">
              <Label htmlFor={sid('notelabel')}>Label catatan</Label>
              <Input
                id={sid('notelabel')}
                className="max-w-sm"
                value={field.noteLabel ?? ''}
                placeholder="Catatan"
                maxLength={QC_FORM_LIMITS.labelMax}
                onChange={(event) => patch({ noteLabel: event.target.value })}
              />
            </div>
          ) : null}
        </fieldset>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        {isSection ? (
          <span />
        ) : (
          <div className="flex items-center gap-2 text-sm">
            <Checkbox
              id={sid('required')}
              checked={field.required}
              onCheckedChange={(on) => patch({ required: on === true })}
            />
            <Label htmlFor={sid('required')} className="font-normal">
              Wajib diisi
            </Label>
          </div>
        )}
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            color="secondary"
            aria-label={`Duplikat ${field.label.trim() || 'isian'}`}
            disabled={!canDuplicate}
            onClick={onDuplicate}
          >
            <Copy aria-hidden />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            color="destructive"
            aria-label={`Hapus ${field.label.trim() || 'isian'}`}
            onClick={onRemove}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      </div>
    </section>
  );
}
