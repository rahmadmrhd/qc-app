import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { PhotoAddMenu, type PhotoAddTriggers } from './proof-photo-adder';

export interface VerifyFooterProps {
  /** Petunjuk/penghalang di atas tombol (warna peringatan bila `blocked`). */
  status: ReactNode;
  blocked: boolean;
  backLabel: string;
  nextLabel: string;
  onBack: () => void;
  onNext: () => void;
  /** Ada = tombol "Tambah foto" di tengah (langkah Verifikasi); tanpa = dua tombol saja. */
  photoTriggers?: PhotoAddTriggers | null;
}

/**
 * Isi footer SATU-SATUNYA untuk langkah Verifikasi di dialog scanner wajib foto (`StrictScanDialog`) dan dialog Form QC
 * (`QcFormDialog`): petunjuk, lalu [Batal/Kembali] [Tambah foto] [Simpan/Lanjut]. Pembungkusnya (AlertDialogFooter,
 * DialogFooter, atau StickyActionBar inline) tetap milik tiap dialog.
 */
export function VerifyFooterContent({
  status,
  blocked,
  backLabel,
  nextLabel,
  onBack,
  onNext,
  photoTriggers,
}: VerifyFooterProps) {
  return (
    <>
      <p
        role="status"
        className={cn('px-4 pt-3 text-xs', blocked ? 'text-warning-text' : 'text-muted-foreground')}
      >
        {status}
      </p>
      <div className={cn('grid w-full gap-2 p-4', photoTriggers ? 'grid-cols-3' : 'grid-cols-2')}>
        <Button
          type="button"
          variant="outline"
          color="primary"
          size="lg"
          className="h-11"
          onClick={onBack}
        >
          {backLabel}
        </Button>
        {photoTriggers ? (
          <PhotoAddMenu triggers={photoTriggers} size="lg" className="h-11 px-2" />
        ) : null}
        <Button type="button" size="lg" className="h-11" disabled={blocked} onClick={onNext}>
          {nextLabel}
        </Button>
      </div>
    </>
  );
}
