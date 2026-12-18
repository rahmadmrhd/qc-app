import type { QcFormDto, SaveQcFormInput } from '@shared/contract';
import {
  QC_FORM_LIMITS,
  type QcFieldType,
  type QcFormField,
  validateQcFields,
} from '@shared/qc-form';
import { Plus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { FormPage } from '@/components/page/form-page';
import { FormSection } from '@/components/page/form-section';
import { FormTabs } from '@/components/page/form-tabs';
import { Select } from '@/components/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { isStaleSaveError, STALE_SAVE_MESSAGE } from '@/modules/sticker/lib/stale';
import {
  canAddField,
  duplicateField,
  FIELD_TYPE_OPTIONS,
  moveField,
  newField,
} from '../lib/fields';
import { useSaveQcForm } from '../queries';
import { QcFieldInput } from './field-input';
import { FieldList } from './field-list';
import { FieldProperties } from './field-properties';
import { type PickedTipe, TipeField } from './tipe-field';

export const QC_FORM_FORM_ID = 'qc-form-builder';
const NAME_MAX = 200;
const DESCRIPTION_MAX = 2000;

export interface QcFormPageProps {
  /** Ada = ubah form ini; kosong = form baru. */
  form?: QcFormDto | undefined;
  onDone: (id: string) => void | Promise<void>;
  onCancel: () => void;
}

const STATUS_OPTIONS = [
  { value: 'active', label: 'Aktif' },
  { value: 'inactive', label: 'Nonaktif' },
];

/**
 * Builder Form QC (`FormPage` bertab: Umum, Isian, Tipe, Pratinjau). Simpan ditahan bila nama kosong atau
 * `validateQcFields` gagal; tab bermasalah diberi titik merah. Versi usang (412) memakai `STALE_SAVE_MESSAGE`.
 */
export function QcFormPage({ form, onDone, onCancel }: QcFormPageProps) {
  const save = useSaveQcForm();
  const [name, setName] = useState(form?.name ?? '');
  const [description, setDescription] = useState(form?.description ?? '');
  const [status, setStatus] = useState<'active' | 'inactive'>(form?.status ?? 'active');
  const [fields, setFields] = useState<QcFormField[]>(() => form?.fields ?? []);
  const [tipes, setTipes] = useState<PickedTipe[]>(() =>
    (form?.items ?? []).map((item) => ({
      id: item.id,
      label: item.label,
      qcFormId: form?.id ?? '',
      qcFormName: form?.name ?? '',
    })),
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(form?.fields[0]?.key ?? null);
  const [newType, setNewType] = useState<QcFieldType>('text');
  const [tab, setTab] = useState('umum');
  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [serverNameError, setServerNameError] = useState<string | null>(null);

  const nameError = serverNameError ?? (name.trim() === '' ? 'Nama form wajib diisi' : null);
  const fieldsError = validateQcFields(fields);
  const selected = fields.find((field) => field.key === selectedKey) ?? null;

  function addField() {
    if (!canAddField(fields.length)) return;
    const created = newField(newType);
    setFields((current) => [...current, created]);
    setSelectedKey(created.key);
  }

  function removeField(index: number) {
    const next = fields.filter((_, i) => i !== index);
    setFields(next);
    if (fields[index]?.key === selectedKey) {
      setSelectedKey((next[index] ?? next[index - 1])?.key ?? null);
    }
  }

  function duplicate(index: number) {
    const source = fields[index];
    if (!source || !canAddField(fields.length)) return;
    const copy = duplicateField(source);
    const next = [...fields];
    next.splice(index + 1, 0, copy);
    setFields(next);
    setSelectedKey(copy.key);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    setServerError(null);
    setServerNameError(null);
    if (name.trim() === '') {
      setTab('umum');
      return;
    }
    if (fieldsError) {
      setTab('isian');
      return;
    }
    const input: SaveQcFormInput = {
      ...(form ? { id: form.id, expectedUpdatedAt: form.updatedAt } : {}),
      name: name.trim(),
      description: description.trim(),
      fields,
      itemIds: tipes.map((tipe) => tipe.id),
      status,
    };
    try {
      const saved = await save.mutateAsync(input);
      toast.success('Form QC disimpan');
      await onDone(saved.id);
    } catch (error) {
      if (isStaleSaveError(error)) {
        setServerError(STALE_SAVE_MESSAGE);
        return;
      }
      if (error instanceof ApiError && error.fields?.name) {
        setServerNameError(error.fields.name);
        setTab('umum');
        return;
      }
      setServerError(describeError(error));
    }
  }

  const showNameError = submitted || serverNameError !== null;
  const tabs = [
    {
      id: 'umum',
      label: 'Umum',
      hasError: showNameError && nameError !== null,
      content: (
        <FormSection columns={1}>
          <div className="space-y-1.5">
            <Label htmlFor="qcform-name" required>
              Nama form
            </Label>
            <Input
              id="qcform-name"
              value={name}
              maxLength={NAME_MAX}
              aria-required="true"
              aria-invalid={showNameError && nameError !== null ? true : undefined}
              onChange={(event) => {
                setName(event.target.value);
                setServerNameError(null);
              }}
            />
            {showNameError && nameError ? (
              <p role="alert" className="text-sm text-destructive-text">
                {nameError}
              </p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="qcform-description">Deskripsi</Label>
            <Textarea
              id="qcform-description"
              rows={3}
              value={description}
              maxLength={DESCRIPTION_MAX}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <Select
            id="qcform-status"
            label="Status"
            value={status}
            options={STATUS_OPTIONS}
            onValueChange={(next) => setStatus(next as 'active' | 'inactive')}
          />
        </FormSection>
      ),
    },
    {
      id: 'isian',
      label: 'Isian',
      hasError: submitted && fieldsError !== null,
      content: (
        <div className="space-y-3">
          {submitted && fieldsError ? (
            <Alert color="destructive">
              <AlertDescription>{fieldsError}</AlertDescription>
            </Alert>
          ) : null}
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="space-y-3">
              <FieldList
                fields={fields}
                selectedKey={selectedKey}
                onSelect={setSelectedKey}
                onMove={(index, delta) => setFields((current) => moveField(current, index, delta))}
                onDuplicate={duplicate}
                onRemove={removeField}
                disabled={!canAddField(fields.length)}
              />
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-44 flex-1">
                  <Select
                    id="qcform-new-type"
                    label="Jenis isian baru"
                    value={newType}
                    options={FIELD_TYPE_OPTIONS}
                    onValueChange={(next) => setNewType(next as QcFieldType)}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  color="primary"
                  disabled={!canAddField(fields.length)}
                  onClick={addField}
                >
                  <Plus aria-hidden /> Tambah isian
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {`${fields.length} dari ${QC_FORM_LIMITS.fieldsMax} isian`}
              </p>
            </div>
            <div className="rounded-lg border p-3">
              {selected ? (
                <FieldProperties
                  field={selected}
                  onChange={(next) =>
                    setFields((current) =>
                      current.map((field) => (field.key === next.key ? next : field)),
                    )
                  }
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Pilih satu isian untuk mengubah propertinya.
                </p>
              )}
            </div>
          </div>
        </div>
      ),
    },
    {
      id: 'tipe',
      label: 'Tipe',
      content: <TipeField selected={tipes} onChange={setTipes} formId={form?.id ?? ''} />,
    },
    {
      id: 'pratinjau',
      label: 'Pratinjau',
      content:
        fields.length === 0 ? (
          <p className="text-sm text-muted-foreground">Belum ada isian untuk dipratinjau.</p>
        ) : (
          <div className="space-y-4">
            {fields.map((field) => (
              <QcFieldInput
                key={field.key}
                field={field}
                value={undefined}
                onChange={() => undefined}
                disabled
                idPrefix="qcprev"
              />
            ))}
          </div>
        ),
    },
  ];

  return (
    <FormPage
      formId={QC_FORM_FORM_ID}
      title={form ? `Ubah Form QC: ${form.name}` : 'Tambah Form QC'}
      onCancel={onCancel}
      submitting={save.isPending}
      busyText="Menyimpan form…"
    >
      <form
        id={QC_FORM_FORM_ID}
        onSubmit={(event) => void handleSubmit(event)}
        noValidate
        className="space-y-4"
      >
        {serverError ? (
          <Alert color="destructive">
            <AlertDescription>{serverError}</AlertDescription>
          </Alert>
        ) : null}
        <FormTabs tabs={tabs} value={tab} onValueChange={setTab} />
      </form>
    </FormPage>
  );
}
