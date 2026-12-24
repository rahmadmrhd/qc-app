import type { QcFormDto } from '@shared/contract';
import { useState } from 'react';
import { FormPage } from '@/components/page/form-page';
import { QcFormEditor } from './qc-form-editor';

export const QC_FORM_FORM_ID = 'qc-form-builder';

export interface QcFormPageProps {
  /** Ada = ubah template ini; kosong = template baru. */
  form?: QcFormDto | undefined;
  onDone: (id: string) => void | Promise<void>;
  onCancel: () => void;
}

/** Builder Template Form QC sebagai halaman penuh (`FormPage` bertab: Umum, Isian, Pratinjau). */
export function QcFormPage({ form, onDone, onCancel }: QcFormPageProps) {
  const [submitting, setSubmitting] = useState(false);
  return (
    <FormPage
      formId={QC_FORM_FORM_ID}
      title={form ? `Ubah Template Form QC: ${form.name}` : 'Tambah Template Form QC'}
      onCancel={onCancel}
      submitting={submitting}
      busyText="Menyimpan template…"
    >
      <QcFormEditor
        form={form}
        formId={QC_FORM_FORM_ID}
        onSaved={(saved) => onDone(saved.id)}
        onSubmittingChange={setSubmitting}
      />
    </FormPage>
  );
}
