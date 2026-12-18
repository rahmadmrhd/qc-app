import { ARRIVAL_LIMITS } from '@shared/arrival';
import { formatBuLabel } from '@shared/business-units';
import type { ArrivalDto } from '@shared/contract';
import { isIsoDate } from '@shared/serials';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { FormDialogShell } from '@/components/form-dialog-shell';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useFrozen } from '@/hooks/use-frozen';
import { describeError } from '@/lib/api/describe-error';
import { pickFieldErrors } from '@/modules/access/lib/field-errors';
import { WysiwygEditor } from '@/modules/markdown/wysiwyg-editor';
import { isStaleSaveError, STALE_SAVE_MESSAGE } from '@/modules/sticker/lib/stale';
import { arrivalKeys } from '../keys';
import { useUpdateArrival } from '../queries';

export const ARRIVAL_EDIT_FORM_ID = 'arrival-edit-form';

export interface ArrivalFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entry: ArrivalDto;
}

/** Dialog ubah kepala entry Barang Masuk (tanggal kedatangan, No PO, catatan); Brand, BU, dan baris serial terkunci. */
export function ArrivalFormDialog({ open, onOpenChange, entry }: ArrivalFormDialogProps) {
  const [busy, setBusy] = useState(false);
  return (
    <FormDialogShell
      open={open}
      onOpenChange={onOpenChange}
      formId={ARRIVAL_EDIT_FORM_ID}
      title={`Ubah ${entry.number}`}
      description={`${entry.brandName} · ${formatBuLabel({ code: entry.buCode, name: entry.buName })} (Brand, BU, dan daftar serial tidak dapat diubah)`}
      submitting={busy}
      size="md"
    >
      {open ? (
        <ArrivalEditForm
          key={entry.id}
          entry={entry}
          onClose={() => onOpenChange(false)}
          onBusyChange={setBusy}
        />
      ) : null}
    </FormDialogShell>
  );
}

function ArrivalEditForm({
  entry: liveEntry,
  onClose,
  onBusyChange,
}: {
  entry: ArrivalDto;
  onClose: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  // Rekaman dibekukan saat badan dialog terpasang (hanya saat dialog terbuka): isi form dan versi (`updatedAt`)
  // yang dikirim sebagai `expectedUpdatedAt` selalu pasangan yang sama, walau query record dimuat ulang
  // (polling 30 dtk, invalidasi setelah 412). Buka-tutup-buka = rekaman segar.
  const entry = useFrozen(liveEntry);
  const queryClient = useQueryClient();
  const update = useUpdateArrival();

  const [arrivedOn, setArrivedOn] = useState(entry.arrivedOn);
  const [poNumber, setPoNumber] = useState(entry.poNumber);
  const [note, setNote] = useState(entry.note);
  const [touched, setTouched] = useState(false);
  const [staleMessage, setStaleMessage] = useState<string | null>(null);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [serverFields, setServerFields] = useState<
    Partial<Record<'arrivedOn' | 'poNumber' | 'note', string>>
  >({});

  const dirty = arrivedOn !== entry.arrivedOn || poNumber !== entry.poNumber || note !== entry.note;
  useUnsavedChanges(dirty);

  const clientErrors = {
    arrivedOn: !isIsoDate(arrivedOn) ? 'Tanggal kedatangan wajib diisi' : undefined,
    poNumber:
      [...poNumber.trim()].length > ARRIVAL_LIMITS.poMax
        ? `No PO maksimal ${ARRIVAL_LIMITS.poMax} karakter`
        : undefined,
    note:
      [...note].length > ARRIVAL_LIMITS.noteMax
        ? `Catatan maksimal ${ARRIVAL_LIMITS.noteMax} karakter`
        : undefined,
  };

  const arrivedOnError = (touched ? clientErrors.arrivedOn : undefined) ?? serverFields.arrivedOn;
  const poError = (touched ? clientErrors.poNumber : undefined) ?? serverFields.poNumber;
  const noteError = (touched ? clientErrors.note : undefined) ?? serverFields.note;

  async function submit() {
    setTouched(true);
    setStaleMessage(null);
    setGeneralError(null);
    setServerFields({});
    if (clientErrors.arrivedOn || clientErrors.poNumber || clientErrors.note) return;

    onBusyChange(true);
    try {
      await update.mutateAsync({
        id: entry.id,
        expectedUpdatedAt: entry.updatedAt,
        arrivedOn,
        poNumber: poNumber.trim(),
        note: note === entry.note ? entry.note : note.trim(),
      });
      toast.success('Entry Barang Masuk diperbarui');
      onClose();
    } catch (error) {
      if (isStaleSaveError(error)) {
        setStaleMessage(STALE_SAVE_MESSAGE);
        void queryClient.invalidateQueries({ queryKey: arrivalKeys.one(entry.id) });
      } else {
        const fields = pickFieldErrors(error, ['arrivedOn', 'poNumber', 'note'] as const);
        setServerFields(fields);
        if (Object.keys(fields).length === 0) {
          setGeneralError(describeError(error));
        }
      }
    } finally {
      onBusyChange(false);
    }
  }

  return (
    <form
      id={ARRIVAL_EDIT_FORM_ID}
      noValidate
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {staleMessage ? (
        <Alert color="warning" role="alert">
          <AlertDescription>{staleMessage}</AlertDescription>
        </Alert>
      ) : null}
      {generalError ? (
        <Alert color="destructive" role="alert">
          <AlertDescription>{generalError}</AlertDescription>
        </Alert>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="arrival-edit-date" required>
          Tanggal kedatangan
        </Label>
        <Input
          id="arrival-edit-date"
          type="date"
          aria-required="true"
          aria-invalid={arrivedOnError ? true : undefined}
          value={arrivedOn}
          onChange={(event) => {
            setArrivedOn(event.target.value);
            setServerFields((prev) => ({ ...prev, arrivedOn: undefined }));
          }}
        />
        {arrivedOnError ? (
          <p role="alert" className="text-xs text-destructive-text">
            {arrivedOnError}
          </p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="arrival-edit-po">No PO</Label>
        <Input
          id="arrival-edit-po"
          maxLength={ARRIVAL_LIMITS.poMax}
          placeholder="Opsional"
          aria-invalid={poError ? true : undefined}
          value={poNumber}
          onChange={(event) => {
            setPoNumber(event.target.value);
            setServerFields((prev) => ({ ...prev, poNumber: undefined }));
          }}
        />
        {poError ? (
          <p role="alert" className="text-xs text-destructive-text">
            {poError}
          </p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label id="arrival-edit-note-label">Catatan</Label>
        <WysiwygEditor
          id="arrival-edit-note"
          mode="note"
          value={note}
          onChange={(next) => {
            setNote(next);
            setServerFields((prev) => ({ ...prev, note: undefined }));
          }}
          labelledBy="arrival-edit-note-label"
          maxLength={ARRIVAL_LIMITS.noteMax}
        />
        {noteError ? (
          <p role="alert" className="text-xs text-destructive-text">
            {noteError}
          </p>
        ) : null}
      </div>

      <button type="submit" hidden tabIndex={-1} aria-hidden />
    </form>
  );
}
