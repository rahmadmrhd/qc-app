import type { {{dto}} } from '{{typesModule}}';
import { useState } from 'react';
import { toast } from 'sonner';
import { FormPage } from '@/components/page/form-page';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { useSave{{pascal}} } from '../queries';
import { to{{pascal}}FormDefaults } from '../schemas';
import { {{pascal}}Form } from './{{kebab}}-form';

export const {{constant}}_FORM_ID = '{{kebab}}-form';

export interface {{pascal}}FormPageProps {
  /** Kosong = form Tambah; berisi = form Ubah. */
  {{camel}}?: {{dto}} | undefined;
  /** Dipanggil (dan ditunggu) setelah simpan berhasil. */
  onDone: (id: string) => void | Promise<void>;
  onCancel: () => void;
}

export function {{pascal}}FormPage({ {{camel}}, onDone, onCancel }: {{pascal}}FormPageProps) {
  const save = useSave{{pascal}}();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string }>({});
  const [busy, setBusy] = useState(false);

  async function handleSubmit(values: { name: string }) {
    setSubmitError(null);
    setFieldErrors({});
    try {
      // Sesuaikan isi dengan `{{saveInput}}` di shared/contract.ts (PUT utuh; versi usang dicegah lewat expectedUpdatedAt
      // bila rute `{{apiGroup}}.save` memakai If-Match).
      const saved = await save.mutateAsync({
        ...({{camel}} ? { id: {{camel}}.id } : {}),
        name: values.name,
      });
      toast.success('{{Label}} disimpan');
      await onDone(saved.id);
    } catch (error) {
      const message = error instanceof ApiError ? error.fields?.name : undefined;
      if (message) setFieldErrors({ name: message });
      else setSubmitError(describeError(error));
    }
  }

  return (
    <FormPage
      formId={{{constant}}_FORM_ID}
      title={{{camel}} ? `Ubah {{label}}: ${{{camel}}.name}` : 'Tambah {{label}}'}
      onCancel={onCancel}
      submitting={busy}
      busyText="Menyimpan {{label}}…"
    >
      <{{pascal}}Form
        formId={{{constant}}_FORM_ID}
        defaultValues={to{{pascal}}FormDefaults({{camel}})}
        submitError={submitError}
        fieldErrors={fieldErrors}
        onSubmit={handleSubmit}
        onBusyChange={setBusy}
      />
    </FormPage>
  );
}
