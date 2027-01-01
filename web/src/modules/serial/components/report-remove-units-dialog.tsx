import type { SerialReportUnitDto } from '@shared/contract';
import { SERIAL_REPORT_LIMITS } from '@shared/serials';
import { AlertTriangle } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { FieldError } from '@/components/field-error';
import { FormDialogShell } from '@/components/form-dialog-shell';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { newUuid } from '@/lib/uuid';
import { serialLabel } from '../lib/labels';
import { todayWib } from '../lib/locations';
import { useRemoveSerialReportUnits } from '../queries';
import { UnitChipsList } from './unit-chips-list';

export interface ReportRemoveUnitsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reportId: string;
  units: readonly SerialReportUnitDto[];
  activeUnitCount: number;
  onDone?: () => void;
}

const FORM_ID = 'serial-report-remove-units-form';

/**
 * Dialog Keluarkan Unit (`serial: edit`): mengeluarkan unit yang belum pernah dikirim dan bukan unit aktif terakhir.
 * Unit yang lahir dari LP (`bornFromReport`) akan dihapus lembut dan tidak bisa dipulihkan.
 */
export function ReportRemoveUnitsDialog({
  open,
  onOpenChange,
  reportId,
  units,
  activeUnitCount,
  onDone,
}: ReportRemoveUnitsDialogProps) {
  const today = todayWib();
  const removeUnits = useRemoveSerialReportUnits();

  const [clientId, setClientId] = useState(() => newUuid());
  const [selectedUnits, setSelectedUnits] = useState<SerialReportUnitDto[]>([]);
  const [occurredOn, setOccurredOn] = useState(today);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setClientId(newUuid());
    setSelectedUnits([...units]);
    setOccurredOn(todayWib());
    setReason('');
    setError(null);
    setFieldErrors({});
  }, [open, units]);

  const wouldEmptyReport = selectedUnits.length >= activeUnitCount;
  const bornUnits = selectedUnits.filter((u) => u.bornFromReport);
  const dateInvalid = occurredOn === '' || occurredOn > today;
  const submitDisabled =
    removeUnits.isPending ||
    selectedUnits.length === 0 ||
    wouldEmptyReport ||
    dateInvalid ||
    reason.trim() === '' ||
    [...reason].length > SERIAL_REPORT_LIMITS.removeReasonMax;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitDisabled) return;
    setError(null);
    setFieldErrors({});
    try {
      await removeUnits.mutateAsync({
        id: reportId,
        clientId,
        occurredOn,
        reason: reason.trim(),
        serialIds: selectedUnits.map((u) => u.serialId),
      });
      setClientId(newUuid());
      toast.success(`${selectedUnits.length} Serial Number dikeluarkan dari laporan`);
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
        if (!removeUnits.isPending) onOpenChange(next);
      }}
      formId={FORM_ID}
      size="lg"
      title={`Keluarkan Serial Number (${selectedUnits.length})`}
      description="Serial Number kembali berstatus Lolos, atau Rusak bila sebelumnya memang Rusak. Hanya yang belum pernah dikirim yang boleh dikeluarkan."
      submitting={removeUnits.isPending}
      submitLabel="Keluarkan"
      submitDisabled={submitDisabled}
    >
      <form id={FORM_ID} onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="space-y-1.5">
          <Label>Serial Number yang dikeluarkan</Label>
          <UnitChipsList
            units={selectedUnits.map((u) => ({
              serialId: u.serialId,
              serial: u.serial,
              serial2: u.serial2 ?? null,
              itemLabel: u.itemLabel,
            }))}
            minRemaining={0}
            disabled={removeUnits.isPending}
            onRemove={(serialId) =>
              setSelectedUnits((prev) => prev.filter((u) => u.serialId !== serialId))
            }
          />
          {selectedUnits.length === 0 ? (
            <p role="alert" className="text-xs text-destructive-text">
              Pilih minimal satu unit untuk dikeluarkan.
            </p>
          ) : null}
        </div>

        {wouldEmptyReport ? (
          <p
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive-text"
          >
            Minimal satu unit aktif harus tersisa di laporan. Lepas minimal satu unit di atas dengan
            tombol <span className="font-mono font-bold">×</span> agar dapat melanjutkan.
          </p>
        ) : null}

        {bornUnits.length > 0 ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-md border border-warning-text/40 bg-warning-text/10 p-3 text-xs"
          >
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0 text-warning-text"
              aria-hidden="true"
            />
            <div>
              <p className="font-medium">
                Perhatian: {bornUnits.length} unit baru lahir dari LP ini
              </p>
              <p>
                Mengeluarkan {bornUnits.map((u) => serialLabel(u)).join(', ')} akan menghapus lembut
                (soft delete) nomor serialnya secara permanen dan tidak bisa dipulihkan kembali.
              </p>
            </div>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor="remove-units-date" required>
            Tanggal
          </Label>
          <Input
            id="remove-units-date"
            type="date"
            required
            aria-required="true"
            max={today}
            value={occurredOn}
            disabled={removeUnits.isPending}
            onChange={(e) => setOccurredOn(e.target.value)}
          />
          <FieldError
            errors={[
              occurredOn > today ? 'Tanggal tidak boleh di masa depan' : fieldErrors.occurredOn,
            ]}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="remove-units-reason" required>
            Alasan mengeluarkan unit
          </Label>
          <Textarea
            id="remove-units-reason"
            required
            aria-required="true"
            rows={3}
            maxLength={SERIAL_REPORT_LIMITS.removeReasonMax}
            value={reason}
            disabled={removeUnits.isPending}
            placeholder="Misal: salah scan atau Serial Number tidak jadi bermasalah"
            onChange={(e) => setReason(e.target.value)}
          />
          <FieldError errors={[fieldErrors.reason]} />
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
