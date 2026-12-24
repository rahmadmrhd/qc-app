import type { QcFormDto, SaveQcFormInput } from '@shared/contract';
import { type QcFormField, validateQcFields } from '@shared/qc-form';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { FormSection } from '@/components/page/form-section';
import { FormTabs } from '@/components/page/form-tabs';
import { Select } from '@/components/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { itemLinkAccess } from '@/lib/link-access';
import { meQueryOptions } from '@/modules/auth/queries';
import { ItemFormDialog } from '@/modules/item/components/item-form-dialog';
import { isStaleSaveError, STALE_SAVE_MESSAGE } from '@/modules/sticker/lib/stale';
import { useSaveQcForm } from '../queries';
import { FieldBuilder } from './field-builder';
import { QcFieldList } from './field-input';
import { type PickedTipe, TipeField } from './tipe-field';

const NAME_MAX = 200;
const DESCRIPTION_MAX = 2000;

const STATUS_OPTIONS = [
  { value: 'active', label: 'Aktif' },
  { value: 'inactive', label: 'Nonaktif' },
];

export interface QcFormEditorProps {
  /** Ada = ubah template ini; kosong = template baru. */
  form?: QcFormDto | undefined;
  /** Id elemen `<form>`; tombol Simpan di luar form memakainya (`form={formId}`). */
  formId: string;
  onSaved: (saved: QcFormDto) => void | Promise<void>;
  /** Dilaporkan tiap status simpan berubah (untuk tombol Simpan pemilik). */
  onSubmittingChange?: ((submitting: boolean) => void) | undefined;
}

/**
 * Isi editor Template Form QC (tab Umum, Isian, Pratinjau), dipakai halaman (`QcFormPage`) dan dialog tambah cepat
 * (`QcFormDialog`). Simpan ditahan bila nama kosong atau `validateQcFields` gagal; tab bermasalah diberi titik merah.
 * Versi usang (412) memakai `STALE_SAVE_MESSAGE`.
 */
export function QcFormEditor({ form, formId, onSaved, onSubmittingChange }: QcFormEditorProps) {
  const save = useSaveQcForm();
  // Tanpa suspense: dialog ini dapat dibuka dari form lain yang sudah memuat `me`; belum termuat = tanpa tombol Tambah.
  const me = useQuery(meQueryOptions()).data;
  const canCreateTipe = itemLinkAccess(me).canCreate;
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
  const [tab, setTab] = useState('umum');
  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [serverNameError, setServerNameError] = useState<string | null>(null);
  const [tipeDialogOpen, setTipeDialogOpen] = useState(false);

  useEffect(() => onSubmittingChange?.(save.isPending), [save.isPending, onSubmittingChange]);
  useUnsavedChanges(
    !save.isSuccess &&
      JSON.stringify([name, description, status, fields, tipes.map((tipe) => tipe.id)]) !==
        JSON.stringify([
          form?.name ?? '',
          form?.description ?? '',
          form?.status ?? 'active',
          form?.fields ?? [],
          (form?.items ?? []).map((item) => item.id),
        ]),
  );

  const nameError = serverNameError ?? (name.trim() === '' ? 'Nama template wajib diisi' : null);
  const fieldsError = validateQcFields(fields);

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
      toast.success('Template Form QC disimpan');
      await onSaved(saved);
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
              Nama template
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
          <TipeField
            selected={tipes}
            onChange={setTipes}
            formId={form?.id ?? ''}
            onCreate={canCreateTipe ? () => setTipeDialogOpen(true) : undefined}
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
          <FieldBuilder
            fields={fields}
            onChange={setFields}
            selectedKey={selectedKey}
            onSelect={setSelectedKey}
          />
        </div>
      ),
    },
    {
      id: 'pratinjau',
      label: 'Pratinjau',
      content:
        fields.length === 0 ? (
          <p className="text-sm text-muted-foreground">Belum ada isian untuk dipratinjau.</p>
        ) : (
          <div className="space-y-4">
            <QcFieldList
              fields={fields}
              answers={{}}
              onAnswer={() => undefined}
              disabled
              idPrefix="qcprev"
            />
          </div>
        ),
    },
  ];

  return (
    <>
      <form
        id={formId}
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
      {canCreateTipe ? (
        <ItemFormDialog
          open={tipeDialogOpen}
          onOpenChange={setTipeDialogOpen}
          onCreated={(item) =>
            setTipes((current) => [
              ...current,
              {
                id: item.id,
                label: [item.brand, item.model].filter((part) => part !== '').join(' '),
                qcFormId: '',
                qcFormName: '',
              },
            ])
          }
        />
      ) : null}
    </>
  );
}
