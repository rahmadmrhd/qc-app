import { formatBuLabel } from '@shared/business-units';
import type { SerialItemQcFormDto } from '@shared/contract';
import { useQuery } from '@tanstack/react-query';
import { type RefObject, useCallback, useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import type { BarcodeEngine } from '../lib/barcode-engine';
import { DRAFT_FULL_NOTE } from '../lib/draft';
import { unlockScanAudio } from '../lib/scan-feedback';
import type { IsKnown } from '../lib/scan-table';
import type { ProofSession } from '../lib/use-proof-uploads';
import { serialLookupManyQueryOptions } from '../queries';
import { QcFormDialog } from './qc-form-dialog';
import { ScanStep, type StrictInfo, type StrictScanResult } from './strict-scan-dialog';

/** Konteks Tipe berform bagi pemindaian: definisi form terbaru serta item dan BU yang dipakai memuat stiker. */
export interface QcScanContext {
  /** Definisi form aktif terbaru dari `serials.itemOptions`; bila tak ada, `lookupMany` (`match.qcForm`) dipakai sebagai cadangan. */
  definition?: SerialItemQcFormDto | undefined;
  itemId: string;
  buId: string;
  /** Pilihan stiker bawaan rombongan (jumlah per stiker); `null` = belum diubah (semua yang berlaku). */
  stickerChoice?: ReadonlyMap<string, number> | null;
  /** Nama stiker bawaan (cadangan bila daftar stiker belum termuat/gagal). */
  stickerNames?: ReadonlyMap<string, string>;
}

export interface QcScanDialogProps {
  /** Ada = langsung ke dialog form (serial sudah diketik/ditempel/dipindai fisik); tidak ada = mulai dari scan kamera. */
  initialSerial?: string | undefined;
  /** Tipe pair: SN 2 yang menyertai `initialSerial`. */
  initialSerial2?: string | undefined;
  info: StrictInfo;
  qc: QcScanContext;
  /** Kunci pemilik unggahan sesi ini (kelak `clientId` baris). */
  ownerId: string;
  proof: ProofSession;
  isKnown: IsKnown;
  /** Dipanggil SAAT "Tambahkan ke draft"; foto sudah milik baris itu (tidak dibuang dialog). */
  onConfirm: (result: StrictScanResult) => void;
  capacity?: (() => number) | undefined;
  onClose: () => void;
  /** Disuntik tes. */
  createEngine?: () => Promise<BarcodeEngine>;
  now?: () => number;
}

/**
 * Alur scan Tipe berform (menggantikan `StrictScanDialog` untuk Tipe ini): scan kamera satu serial (Tipe pair:
 * pasangan SN 1 lalu SN 2) lalu `QcFormDialog` (Form QC, Foto bukti, Stiker, Hasil). Serial yang sudah diketik atau
 * dipindai fisik langsung membuka dialog form.
 */
export function QcScanDialog({
  initialSerial,
  initialSerial2,
  info,
  qc,
  ownerId,
  proof,
  isKnown,
  onConfirm,
  capacity,
  onClose,
  createEngine,
  now,
}: QcScanDialogProps) {
  const isPair = info.serialCount === 2;
  const [serials, setSerials] = useState<string[] | null>(() =>
    initialSerial === undefined
      ? null
      : [initialSerial, ...(isPair && initialSerial2 ? [initialSerial2] : [])],
  );
  const [full, setFull] = useState(() => capacity !== undefined && capacity() <= 0);
  const isKnownRef = useRef(isKnown);
  isKnownRef.current = isKnown;
  const capacityRef = useRef(capacity);
  capacityRef.current = capacity;

  const onScanned = useCallback((serial: string, serial2?: string) => {
    // Draft penuh: tolak sebelum pengguna sempat mengisi form dan memotret.
    if (capacityRef.current && capacityRef.current() <= 0) {
      setFull(true);
      return;
    }
    setSerials([serial, ...(serial2 ? [serial2] : [])]);
  }, []);

  // Cek ulang langsung saat scan: bila serial sudah tercatat untuk Tipe yang sama dan punya hasil Form QC, bawa
  // jawabannya sebagai nilai awal (versi terbaru, verdict diisi ulang). Gagal jaringan = lanjut sebagai form kosong.
  const lookup = useQuery({
    ...serialLookupManyQueryOptions(serials ?? []),
    enabled: serials !== null && !full,
  });

  if (serials !== null && !full) {
    if (lookup.isPending && lookup.fetchStatus !== 'paused') return null;
    const match = lookup.data?.found.find((entry) => entry.itemId === qc.itemId);
    const definition = qc.definition ?? match?.qcForm;
    if (!definition) return null;
    // Serial yang sudah tercatat = cek ulang: BU dibatasi `recheckBuIds` (bawaan BU saat ini bila termasuk).
    const keepsDefaultBu = match === undefined || match.recheckBuIds.includes(qc.buId);
    const recheckBu =
      match && !keepsDefaultBu
        ? match.recheckBuIds.includes(match.buId)
          ? { id: match.buId, label: formatBuLabel({ code: match.buCode, name: match.buName }) }
          : { id: '', label: '' }
        : { id: qc.buId, label: info.buLabel };
    return (
      <QcFormDialog
        item={{
          itemId: qc.itemId,
          itemLabel: info.itemLabel,
          buId: recheckBu.id,
          buLabel: recheckBu.label,
          locationLabel: info.locationLabel,
        }}
        verify={{
          testDate: info.testDate,
          locationId: info.locationId ?? '',
          locationLabel: info.locationLabel,
          sample: info.sample ?? false,
          note: info.note ?? '',
          ...(match
            ? {
                recheckSerialId: match.id,
                recheckBuIds: match.recheckBuIds,
                currentBu: { id: match.buId, code: match.buCode, name: match.buName },
              }
            : {}),
        }}
        isKnown={isKnown}
        serials={serials}
        definition={definition}
        recheckSeed={match?.qcResult}
        proofMin={info.proofMin}
        initialStickers={match ? new Map() : (qc.stickerChoice ?? null)}
        initialStickerNames={match ? undefined : qc.stickerNames}
        proof={proof}
        ownerId={ownerId}
        stamp={info.stamp}
        onCancel={onClose}
        onDone={(result) => {
          const [serial, serial2] = result.serials ?? serials;
          const edited = result.info;
          onConfirm({
            clientId: ownerId,
            serial: serial ?? '',
            ...(serial2 !== undefined ? { serial2 } : {}),
            testDate: edited?.testDate ?? info.testDate,
            locationId: edited?.locationId ?? info.locationId ?? '',
            locationLabel: edited?.locationLabel ?? info.locationLabel,
            sample: edited?.sample ?? info.sample ?? false,
            note: edited?.note ?? info.note ?? '',
            ...(edited ? { buId: edited.buId, buLabel: edited.buLabel } : {}),
            photos: result.photos,
            qcForm: result.qcForm,
            stickers: result.stickers,
          });
          onClose();
        }}
      />
    );
  }

  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <ScanShell
        full={full}
        pair={isPair}
        itemId={qc.itemId}
        isKnownRef={isKnownRef}
        onScanned={onScanned}
        onClose={onClose}
        createEngine={createEngine}
        now={now}
      />
    </AlertDialog>
  );
}

function ScanShell({
  full,
  pair,
  itemId,
  isKnownRef,
  onScanned,
  onClose,
  createEngine,
  now,
}: {
  full: boolean;
  pair: boolean;
  itemId: string;
  isKnownRef: RefObject<IsKnown>;
  onScanned: (serial: string, serial2?: string) => void;
  onClose: () => void;
  createEngine?: (() => Promise<BarcodeEngine>) | undefined;
  now?: (() => number) | undefined;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  return (
    <AlertDialogContent
      ref={contentRef}
      size="full"
      // Fokus awal ke cangkang dialog: papan ketik ponsel tidak muncul dan fokus tetap di dalam dialog.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        contentRef.current?.focus();
      }}
      onEscapeKeyDown={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={unlockScanAudio}
      onClick={unlockScanAudio}
      onTouchEnd={unlockScanAudio}
    >
      {full ? (
        <>
          <div className="space-y-2 p-4">
            <AlertDialogTitle>Draft penuh</AlertDialogTitle>
            <AlertDialogDescription data-testid="qc-scan-full">
              {DRAFT_FULL_NOTE}
            </AlertDialogDescription>
          </div>
          <AlertDialogFooter>
            <Button type="button" onClick={onClose}>
              Tutup
            </Button>
          </AlertDialogFooter>
        </>
      ) : (
        <>
          <AlertDialogTitle className="sr-only">Scan serial Tipe berform</AlertDialogTitle>
          <AlertDialogDescription className="sr-only">
            Arahkan kamera ke satu QR atau barcode. Setelah terbaca, lanjut mengisi Form QC.
          </AlertDialogDescription>
          <ScanStep
            pair={pair}
            itemId={itemId}
            isKnownRef={isKnownRef}
            onScanned={onScanned}
            onCancel={onClose}
            createEngine={createEngine}
            now={now}
          />
        </>
      )}
    </AlertDialogContent>
  );
}
