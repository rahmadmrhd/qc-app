import type { QcAnswers, QcFormField } from '@shared/qc-form';
import { useState } from 'react';
import { type DataColumn, DataTable } from '@/components/data-table';
import { Badge } from '@/components/ui/badge';
import { useIsMobile } from '@/hooks/use-mobile';
import { MarkdownView } from '@/modules/markdown/markdown-view';
import { fieldTypeLabel, indentedKeys } from '../lib/fields';
import { fieldOptionsText } from '../lib/version-diff';
import { QcFieldList } from './field-input';

function Help({ source }: { source: string }) {
  if (source.trim() === '') return null;
  return (
    <MarkdownView
      source={source}
      className="space-y-0.5 text-xs text-muted-foreground [&_p]:my-0.5"
    />
  );
}

function RequiredBadge({ field }: { field: QcFormField }) {
  return field.required ? (
    <Badge color="warning" variant="soft">
      Wajib
    </Badge>
  ) : (
    <Badge color="secondary" variant="soft">
      Opsional
    </Badge>
  );
}

/** Kolom desktop: teks dibungkus ke bawah (bukan digulir ke samping); isian di bawah section diberi indentasi. */
function fieldColumns(indented: ReadonlySet<string>): DataColumn<QcFormField>[] {
  return [
    {
      id: 'label',
      header: 'Isian',
      className: 'w-1/2 whitespace-normal break-words align-top',
      cell: (field) => (
        <div className={indented.has(field.key) ? 'ml-5 border-l-2 border-muted pl-3' : undefined}>
          <span className={field.type === 'section' ? 'font-semibold' : undefined}>
            {field.label}
          </span>
          <Help source={field.help} />
        </div>
      ),
    },
    {
      id: 'type',
      header: 'Jenis',
      className: 'align-top',
      cell: (field) => fieldTypeLabel(field.type),
    },
    {
      id: 'required',
      header: 'Wajib',
      className: 'align-top',
      cell: (field) => (field.type === 'section' ? null : <RequiredBadge field={field} />),
    },
    {
      id: 'options',
      header: 'Pilihan / satuan',
      className: 'whitespace-normal break-words align-top',
      cell: fieldOptionsText,
    },
  ];
}

/** Kartu ponsel: section menjadi judul, isian di bawahnya menjorok dengan garis; jenis dan wajib berupa lencana. */
function FieldCards({ fields }: { fields: readonly QcFormField[] }) {
  const indented = indentedKeys(fields);
  return (
    <ul aria-label="Isian form" className="space-y-2">
      {fields.map((field) =>
        field.type === 'section' ? (
          <li key={field.key} className="space-y-1 border-b pt-3 pb-1.5 first:pt-0">
            <p className="font-semibold">{field.label}</p>
            <Help source={field.help} />
          </li>
        ) : (
          <li
            key={field.key}
            className={indented.has(field.key) ? 'ml-2 border-l-2 pl-3' : undefined}
          >
            <div className="space-y-1.5 rounded-lg border bg-card p-3">
              <p className="break-words font-medium">{field.label}</p>
              <Help source={field.help} />
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge color="info" variant="soft">
                  {fieldTypeLabel(field.type)}
                </Badge>
                <RequiredBadge field={field} />
              </div>
              {fieldOptionsText(field) === '' ? null : (
                <p className="break-words text-sm text-muted-foreground">
                  {fieldOptionsText(field)}
                </p>
              )}
            </div>
          </li>
        ),
      )}
    </ul>
  );
}

/** Daftar isian Template Form QC di halaman detail: tabel di desktop, kartu di ponsel. */
export function FieldOverview({ fields }: { fields: readonly QcFormField[] }) {
  const phone = useIsMobile();
  if (phone && fields.length > 0) return <FieldCards fields={fields} />;
  return (
    <DataTable
      rows={fields}
      rowKey={(field) => field.key}
      columns={fieldColumns(indentedKeys(fields))}
      label="Isian form"
      fit="content"
      empty="Belum ada isian."
    />
  );
}

/** Tab Pratinjau: form persis seperti saat diisi. Isian dapat dicoba, tetapi tidak disimpan ke mana pun. */
export function FormPreview({ fields }: { fields: readonly QcFormField[] }) {
  const [answers, setAnswers] = useState<QcAnswers>({});
  if (fields.length === 0) return <p className="text-sm text-muted-foreground">Belum ada isian.</p>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Tampilan saat petugas mengisi form. Silakan dicoba; isian di sini tidak disimpan.
      </p>
      <div className="max-w-2xl space-y-4 rounded-xl border bg-card p-4">
        <QcFieldList
          fields={fields}
          answers={answers}
          idPrefix="qcf-preview"
          onAnswer={(key, value) => setAnswers((current) => ({ ...current, [key]: value }))}
        />
      </div>
    </div>
  );
}
