import { SERIAL_LIMITS, SERIAL_REPORT_LIMITS } from '@shared/serials';
import { useRef, useState } from 'react';
import { FieldError } from '@/components/field-error';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { describeError } from '@/lib/api/describe-error';
import { newUuid } from '@/lib/uuid';
import { todayWib } from '../lib/locations';
import { buildReportInputs, type FailedUnit } from '../lib/qc-form';
import { discardProofPhotos, useCreateSerialReport } from '../queries';
import { ReportPhotoGallery } from './report-photo-gallery';

export interface QcReportDialogProps {
  /** Unit "Tidak lolos" yang baru saja tersimpan (id serial hasil `saveBatch`). */
  units: readonly FailedUnit[];
  /** Selesai (laporan dibuat atau dilewati): pemanggil melanjutkan alur Simpan. `created` = jumlah laporan yang dibuat. */
  onClose: (created: number) => void;
}

/**
 * Dialog laporan rusak untuk semua unit "Tidak lolos" pada satu simpanan: satu catatan laporan (wajib) dan foto
 * tambahan (opsional), lalu memakai rute laporan banyak unit yang sudah ada (`serialReports.create`; satu laporan per
 * Business Unit, catatan tiap unit = catatan tidak lolos dari form). Gagal = tetap terbuka agar bisa diulang;
 * "Lewati" menutup tanpa laporan (unit tetap tersimpan, dapat dilaporkan lewat Lapor Rusak).
 */
export function QcReportDialog({ units, onClose }: QcReportDialogProps) {
  const create = useCreateSerialReport();
  const today = todayWib();
  const [note, setNote] = useState('');
  const [openedOn, setOpenedOn] = useState(today);
  const [photoIds, setPhotoIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // clientId per laporan dibuat sekali per pembukaan (ulang setelah gagal = idempoten di server).
  const clientIds = useRef<string[]>([]);
  const newClientId = (() => {
    let at = 0;
    return () => {
      const known = clientIds.current[at];
      at += 1;
      if (known !== undefined) return known;
      const fresh = newUuid();
      clientIds.current.push(fresh);
      return fresh;
    };
  })();

  const noteTooLong = [...note].length > SERIAL_LIMITS.messageMax;
  const dateInvalid = openedOn === '' || openedOn > today;
  const canSubmit =
    !create.isPending && !busy && note.trim() !== '' && !noteTooLong && !dateInvalid;

  async function submit() {
    if (!canSubmit) return;
    setError(null);
    const inputs = buildReportInputs(units, { note: note.trim(), openedOn, photoIds, newClientId });
    let created = 0;
    try {
      for (const input of inputs) {
        await create.mutateAsync(input);
        created += 1;
      }
    } catch (caught) {
      setError(
        created > 0
          ? `${created} laporan sudah dibuat, sisanya gagal: ${describeError(caught)}`
          : describeError(caught),
      );
      return;
    }
    onClose(created);
  }

  function skip() {
    if (photoIds.length > 0) void discardProofPhotos(photoIds);
    onClose(0);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !create.isPending && skip()}>
      <DialogContent size="full-on-phone" className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {units.length === 1
              ? 'Buat laporan rusak untuk 1 unit'
              : `Buat laporan rusak untuk ${units.length} unit`}
          </DialogTitle>
          <DialogDescription>
            Unit berikut dinyatakan Tidak lolos pada Form QC dan sudah tersimpan. Satu laporan dapat
            mencakup hingga {SERIAL_REPORT_LIMITS.unitsMax} unit dalam satu Business Unit.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
          <ul className="space-y-2" aria-label="Unit Tidak lolos">
            {units.map((unit) => (
              <li key={unit.serialId} className="rounded-lg border p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-medium">
                    {unit.serial2 ? `${unit.serial} / ${unit.serial2}` : unit.serial}
                  </span>
                  <Badge variant="soft" color="destructive">
                    Tidak lolos
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {[unit.itemLabel, unit.buLabel].filter((part) => part !== '').join(' · ')}
                </p>
                <p className="mt-1 text-muted-foreground">{unit.failNote}</p>
              </li>
            ))}
          </ul>
          <div className="space-y-1.5">
            <Label htmlFor="qc-report-note" required>
              Catatan laporan
            </Label>
            <Textarea
              id="qc-report-note"
              rows={3}
              value={note}
              aria-required="true"
              aria-invalid={noteTooLong ? true : undefined}
              disabled={create.isPending}
              onChange={(event) => setNote(event.target.value)}
            />
            <FieldError
              errors={[noteTooLong ? `Maksimal ${SERIAL_LIMITS.messageMax} karakter` : undefined]}
            />
          </div>
          <ReportPhotoGallery
            reportPhotoIds={photoIds}
            unitPhotos={[]}
            canEditGlobal={!create.isPending}
            onReportPhotoIdsChange={setPhotoIds}
            onBusyChange={setBusy}
          />
          <div className="space-y-1.5">
            <Label htmlFor="qc-report-date" required>
              Tanggal laporan
            </Label>
            <Input
              id="qc-report-date"
              type="date"
              max={today}
              value={openedOn}
              disabled={create.isPending}
              className="max-w-44"
              aria-invalid={dateInvalid ? true : undefined}
              onChange={(event) => setOpenedOn(event.target.value)}
            />
            <FieldError
              errors={[openedOn > today ? 'Tanggal tidak boleh di masa depan' : undefined]}
            />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive-text">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            color="secondary"
            disabled={create.isPending || busy}
            onClick={skip}
          >
            Lewati
          </Button>
          <Button type="button" color="primary" disabled={!canSubmit} onClick={() => void submit()}>
            {create.isPending ? 'Membuat laporan…' : 'Buat laporan'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
