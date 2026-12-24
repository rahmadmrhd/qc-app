import type { SerialReportDetailDto } from '@shared/contract';
import {
  extractMentionTokens,
  findUnknownMentions,
  type SerialMentionCandidate,
} from '@shared/serial-mentions';
import { normalizeSerial, SERIAL_LIMITS } from '@shared/serials';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { FieldError } from '@/components/field-error';
import { FormDialogShell } from '@/components/form-dialog-shell';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { WysiwygEditor } from '@/modules/markdown/wysiwyg-editor';
import { isStaleSaveError, STALE_SAVE_MESSAGE } from '@/modules/sticker/lib/stale';
import { serialKeys } from '../keys';
import { createSerialMentionExtension } from '../lib/mention-extension';
import { useUpdateSerialReport } from '../queries';
import { ReportPhotoGallery } from './report-photo-gallery';

export interface ReportEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  report: SerialReportDetailDto;
  onDone?: () => void;
}

const FORM_ID = 'serial-report-edit-form';

/**
 * Dialog Ubah Laporan (`serial: edit` atau `serialservice: edit` selama LP terbuka): ubah catatan global (`allowImages:
 * false`, `@` mention autocomplete) dan foto global LP (dilengkapi CAS `expectedUpdatedAt`).
 */
export function ReportEditDialog({ open, onOpenChange, report, onDone }: ReportEditDialogProps) {
  const queryClient = useQueryClient();
  const updateReport = useUpdateSerialReport();

  const [note, setNote] = useState(report.note);
  const [photoIds, setPhotoIds] = useState<string[]>([...report.photoIds]);
  const [galleryBusy, setGalleryBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setNote(report.note);
    setPhotoIds([...report.photoIds]);
    setError(null);
    setFieldErrors({});
  }, [open, report.note, report.photoIds]);

  const candidatesRef = useRef<SerialMentionCandidate[]>([]);
  const activeUnits = useMemo(
    () => report.units.filter((u) => u.removedAt === null),
    [report.units],
  );
  candidatesRef.current = activeUnits.map((u) => ({
    serial: u.serial,
    ...(u.serial2 ? { serial2: u.serial2 } : {}),
    itemLabel: u.itemLabel,
  }));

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
    for (const u of activeUnits) {
      set.add(normalizeSerial(u.serial));
      if (u.serial2) set.add(normalizeSerial(u.serial2));
    }
    return set;
  }, [activeUnits]);

  const unknownMentions = useMemo(() => {
    if (extractMentionTokens(note).length === 0) return [];
    return findUnknownMentions(note, knownSerials);
  }, [note, knownSerials]);

  const submitDisabled =
    updateReport.isPending ||
    galleryBusy ||
    note.trim() === '' ||
    [...note].length > SERIAL_LIMITS.messageMax ||
    unknownMentions.length > 0;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitDisabled) return;
    setError(null);
    setFieldErrors({});
    try {
      await updateReport.mutateAsync({
        id: report.id,
        expectedUpdatedAt: report.updatedAt,
        note,
        photoIds,
      });
      toast.success('Laporan diperbarui');
      onOpenChange(false);
      onDone?.();
    } catch (caught) {
      if (isStaleSaveError(caught)) {
        setError(
          `${STALE_SAVE_MESSAGE}. Data laporan sudah dimuat ulang; periksa lalu simpan lagi.`,
        );
        void queryClient.invalidateQueries({ queryKey: serialKeys.reportOne(report.id) });
        return;
      }
      if (caught instanceof ApiError && caught.fields) setFieldErrors(caught.fields);
      setError(describeError(caught));
    }
  }

  return (
    <FormDialogShell
      open={open}
      onOpenChange={(next) => {
        if (!updateReport.isPending) onOpenChange(next);
      }}
      formId={FORM_ID}
      size="lg"
      title={`Ubah ${report.number}`}
      description="Ubah catatan dan foto lampiran laporan. Foto per Serial Number diubah langsung dari daftar Serial Number."
      submitting={updateReport.isPending}
      submitLabel="Simpan perubahan"
      submitDisabled={submitDisabled}
    >
      <form id={FORM_ID} onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="space-y-1.5">
          <Label id="edit-report-note-label" required>
            Catatan laporan
          </Label>
          <WysiwygEditor
            id="edit-report-note"
            labelledBy="edit-report-note-label"
            required
            mode="message"
            allowImages={false}
            value={note}
            onChange={setNote}
            maxLength={SERIAL_LIMITS.messageMax}
            maxImages={0}
            extraExtensions={[mentionExt]}
            disabled={updateReport.isPending}
            editorClassName="min-h-32"
          />
          {unknownMentions.length > 0 ? (
            <p role="status" className="text-xs text-warning-text">
              Sebutan tidak ada dalam unit aktif: {unknownMentions.map((m) => `@${m}`).join(', ')}
            </p>
          ) : null}
          <FieldError errors={[fieldErrors.note]} />
        </div>

        <ReportPhotoGallery
          reportPhotoIds={photoIds}
          unitPhotos={[]}
          canEditGlobal={!updateReport.isPending}
          onReportPhotoIdsChange={setPhotoIds}
          onBusyChange={setGalleryBusy}
        />

        {error ? (
          <p role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        ) : null}
      </form>
    </FormDialogShell>
  );
}
