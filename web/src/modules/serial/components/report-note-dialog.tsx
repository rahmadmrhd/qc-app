import {
  extractMentionTokens,
  findUnknownMentions,
  type SerialMentionCandidate,
} from '@shared/serial-mentions';
import { normalizeSerial, SERIAL_LIMITS } from '@shared/serials';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { FieldError } from '@/components/field-error';
import { FormDialogShell } from '@/components/form-dialog-shell';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { newUuid } from '@/lib/uuid';
import { WysiwygEditor } from '@/modules/markdown/wysiwyg-editor';
import { todayWib } from '../lib/locations';
import { createSerialMentionExtension } from '../lib/mention-extension';
import { useAddSerialReportNote } from '../queries';

export interface ReportNoteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reportId: string;
  candidates: readonly SerialMentionCandidate[];
  onDone?: () => void;
}

const FORM_ID = 'serial-report-note-form';

/** Dialog Tambah Catatan tingkat LP (`serial: edit` atau `serialservice: edit` saat LP terbuka). */
export function ReportNoteDialog({
  open,
  onOpenChange,
  reportId,
  candidates,
  onDone,
}: ReportNoteDialogProps) {
  const today = todayWib();
  const addNote = useAddSerialReportNote();

  const [clientId, setClientId] = useState(() => newUuid());
  const [occurredOn, setOccurredOn] = useState(today);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setClientId(newUuid());
    setOccurredOn(todayWib());
    setMessage('');
    setError(null);
    setFieldErrors({});
  }, [open]);

  const candidatesRef = useRef(candidates);
  candidatesRef.current = candidates;
  const mentionExt = useMemo(
    () =>
      createSerialMentionExtension({
        getCandidates: () => candidatesRef.current,
        placement: 'bottom',
      }),
    [],
  );

  const knownSerials = useMemo(() => {
    const set = new Set<string>();
    for (const c of candidates) {
      set.add(normalizeSerial(c.serial));
      if (c.serial2) set.add(normalizeSerial(c.serial2));
    }
    return set;
  }, [candidates]);

  const unknownMentions = useMemo(() => {
    if (extractMentionTokens(message).length === 0) return [];
    return findUnknownMentions(message, knownSerials);
  }, [message, knownSerials]);

  const dateInvalid = occurredOn === '' || occurredOn > today;
  const submitDisabled =
    addNote.isPending ||
    dateInvalid ||
    message.trim() === '' ||
    [...message].length > SERIAL_LIMITS.messageMax ||
    unknownMentions.length > 0;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitDisabled) return;
    setError(null);
    setFieldErrors({});
    try {
      await addNote.mutateAsync({
        id: reportId,
        clientId,
        occurredOn,
        message,
      });
      setClientId(newUuid());
      toast.success('Catatan laporan ditambahkan');
      onOpenChange(false);
      onDone?.();
    } catch (caught) {
      if (caught instanceof ApiError && caught.fields) setFieldErrors(caught.fields);
      setError(describeError(caught));
    }
  }

  return (
    <FormDialogShell
      open={open}
      onOpenChange={(next) => {
        if (!addNote.isPending) onOpenChange(next);
      }}
      formId={FORM_ID}
      size="lg"
      title="Tambah Catatan Laporan"
      description="Catatan dicatat ke linimasa laporan. Gunakan @ untuk menyebut serial unit."
      submitting={addNote.isPending}
      submitLabel="Simpan catatan"
      submitDisabled={submitDisabled}
    >
      <form id={FORM_ID} onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="report-note-date" required>
            Tanggal
          </Label>
          <Input
            id="report-note-date"
            type="date"
            required
            aria-required="true"
            max={today}
            value={occurredOn}
            disabled={addNote.isPending}
            onChange={(e) => setOccurredOn(e.target.value)}
          />
          <FieldError
            errors={[
              occurredOn > today ? 'Tanggal tidak boleh di masa depan' : fieldErrors.occurredOn,
            ]}
          />
        </div>

        <div className="space-y-1.5">
          <Label id="report-note-msg-label" required>
            Catatan
          </Label>
          <WysiwygEditor
            id="report-note-msg"
            labelledBy="report-note-msg-label"
            required
            mode="message"
            allowImages={false}
            value={message}
            onChange={setMessage}
            maxLength={SERIAL_LIMITS.messageMax}
            maxImages={0}
            extraExtensions={[mentionExt]}
            disabled={addNote.isPending}
            editorClassName="min-h-32"
          />
          {unknownMentions.length > 0 ? (
            <p role="alert" className="text-xs text-warning-text">
              Sebutan tidak ada dalam unit aktif: {unknownMentions.map((m) => `@${m}`).join(', ')}
            </p>
          ) : null}
          <FieldError errors={[fieldErrors.message]} />
        </div>

        {error ? (
          <p role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        ) : null}
      </form>
    </FormDialogShell>
  );
}
