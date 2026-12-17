import { SERIAL_REPORT_LIMITS } from '@shared/serials';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { FormDialogShell } from '@/components/form-dialog-shell';
import { WysiwygEditor } from '@/modules/markdown/wysiwyg-editor';
import { serialLabel } from '../lib/labels';

export interface UnitNoteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  serial: string;
  serial2?: string | null;
  itemLabel: string;
  initialNote: string;
  busy?: boolean;
  /** Judul opsional (bawaan "Catatan unit · <SN>"). */
  title?: string;
  /** Batas panjang opsional (bawaan `SERIAL_REPORT_LIMITS.unitNoteMax`). */
  maxLength?: number;
  onSave: (note: string) => void | Promise<void>;
}

const FORM_ID = 'serial-unit-note-form';

/** Dialog catatan kerusakan/servis per unit (editor tanpa gambar). */
export function UnitNoteDialog({
  open,
  onOpenChange,
  serial,
  serial2,
  itemLabel,
  initialNote,
  busy = false,
  title,
  maxLength = SERIAL_REPORT_LIMITS.unitNoteMax,
  onSave,
}: UnitNoteDialogProps) {
  const [note, setNote] = useState(initialNote);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) setNote(initialNote);
    wasOpenRef.current = open;
  }, [open, initialNote]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    try {
      await onSave(note);
      onOpenChange(false);
    } catch {
      // Galat sudah ditangani pemanggil; dialog dibiarkan terbuka agar ketikan tidak hilang.
    }
  }

  return (
    <FormDialogShell
      open={open}
      onOpenChange={onOpenChange}
      formId={FORM_ID}
      size="lg"
      title={title ?? `Catatan unit · ${serialLabel({ serial, serial2 })}`}
      description={itemLabel ? `${itemLabel} — maksimal ${maxLength} karakter` : undefined}
      submitting={busy}
      submitLabel="Simpan catatan"
      submitDisabled={[...note].length > maxLength}
    >
      <form id={FORM_ID} onSubmit={(e) => void handleSubmit(e)} className="space-y-2">
        <WysiwygEditor
          id="unit-note-editor"
          value={note}
          onChange={setNote}
          mode="message"
          allowImages={false}
          maxLength={maxLength}
          disabled={busy}
          editorClassName="min-h-36"
        />
      </form>
    </FormDialogShell>
  );
}
