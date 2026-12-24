import { lazy, Suspense } from 'react';
import type { StrictScan } from './camera-scan-button';

const StrictScanDialog = lazy(() =>
  import('./strict-scan-dialog').then((module) => ({ default: module.StrictScanDialog })),
);
const QcScanDialog = lazy(() =>
  import('./qc-scan-dialog').then((module) => ({ default: module.QcScanDialog })),
);

export interface StrictScanHostProps {
  strict: StrictScan;
  /** Kunci pemilik unggahan sesi ini. */
  ownerId: string;
  onClose: () => void;
  initialSerial?: string | undefined;
  initialSerial2?: string | undefined;
}

/**
 * Satu tempat memilih dialog scan "satu serial per kali": Tipe berform (`strict.qc`) membuka `QcScanDialog` (scan lalu
 * Form QC), Tipe wajib foto biasa membuka `StrictScanDialog`. Dipakai tombol kamera dan kolom scan.
 */
export function StrictScanHost({
  strict,
  ownerId,
  onClose,
  initialSerial,
  initialSerial2,
}: StrictScanHostProps) {
  return (
    <Suspense fallback={null}>
      {strict.qc ? (
        <QcScanDialog
          info={strict.info}
          qc={strict.qc}
          ownerId={ownerId}
          proof={strict.proof}
          isKnown={strict.isKnown}
          onConfirm={strict.onConfirm}
          capacity={strict.capacity}
          initialSerial={initialSerial}
          initialSerial2={initialSerial2}
          onClose={onClose}
        />
      ) : (
        <StrictScanDialog
          open
          onOpenChange={(open) => {
            if (!open) onClose();
          }}
          initialSerial={initialSerial}
          initialSerial2={initialSerial2}
          info={strict.info}
          ownerId={ownerId}
          proof={strict.proof}
          isKnown={strict.isKnown}
          onConfirm={strict.onConfirm}
          capacity={strict.capacity}
        />
      )}
    </Suspense>
  );
}
