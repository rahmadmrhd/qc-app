import type { SerialReportUnitDto } from '@shared/contract';
import {
  extractMentionTokens,
  findUnknownMentions,
  type SerialMentionCandidate,
} from '@shared/serial-mentions';
import {
  normalizeSerial,
  SERIAL_LIMITS,
  SERIAL_REPORT_LIMITS,
  SERVICE_BATCH_STAGES,
  type ServiceBatchStage,
} from '@shared/serials';
import { AlertTriangle, Camera, X } from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { FieldError } from '@/components/field-error';
import { FormDialogShell } from '@/components/form-dialog-shell';
import { Select } from '@/components/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { describeError } from '@/lib/api/describe-error';
import { newUuid } from '@/lib/uuid';
import { WysiwygEditor } from '@/modules/markdown/wysiwyg-editor';
import { SERVICE_STAGE_LABEL, STATUS_LABEL, serialLabel } from '../lib/labels';
import { todayWib } from '../lib/locations';
import { createSerialMentionExtension } from '../lib/mention-extension';
import { useServiceBatchSerialReport } from '../queries';
import { UnitNoteDialog } from './unit-note-dialog';
import { UnitNotePreview } from './unit-note-preview';
import { UnitPhotoDialog } from './unit-photo-dialog';

export interface ReportServiceBatchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reportId: string;
  units: readonly SerialReportUnitDto[];
  onDone?: () => void;
}

interface ServiceDraftRow {
  unit: SerialReportUnitDto;
  stage: ServiceBatchStage | '';
  message: string;
  photoIds: string[];
}

const FORM_ID = 'serial-report-service-batch-form';

const STAGE_OPTIONS = SERVICE_BATCH_STAGES.map((value) => ({
  value,
  label: SERVICE_STAGE_LABEL[value],
}));

/** Catatan servis sebelumnya (hanya baca) agar teknisi tak perlu menutup dialog untuk membacanya. */
function LastServiceNote({ unit }: { unit: SerialReportUnitDto }) {
  const message = unit.lastServiceSummary?.message ?? '';
  if (message.trim() === '') return null;
  return (
    <div>
      <p className="text-[10px] font-medium uppercase text-muted-foreground">Servis sebelumnya</p>
      <UnitNotePreview note={message} />
    </div>
  );
}

/**
 * Dialog "Update Servis" terpadu (`serialservice: edit`): menerima campuran status servis (unit `transit` otomatis
 * dicatat diterima), pilihan tahap massal maupun per baris, catatan + foto per baris, dan konfirmasi satu email untuk
 * unit `broken`.
 */
export function ReportServiceBatchDialog({
  open,
  onOpenChange,
  reportId,
  units,
  onDone,
}: ReportServiceBatchDialogProps) {
  const desktop = useIsDesktop();
  const today = todayWib();
  const serviceBatch = useServiceBatchSerialReport();

  const [clientId, setClientId] = useState(() => newUuid());
  const [occurredOn, setOccurredOn] = useState(today);
  const [sharedMessage, setSharedMessage] = useState('');
  const [bulkStage, setBulkStage] = useState<string>('');
  const [rows, setRows] = useState<ServiceDraftRow[]>([]);
  const [noteSerialId, setNoteSerialId] = useState<string | null>(null);
  const [photoSerialId, setPhotoSerialId] = useState<string | null>(null);
  const [confirmBroken, setConfirmBroken] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setClientId(newUuid());
    setOccurredOn(todayWib());
    setSharedMessage('');
    setBulkStage('');
    setRows(units.map((unit) => ({ unit, stage: '', message: '', photoIds: [] })));
    setNoteSerialId(null);
    setPhotoSerialId(null);
    setConfirmBroken(false);
    setError(null);
  }, [open, units]);

  const minDate = useMemo(() => {
    let min: string | undefined;
    for (const r of rows) {
      if (r.unit.custody === 'transit' && r.unit.transitOn) {
        if (!min || r.unit.transitOn > min) min = r.unit.transitOn;
      }
    }
    return min;
  }, [rows]);

  const hasTransit = rows.some((r) => r.unit.custody === 'transit');
  const brokenRows = rows.filter((r) => r.stage === 'broken');
  const missingBrokenNote = brokenRows.some(
    (r) => r.message.trim() === '' && sharedMessage.trim() === '',
  );
  const allStaged = rows.length > 0 && rows.every((r) => r.stage !== '');
  const dateError =
    occurredOn === ''
      ? 'Wajib diisi'
      : occurredOn > today
        ? 'Tanggal tidak boleh di masa depan'
        : minDate !== undefined && occurredOn < minDate
          ? `Tanggal tidak boleh sebelum tanggal kirim (${minDate})`
          : undefined;

  const candidatesRef = useRef<SerialMentionCandidate[]>([]);
  candidatesRef.current = rows.map((r) => ({
    serial: r.unit.serial,
    ...(r.unit.serial2 ? { serial2: r.unit.serial2 } : {}),
    itemLabel: r.unit.itemLabel,
  }));
  const mentionExt = useMemo(
    () =>
      createSerialMentionExtension({
        getCandidates: () => candidatesRef.current,
        placement: 'top',
      }),
    [],
  );
  const knownSerials = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) {
      set.add(normalizeSerial(r.unit.serial));
      if (r.unit.serial2) set.add(normalizeSerial(r.unit.serial2));
    }
    return set;
  }, [rows]);
  const unknownMentions = useMemo(() => {
    if (extractMentionTokens(sharedMessage).length === 0) return [];
    return findUnknownMentions(sharedMessage, knownSerials);
  }, [sharedMessage, knownSerials]);

  const submitDisabled =
    serviceBatch.isPending ||
    !allStaged ||
    Boolean(dateError) ||
    missingBrokenNote ||
    [...sharedMessage].length > SERIAL_LIMITS.messageMax ||
    unknownMentions.length > 0;

  const noteRow = rows.find((r) => r.unit.serialId === noteSerialId) ?? null;
  const photoRow = rows.find((r) => r.unit.serialId === photoSerialId) ?? null;

  function applyBulkStage(next: string) {
    setBulkStage(next);
    if (next === '') return;
    const stage = next as ServiceBatchStage;
    setRows((prev) => prev.map((r) => ({ ...r, stage })));
  }

  function updateRow(serialId: string, patch: Partial<ServiceDraftRow>) {
    setRows((prev) => prev.map((r) => (r.unit.serialId === serialId ? { ...r, ...patch } : r)));
  }

  function removeRow(serialId: string) {
    setRows((prev) => prev.filter((r) => r.unit.serialId !== serialId));
  }

  async function executeSubmit() {
    setError(null);
    try {
      await serviceBatch.mutateAsync({
        id: reportId,
        clientId,
        occurredOn,
        message: sharedMessage,
        rows: rows.map((r) => ({
          serialId: r.unit.serialId,
          stage: r.stage === '' ? 'diagnosis' : r.stage,
          message: r.message,
          photoIds: r.photoIds,
        })),
      });
      setClientId(newUuid());
      toast.success(`Update servis tersimpan untuk ${rows.length} Serial Number`);
      onOpenChange(false);
      onDone?.();
    } catch (caught) {
      setError(describeError(caught));
    }
  }

  function handleFormSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitDisabled) return;
    if (brokenRows.length > 0) {
      setConfirmBroken(true);
      return;
    }
    void executeSubmit();
  }

  return (
    <>
      <FormDialogShell
        open={open}
        onOpenChange={(next) => {
          if (!serviceBatch.isPending) onOpenChange(next);
        }}
        formId={FORM_ID}
        size="xl"
        title={`Update Servis (${rows.length} Serial Number)`}
        description="Pilih tahap penanganan tiap Serial Number. Perubahan disimpan atomik untuk seluruh daftar."
        submitting={serviceBatch.isPending}
        submitLabel={brokenRows.length > 0 ? 'Simpan & nyatakan rusak' : 'Simpan update servis'}
        submitDisabled={submitDisabled}
      >
        <form id={FORM_ID} onSubmit={handleFormSubmit} className="space-y-4">
          {hasTransit ? (
            <p role="status" className="rounded-md border bg-muted/40 px-3 py-2 text-xs">
              Unit yang masih berstatus <span className="font-medium">Dalam pengiriman</span> akan
              otomatis dicatat diterima tim servis pada tanggal di bawah.
            </p>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="svc-batch-date" required>
                Tanggal
              </Label>
              <Input
                id="svc-batch-date"
                type="date"
                required
                aria-required="true"
                max={today}
                {...(minDate !== undefined ? { min: minDate } : {})}
                value={occurredOn}
                disabled={serviceBatch.isPending}
                onChange={(e) => setOccurredOn(e.target.value)}
              />
              <FieldError errors={[dateError]} />
            </div>

            <div className="space-y-1.5">
              <Select
                id="svc-bulk-stage"
                label="Terapkan tahap ke semua"
                placeholder="Terapkan tahap ke semua…"
                value={bulkStage}
                options={STAGE_OPTIONS}
                disabled={serviceBatch.isPending}
                onValueChange={applyBulkStage}
              />
            </div>
          </div>

          {rows.length === 0 ? (
            <p
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive-text"
            >
              Minimal satu unit harus ada di daftar. Tutup dialog atau pilih unit lain untuk
              disimpan.
            </p>
          ) : desktop ? (
            <div className="overflow-x-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Serial Number</TableHead>
                    <TableHead>Status saat ini</TableHead>
                    <TableHead className="min-w-52">Tahap</TableHead>
                    <TableHead className="min-w-64">Catatan</TableHead>
                    <TableHead className="text-right">Foto</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.unit.serialId}>
                      <TableCell className="align-top">
                        <div className="font-mono text-sm font-medium">{serialLabel(row.unit)}</div>
                        <div className="text-xs text-muted-foreground">{row.unit.itemLabel}</div>
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="text-xs">{STATUS_LABEL[row.unit.status]}</div>
                        {row.unit.custody === 'transit' ? (
                          <Badge variant="outline" color="info" className="mt-1 text-[10px]">
                            Auto terima
                          </Badge>
                        ) : null}
                      </TableCell>
                      <TableCell className="align-top">
                        <Select
                          id={`svc-stage-${row.unit.serialId}`}
                          label={`Tahap ${serialLabel(row.unit)}`}
                          hideLabel
                          placeholder="Pilih tahap…"
                          value={row.stage}
                          options={STAGE_OPTIONS}
                          disabled={serviceBatch.isPending}
                          onValueChange={(next) =>
                            updateRow(row.unit.serialId, { stage: next as ServiceBatchStage })
                          }
                        />
                      </TableCell>
                      <TableCell className="min-w-64 max-w-96 align-top">
                        <div className="space-y-1.5">
                          {row.unit.unitNote.trim() !== '' ? (
                            <div>
                              <p className="text-[10px] font-medium uppercase text-muted-foreground">
                                Catatan laporan
                              </p>
                              <UnitNotePreview note={row.unit.unitNote} />
                            </div>
                          ) : null}
                          <LastServiceNote unit={row.unit} />
                          <div>
                            <p className="text-[10px] font-medium uppercase text-muted-foreground">
                              Catatan servis
                            </p>
                            <UnitNotePreview
                              note={row.message}
                              disabled={serviceBatch.isPending}
                              onEdit={() => setNoteSerialId(row.unit.serialId)}
                              editLabel={`Catatan servis ${serialLabel(row.unit)}`}
                              emptyText="Belum ada catatan servis"
                            />
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="align-top text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            type="button"
                            size="sm"
                            color={row.photoIds.length > 0 ? 'primary' : 'secondary'}
                            variant={row.photoIds.length > 0 ? 'soft' : 'outline'}
                            disabled={serviceBatch.isPending}
                            onClick={() => setPhotoSerialId(row.unit.serialId)}
                            aria-label={`Foto ${serialLabel(row.unit)}`}
                          >
                            <Camera className="mr-1 size-3.5" aria-hidden="true" />
                            {row.photoIds.length > 0 ? `Foto (${row.photoIds.length})` : 'Foto'}
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            color="secondary"
                            variant="ghost"
                            disabled={serviceBatch.isPending}
                            onClick={() => removeRow(row.unit.serialId)}
                            aria-label={`Keluarkan ${serialLabel(row.unit)} dari daftar`}
                          >
                            <X className="size-4" aria-hidden="true" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <ul className="space-y-2.5" aria-label="Daftar Serial Number update servis">
              {rows.map((row) => (
                <li key={row.unit.serialId} className="space-y-2.5 rounded-lg border p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-semibold">{serialLabel(row.unit)}</p>
                      <p className="text-xs text-muted-foreground">
                        {row.unit.itemLabel} · {STATUS_LABEL[row.unit.status]}
                        {row.unit.custody === 'transit' ? ' (Auto terima)' : ''}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="icon"
                      color="secondary"
                      variant="ghost"
                      disabled={serviceBatch.isPending}
                      onClick={() => removeRow(row.unit.serialId)}
                      aria-label={`Keluarkan ${serialLabel(row.unit)} dari daftar`}
                    >
                      <X className="size-4" aria-hidden="true" />
                    </Button>
                  </div>
                  <Select
                    id={`m-svc-stage-${row.unit.serialId}`}
                    label="Tahap"
                    placeholder="Pilih tahap…"
                    value={row.stage}
                    options={STAGE_OPTIONS}
                    disabled={serviceBatch.isPending}
                    onValueChange={(next) =>
                      updateRow(row.unit.serialId, { stage: next as ServiceBatchStage })
                    }
                  />
                  <div className="space-y-1.5 rounded-md border bg-muted/30 p-2">
                    {row.unit.unitNote.trim() !== '' ? (
                      <div>
                        <p className="text-[10px] font-medium uppercase text-muted-foreground">
                          Catatan laporan
                        </p>
                        <UnitNotePreview note={row.unit.unitNote} />
                      </div>
                    ) : null}
                    <LastServiceNote unit={row.unit} />
                    <div>
                      <p className="text-[10px] font-medium uppercase text-muted-foreground">
                        Catatan servis
                      </p>
                      <UnitNotePreview
                        note={row.message}
                        disabled={serviceBatch.isPending}
                        onEdit={() => setNoteSerialId(row.unit.serialId)}
                        editLabel={`Catatan servis ${serialLabel(row.unit)}`}
                        emptyText="Belum ada catatan servis"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      color={row.photoIds.length > 0 ? 'primary' : 'secondary'}
                      variant={row.photoIds.length > 0 ? 'soft' : 'outline'}
                      disabled={serviceBatch.isPending}
                      onClick={() => setPhotoSerialId(row.unit.serialId)}
                    >
                      <Camera className="mr-1.5 size-3.5" aria-hidden="true" />
                      {row.photoIds.length > 0 ? `Foto (${row.photoIds.length})` : 'Foto'}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {brokenRows.length > 0 ? (
            <div
              role="status"
              className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs"
            >
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0 text-destructive-text"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="font-medium">
                  {brokenRows.length} unit dipilih Rusak (final dan tidak dapat dibuka lagi).
                </p>
                <p>
                  Satu email pemberitahuan akan dikirim berisi unit Rusak dan tautan laporan.
                  {missingBrokenNote
                    ? ' Setiap Serial Number Rusak wajib memiliki catatan baris atau catatan bersama di bawah.'
                    : ''}
                </p>
              </div>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label id="svc-shared-note-label" required={missingBrokenNote}>
              Catatan bersama{' '}
              {missingBrokenNote ? '(wajib bila catatan baris Rusak kosong)' : '(opsional)'}
            </Label>
            <WysiwygEditor
              id="svc-shared-note"
              labelledBy="svc-shared-note-label"
              mode="message"
              allowImages={false}
              value={sharedMessage}
              onChange={setSharedMessage}
              maxLength={SERIAL_LIMITS.messageMax}
              maxImages={0}
              extraExtensions={[mentionExt]}
              disabled={serviceBatch.isPending}
              editorClassName="min-h-24"
            />
            {unknownMentions.length > 0 ? (
              <p role="alert" className="text-xs text-warning-text">
                Sebutan tidak ada dalam unit terpilih:{' '}
                {unknownMentions.map((m) => `@${m}`).join(', ')}
              </p>
            ) : null}
          </div>

          {error ? (
            <p role="alert" className="text-sm text-destructive-text">
              {error}
            </p>
          ) : null}
        </form>
      </FormDialogShell>

      {noteRow ? (
        <UnitNoteDialog
          open
          onOpenChange={(next) => {
            if (!next) setNoteSerialId(null);
          }}
          title={`Catatan servis · ${serialLabel(noteRow.unit)}`}
          serial={noteRow.unit.serial}
          serial2={noteRow.unit.serial2 ?? null}
          itemLabel={noteRow.unit.itemLabel}
          initialNote={noteRow.message}
          busy={serviceBatch.isPending}
          onSave={(message) => updateRow(noteRow.unit.serialId, { message })}
        />
      ) : null}

      {photoRow ? (
        <UnitPhotoDialog
          open
          onOpenChange={(next) => {
            if (!next) setPhotoSerialId(null);
          }}
          serial={photoRow.unit.serial}
          serial2={photoRow.unit.serial2 ?? null}
          itemLabel={photoRow.unit.itemLabel}
          initialPhotoIds={photoRow.photoIds}
          maxPhotos={SERIAL_REPORT_LIMITS.unitPhotosMax}
          busy={serviceBatch.isPending}
          onSave={(photoIds) => updateRow(photoRow.unit.serialId, { photoIds })}
        />
      ) : null}

      <AlertDialog open={confirmBroken} onOpenChange={setConfirmBroken}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Nyatakan {brokenRows.length} Serial Number rusak?</AlertDialogTitle>
            <AlertDialogDescription>
              Unit yang dipilih Rusak bersifat final dan tidak bisa dibuka lagi. Satu email
              pemberitahuan akan dikirim ke penerima peringatan beserta tautan baca-saja ke laporan
              ini.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              variant="soft"
              color="destructive"
              onClick={() => {
                setConfirmBroken(false);
                void executeSubmit();
              }}
            >
              Ya, nyatakan rusak
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
