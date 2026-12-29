import {
  hasNote,
  PASSFAIL_NO,
  PASSFAIL_YES,
  passfailLabels,
  QC_FORM_LIMITS,
  type QcAnswers,
  type QcFormField,
  qcNoteKey,
} from '@shared/qc-form';
import { cn } from 'cn';
import { Check, X } from 'lucide-react';
import { useRef } from 'react';
import { Select } from '@/components/select';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MarkdownView } from '@/modules/markdown/markdown-view';
import { WysiwygEditor } from '@/modules/markdown/wysiwyg-editor';
import { indentedKeys } from '../lib/fields';
import { AnswerMarkdown, plainBreaksToMarkdown } from './answer-markdown';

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
  /** Catatan isian Yes/No (Markdown; hanya bila `field.allowNote`). */
  note?: string | undefined;
  onNoteChange?: ((note: string) => void) | undefined;
  /** Isian di bawah sebuah section: diberi indentasi. */
  indented?: boolean;
}

/** Deskripsi isian (Markdown) dalam gaya teks bantuan. */
function Description({ source }: { source: string }) {
  if (source.trim() === '') return null;
  return (
    <MarkdownView
      source={source}
      className="text-xs text-muted-foreground [&_p]:my-0.5 [&_ul]:my-0.5 [&_ol]:my-0.5"
    />
  );
}

/** Jawaban "Teks panjang" (Markdown sejak 2026-12-25). Jawaban lama berupa teks polos dimuat dengan baris barunya utuh. */
function TextareaAnswer({
  id,
  value,
  disabled,
  required,
  onChange,
}: {
  id: string;
  value: string;
  disabled: boolean;
  required: boolean;
  onChange: (value: string) => void;
}) {
  // Hanya nilai awal yang dikonversi: nilai sesudahnya berasal dari editor sendiri dan harus kembali persis sama.
  const initial = useRef(value);
  if (disabled) {
    return (
      <div className="min-h-20 rounded-md border bg-muted/30 px-3 py-2">
        <AnswerMarkdown source={value} />
      </div>
    );
  }
  return (
    <WysiwygEditor
      id={id}
      labelledBy={`${id}-label`}
      mode="note"
      allowImages={false}
      required={required}
      value={value === initial.current ? plainBreaksToMarkdown(value) : value}
      onChange={onChange}
      maxLength={QC_FORM_LIMITS.textareaMax}
      editorClassName="min-h-20"
    />
  );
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
  note,
  onNoteChange,
  indented = false,
}: QcFieldInputProps) {
  if (field.type === 'section') {
    return (
      <div
        className="space-y-1 border-t pt-4 first:border-t-0 first:pt-0"
        data-field-key={field.key}
      >
        <h3 className="border-b pb-1 text-sm font-semibold">{field.label}</h3>
        <Description source={field.help} />
      </div>
    );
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
  const help = <Description source={field.help} />;
  const wrap = cn('space-y-1.5', indented && 'ml-3 border-l-2 border-muted pl-3');
  if (field.type === 'select') {
    // `Select` membawa label sendiri (tampak); label luar akan menggandakan nama aksesibelnya.
    return (
      <div className={wrap} data-field-key={field.key}>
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
    <div className={wrap} data-field-key={field.key}>
      <Label id={`${id}-label`} htmlFor={id} required={field.required}>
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
        <TextareaAnswer
          id={id}
          value={text}
          disabled={disabled}
          required={field.required}
          onChange={onChange}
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
        <>
          <fieldset id={id} className="m-0 flex min-w-0 gap-2 border-0 p-0">
            <legend className="sr-only">{field.label}</legend>
            <Button
              type="button"
              size="sm"
              color="success"
              variant={text === PASSFAIL_YES ? 'solid' : 'outline'}
              disabled={disabled}
              aria-pressed={text === PASSFAIL_YES}
              onClick={() => onChange(PASSFAIL_YES)}
            >
              <Check aria-hidden /> {passfailLabels(field).yes}
            </Button>
            <Button
              type="button"
              size="sm"
              color="destructive"
              variant={text === PASSFAIL_NO ? 'solid' : 'outline'}
              disabled={disabled}
              aria-pressed={text === PASSFAIL_NO}
              onClick={() => onChange(PASSFAIL_NO)}
            >
              <X aria-hidden /> {passfailLabels(field).no}
            </Button>
          </fieldset>
          {hasNote(field) ? (
            <div className="space-y-1.5 pt-1">
              <Label id={`${id}-note-label`}>{field.noteLabel?.trim() || 'Catatan'}</Label>
              {disabled ? (
                <div className="min-h-20 whitespace-pre-line rounded-md border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
                  {note ?? ''}
                </div>
              ) : (
                <WysiwygEditor
                  id={`${id}-note`}
                  labelledBy={`${id}-note-label`}
                  mode="note"
                  allowImages={false}
                  value={note ?? ''}
                  onChange={(markdown) => onNoteChange?.(markdown)}
                  maxLength={QC_FORM_LIMITS.noteMax}
                  editorClassName="min-h-20"
                />
              )}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

export interface QcFieldListProps {
  fields: readonly QcFormField[];
  answers: QcAnswers;
  /** Satu jawaban (atau catatan, kunci `<key>__note`) berubah. */
  onAnswer: (key: string, value: string | string[]) => void;
  disabled?: boolean;
  carriedKeys?: ReadonlySet<string>;
  idPrefix?: string;
}

/** Daftar isian terisi: indentasi di bawah section dan catatan Yes/No terhubung ke `answers[<key>__note]`. */
export function QcFieldList({
  fields,
  answers,
  onAnswer,
  disabled = false,
  carriedKeys,
  idPrefix,
}: QcFieldListProps) {
  const indented = indentedKeys(fields);
  return (
    <>
      {fields.map((field) => {
        const noteKey = qcNoteKey(field.key);
        const noteValue = answers[noteKey];
        return (
          <QcFieldInput
            key={field.key}
            field={field}
            value={answers[field.key]}
            disabled={disabled}
            carried={carriedKeys?.has(field.key) ?? false}
            indented={indented.has(field.key)}
            note={typeof noteValue === 'string' ? noteValue : ''}
            onChange={(value) => onAnswer(field.key, value)}
            onNoteChange={(value) => onAnswer(noteKey, value)}
            {...(idPrefix ? { idPrefix } : {})}
          />
        );
      })}
    </>
  );
}
