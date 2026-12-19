import type { QcFormDto } from '@shared/contract';
import { useState } from 'react';
import { FormDialogShell } from '@/components/form-dialog-shell';
import { QcFormEditor } from './qc-form-editor';

export const QC_FORM_DIALOG_ID = 'qc-form-dialog';

export interface QcFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Template yang tersimpan; dialog menutup sendiri. */
  onCreated: (form: QcFormDto) => void;
}

function OpenQcFormDialog({ open, onOpenChange, onCreated }: QcFormDialogProps) {
  const [submitting, setSubmitting] = useState(false);
  return (
    <FormDialogShell
      open={open}
      onOpenChange={onOpenChange}
      formId={QC_FORM_DIALOG_ID}
      title="Tambah Template Form QC"
      size="xl"
      submitting={submitting}
    >
      <QcFormEditor
        formId={QC_FORM_DIALOG_ID}
        onSubmittingChange={setSubmitting}
        onSaved={(saved) => {
          onOpenChange(false);
          onCreated(saved);
        }}
      />
    </FormDialogShell>
  );
}

/**
 * Tambah Template Form QC dari dialog (baris "Tambah" pada field Template Form QC di form Tipe). Wajib dirender di LUAR
 * `<form>` pemanggil; isian dan galat dibuang tiap kali dialog ditutup (komponen dalam hanya terpasang saat terbuka).
 */
export function QcFormDialog(props: QcFormDialogProps) {
  return props.open ? <OpenQcFormDialog {...props} /> : null;
}
