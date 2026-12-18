import type { QcFormField } from '@shared/qc-form';
import { Check, X } from 'lucide-react';
import { Select } from '@/components/select';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

export type QcFieldValue = string | string[] | undefined;

export interface QcFieldInputProps {
  field: QcFormField;
  /** Jawaban saat ini: teks, atau daftar pilihan untuk `multi`. */
  value: QcFieldValue;
  onChange: (value: string | string[]) => void;
  disabled?: boolean;
  /** Nilai ini terbawa dari pengecekan sebelumnya (cek ulang): tampil dengan penanda kecil. */
  carried?: boolean;
  /** Awalan id elemen (beberapa form dapat tampil bersamaan). */
  idPrefix?: string;
}

/**
 * Satu isian form QC menurut jenisnya. Dipakai builder (pratinjau), dialog Catat Serial, dan cek ulang. Jenis `section`
 * hanya judul. Komponen terkontrol: pemilik memegang nilai dan memvalidasinya (`validateQcAnswers`).
 */
export function QcFieldInput({
  field,
  value,
  onChange,
  disabled = false,
  carried = false,
  idPrefix = 'qcf',
}: QcFieldInputProps) {
  if (field.type === 'section') {
    return <h3 className="border-b pb-1 pt-3 text-sm font-semibold">{field.label}</h3>;
  }
  const id = `${idPrefix}-${field.key}`;
  const text = typeof value === 'string' ? value : '';
  const list = Array.isArray(value) ? value : [];
  const hasValue = text !== '' || list.length > 0;
  const carriedHint =
    carried && hasValue ? (
      <span className="ml-2 rounded-sm bg-info-text/15 px-1.5 py-0.5 text-[11px] font-normal text-info-text">
        dari cek terakhir
      </span>
    ) : null;
  const help = field.help ? <p className="text-xs text-muted-foreground">{field.help}</p> : null;
  if (field.type === 'select') {
    // `Select` membawa label sendiri (tampak); label luar akan menggandakan nama aksesibelnya.
    return (
      <div className="space-y-1.5" data-field-key={field.key}>
        <Select
          id={id}
          label={field.label}
          value={text}
          disabled={disabled}
          required={field.required}
          placeholder="Pilih…"
          clearable={!field.required}
          options={field.options.map((option) => ({ value: option, label: option }))}
          onValueChange={onChange}
        />
        {carriedHint}
        {help}
      </div>
    );
  }
  return (
    <div className="space-y-1.5" data-field-key={field.key}>
      <Label htmlFor={id} required={field.required}>
        {field.label}
        {carriedHint}
      </Label>
      {help}
      {field.type === 'text' ? (
        <Input
          id={id}
          value={text}
          disabled={disabled}
          aria-required={field.required || undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : null}
      {field.type === 'textarea' ? (
        <Textarea
          id={id}
          rows={3}
          value={text}
          disabled={disabled}
          aria-required={field.required || undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : null}
      {field.type === 'number' ? (
        <div className="flex items-center gap-2">
          <Input
            id={id}
            inputMode="decimal"
            className="max-w-40"
            value={text}
            disabled={disabled}
            aria-required={field.required || undefined}
            onChange={(event) => onChange(event.target.value.replace(/[^0-9.-]/g, ''))}
          />
          {field.unit ? <span className="text-sm text-muted-foreground">{field.unit}</span> : null}
        </div>
      ) : null}
      {field.type === 'date' ? (
        <Input
          id={id}
          type="date"
          className="max-w-44"
          value={text}
          disabled={disabled}
          aria-required={field.required || undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : null}
      {field.type === 'multi' ? (
        <fieldset id={id} className="m-0 grid min-w-0 gap-2 border-0 p-0 sm:grid-cols-2">
          <legend className="sr-only">{field.label}</legend>
          {field.options.map((option, index) => (
            <div key={option} className="flex items-center gap-2 text-sm">
              <Checkbox
                id={`${id}-${index}`}
                checked={list.includes(option)}
                disabled={disabled}
                onCheckedChange={(on) =>
                  onChange(
                    on === true
                      ? [...list.filter((x) => x !== option), option]
                      : list.filter((x) => x !== option),
                  )
                }
              />
              <Label htmlFor={`${id}-${index}`} className="font-normal">
                {option}
              </Label>
            </div>
          ))}
        </fieldset>
      ) : null}
      {field.type === 'passfail' ? (
        <fieldset id={id} className="m-0 flex min-w-0 gap-2 border-0 p-0">
          <legend className="sr-only">{field.label}</legend>
          <Button
            type="button"
            size="sm"
            color="success"
            variant={text === 'Lulus' ? 'solid' : 'outline'}
            disabled={disabled}
            aria-pressed={text === 'Lulus'}
            onClick={() => onChange('Lulus')}
          >
            <Check aria-hidden /> Lulus
          </Button>
          <Button
            type="button"
            size="sm"
            color="destructive"
            variant={text === 'Gagal' ? 'solid' : 'outline'}
            disabled={disabled}
            aria-pressed={text === 'Gagal'}
            onClick={() => onChange('Gagal')}
          >
            <X aria-hidden /> Gagal
          </Button>
        </fieldset>
      ) : null}
    </div>
  );
}
