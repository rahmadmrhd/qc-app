import { QC_FORM_LIMITS } from '@shared/qc-form';
import { Check, X } from 'lucide-react';
import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import type { StagingRow } from '../lib/draft';
import {
  failNoteProblem,
  type QcVerdict,
  rowFailNote,
  rowVerdict,
  VERDICT_LABEL,
} from '../lib/qc-form';

/** Konsekuensi "Tidak lolos" (satu kalimat dipakai di semua tempat tombol hasil muncul). */
export const FAIL_REPORT_HINT = 'Tidak lolos akan membuat laporan rusak saat simpan.';

export interface VerdictToggleProps {
  value: QcVerdict;
  onChange: (verdict: QcVerdict) => void;
  disabled?: boolean;
  /** Kunci ke satu hasil (cek ulang massal); tombol lain nonaktif. */
  locked?: QcVerdict | undefined;
  size?: 'sm' | 'default';
  className?: string;
  /** Awalan nama aksesibel tombol (mis. "Baris 3"); kosong = tanpa awalan. */
  label?: string;
}

/** Dua tombol Lolos / Tidak lolos (aria-pressed). Dipakai baris tabel, kartu, dialog, dan Form QC. */
export function VerdictToggle({
  value,
  onChange,
  disabled,
  locked,
  size = 'sm',
  className,
  label,
}: VerdictToggleProps) {
  const prefix = label ? `${label}: ` : '';
  return (
    <fieldset
      className={cn('m-0 flex min-w-0 gap-1.5 border-0 p-0', className)}
      aria-label={`${prefix}Hasil`}
    >
      <Button
        type="button"
        color="success"
        size={size}
        variant={value === 'pass' ? 'solid' : 'outline'}
        aria-pressed={value === 'pass'}
        disabled={disabled || locked !== undefined}
        onClick={() => onChange('pass')}
      >
        <Check aria-hidden /> {VERDICT_LABEL.pass}
      </Button>
      <Button
        type="button"
        color="destructive"
        size={size}
        variant={value === 'fail' ? 'solid' : 'outline'}
        aria-pressed={value === 'fail'}
        disabled={disabled || locked !== undefined}
        onClick={() => onChange('fail')}
      >
        <X aria-hidden /> {VERDICT_LABEL.fail}
      </Button>
    </fieldset>
  );
}

/** Catatan "Tidak lolos" wajib (textarea + pesan); dipakai dialog Form QC dan dialog verifikasi. */
export function FailNoteField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const problem = failNoteProblem('fail', value);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} required>
        Catatan tidak lolos
      </Label>
      <Textarea
        id={id}
        rows={3}
        value={value}
        maxLength={QC_FORM_LIMITS.failNoteMax}
        aria-required="true"
        aria-invalid={problem !== null ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

/** Dialog kecil meminta catatan saat sebuah baris ditandai Tidak lolos. */
export function FailNoteDialog({
  initial,
  onConfirm,
  onCancel,
}: {
  initial: string;
  onConfirm: (note: string) => void;
  onCancel: () => void;
}) {
  const [note, setNote] = useState(initial);
  const problem = failNoteProblem('fail', note);
  return (
    <AlertDialog open onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent size="sm">
        <AlertDialogTitle>Tandai Tidak lolos</AlertDialogTitle>
        <AlertDialogDescription>{FAIL_REPORT_HINT} Isi catatannya dulu.</AlertDialogDescription>
        <FailNoteField id="fail-note-dialog" value={note} onChange={setNote} />
        <AlertDialogFooter>
          <AlertDialogCancel>Batal</AlertDialogCancel>
          <Button
            type="button"
            color="destructive"
            disabled={problem !== null}
            onClick={() => onConfirm(note.trim())}
          >
            Tandai Tidak lolos
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export interface RowVerdictControlProps {
  row: StagingRow;
  /** Form QC wajib tetapi belum diisi: hasil diputuskan lewat form, jadi tombol dikunci. */
  formPending?: boolean;
  disabled?: boolean;
  onChange: (verdict: QcVerdict, failNote: string) => void;
  size?: 'sm' | 'default';
  className?: string;
}

/** Tombol Lolos / Tidak lolos satu baris draf; Tidak lolos meminta catatan lebih dulu. */
export function RowVerdictControl({
  row,
  formPending,
  disabled,
  onChange,
  size = 'sm',
  className,
}: RowVerdictControlProps) {
  const [asking, setAsking] = useState(false);
  const verdict = rowVerdict(row);
  return (
    <div className={className} title={formPending ? 'Isi Form QC dulu' : FAIL_REPORT_HINT}>
      <VerdictToggle
        value={verdict}
        size={size}
        label={row.serial}
        disabled={disabled || formPending}
        onChange={(next) => {
          if (next === 'pass') onChange('pass', '');
          else setAsking(true);
        }}
      />
      {asking ? (
        <FailNoteDialog
          initial={rowFailNote(row)}
          onCancel={() => setAsking(false)}
          onConfirm={(note) => {
            setAsking(false);
            onChange('fail', note);
          }}
        />
      ) : null}
    </div>
  );
}
