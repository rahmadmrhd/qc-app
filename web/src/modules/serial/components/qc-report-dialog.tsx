import { SERIAL_LIMITS, SERIAL_REPORT_LIMITS } from '@shared/serials';
import { useState } from 'react';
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
import { todayWib } from '../lib/locations';
import type { PendingFailedUnit, QcReportFormData } from '../lib/qc-form';
import { ReportPhotoGallery } from './report-photo-gallery';

export interface QcReportDialogProps {
  /** Baris draf "Tidak lolos" (baru maupun cek ulang) yang wajib dibuatkan laporan sebelum disimpan. */
  units: readonly PendingFailedUnit[];
  /** Nilai awal (mis. saat mengulang kirim sesudah gangguan jaringan). */
  initial?: QcReportFormData | null;
  /** Pengguna melengkapi laporan dan melanjutkan proses Simpan. */
  onConfirm: (data: QcReportFormData) => void;
  /** Batal/tutup: tidak ada serial yang disimpan dan draft tetap utuh. */
  onCancel: () => void;
}

/**
 * Dialog laporan rusak wajib sebelum menyimpan baris baru Form QC "Tidak lolos" (keputusan pemilik 2026-12-18).
 * Tanpa tombol Lewati: membatalkan atau menutup dialog membatalkan Simpan dan menjaga seluruh draft tetap utuh.
 */
export function QcReportDialog({ units, initial, onConfirm, onCancel }: QcReportDialogProps) {
  const today = todayWib();
  const minDate = units.reduce((max, unit) => (unit.testDate > max ? unit.testDate : max), '');
  const [note, setNote] = useState(initial?.note ?? '');
  const [openedOn, setOpenedOn] = useState(initial?.openedOn ?? today);
  const [photoIds, setPhotoIds] = useState<string[]>(initial?.photoIds ?? []);
  const [busy, setBusy] = useState(false);

  const noteTooLong = [...note].length > SERIAL_LIMITS.messageMax;
  const dateInFuture = openedOn > today;
  const dateBeforeTest = minDate !== '' && openedOn !== '' && openedOn < minDate;
  const dateInvalid = openedOn === '' || dateInFuture || dateBeforeTest;
  const canSubmit = !busy && note.trim() !== '' && !noteTooLong && !dateInvalid;

  function submit() {
    if (!canSubmit) return;
    onConfirm({ note: note.trim(), openedOn, photoIds });
  }

  const dateError = dateInFuture
    ? 'Tanggal tidak boleh di masa depan'
    : dateBeforeTest
      ? `Tanggal laporan tidak boleh sebelum tanggal uji (${minDate})`
      : undefined;

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent size="full-on-phone" className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {units.length === 1
              ? 'Laporan rusak wajib untuk 1 unit'
              : `Laporan rusak wajib untuk ${units.length} unit`}
          </DialogTitle>
          <DialogDescription>
            Unit berikut dinyatakan Tidak lolos pada Form QC dan wajib dibuatkan laporan rusak
            sebelum disimpan. Jika dibatalkan, tidak ada serial yang disimpan dan draft tetap utuh.
            Satu laporan mencakup hingga {SERIAL_REPORT_LIMITS.unitsMax} unit dalam satu Business
            Unit.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <ul className="space-y-2" aria-label="Unit Tidak lolos">
            {units.map((unit) => (
              <li key={unit.clientId} className="rounded-lg border p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-medium">
                    {unit.serial2 ? `${unit.serial} / ${unit.serial2}` : unit.serial}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {unit.isExisting ? (
                      <Badge variant="outline" color="primary">
                        Cek ulang
                      </Badge>
                    ) : null}
                    <Badge variant="soft" color="destructive">
                      Tidak lolos
                    </Badge>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  {[unit.itemLabel, unit.buLabel].filter((part) => part !== '').join(' · ')}
                </p>
                {unit.ignoredTargetBuLabel ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Pindah BU ke {unit.ignoredTargetBuLabel} diabaikan karena hasil Tidak lolos
                    tetap di BU saat ini.
                  </p>
                ) : null}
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
              onChange={(event) => setNote(event.target.value)}
            />
            <FieldError
              errors={[noteTooLong ? `Maksimal ${SERIAL_LIMITS.messageMax} karakter` : undefined]}
            />
          </div>
          <ReportPhotoGallery
            reportPhotoIds={photoIds}
            unitPhotos={[]}
            canEditGlobal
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
              min={minDate || undefined}
              max={today}
              value={openedOn}
              className="max-w-44"
              aria-invalid={dateInvalid ? true : undefined}
              onChange={(event) => setOpenedOn(event.target.value)}
            />
            <FieldError errors={[dateError]} />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" color="secondary" onClick={onCancel}>
            Batal
          </Button>
          <Button type="button" color="primary" disabled={!canSubmit} onClick={submit}>
            Buat laporan & simpan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
