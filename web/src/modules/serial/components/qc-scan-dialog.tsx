import { formatBuLabel } from '@shared/business-units';
import type { SerialExistingDto, SerialItemQcFormDto } from '@shared/contract';
import { useQuery } from '@tanstack/react-query';
import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import type { BarcodeEngine } from '../lib/barcode-engine';
import { DRAFT_FULL_NOTE } from '../lib/draft';
import type { IsKnown } from '../lib/scan-table';
import type { ProofSession } from '../lib/use-proof-uploads';
import { serialLookupManyQueryOptions } from '../queries';
import { QcDialogShell, QcFormContent } from './qc-form-dialog';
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
 * Alur scan Tipe berform (menggantikan `StrictScanDialog` untuk Tipe ini) dalam SATU dialog yang tidak pernah
 * ditutup-dibuka antar langkah: Scan kamera (Tipe pair: pasangan SN 1 lalu SN 2) -> Isi Form QC -> Verifikasi. Serial
 * yang sudah diketik atau dipindai fisik langsung masuk ke langkah Form QC. Sambil menunggu pencarian serial yang
 * sudah ada, dialog menampilkan kerangka di cangkang yang sama (tanpa jeda kosong).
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
  const closeRef = useRef<(() => void) | null>(null);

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

  const loading = serials !== null && !full && lookup.isPending && lookup.fetchStatus !== 'paused';
  const match =
    serials !== null && !loading
      ? lookup.data?.found.find((entry) => entry.itemId === qc.itemId)
      : undefined;
  const definition = qc.definition ?? match?.qcForm;
  const formReady = serials !== null && !full && !loading && definition !== undefined;
  const scanning = serials === null || full;

  // Selama bukan langkah form, Esc/klik luar/X menutup dialog; langkah form mengambil alih lewat `QcFormContent`.
  useLayoutEffect(() => {
    if (!formReady) closeRef.current = onClose;
  });

  return (
    <QcDialogShell size={scanning ? 'full' : 'full-on-phone'} closeRef={closeRef}>
      {full ? (
        <>
          <div className="space-y-2 p-4">
            <DialogTitle>Draft penuh</DialogTitle>
            <DialogDescription data-testid="qc-scan-full">{DRAFT_FULL_NOTE}</DialogDescription>
          </div>
          <DialogFooter className="mx-0 mb-0 shrink-0 rounded-none p-4">
            <Button type="button" onClick={onClose}>
              Tutup
            </Button>
          </DialogFooter>
        </>
      ) : serials === null ? (
        <>
          <DialogTitle className="sr-only">Scan serial Tipe berform</DialogTitle>
          <DialogDescription className="sr-only">
            Arahkan kamera ke satu QR atau barcode. Setelah terbaca, lanjut mengisi Form QC.
          </DialogDescription>
          <ScanStep
            pair={isPair}
            itemId={qc.itemId}
            rejectRecorded={info.rejectRecorded}
            isKnownRef={isKnownRef}
            onScanned={onScanned}
            onCancel={onClose}
            createEngine={createEngine}
            now={now}
          />
        </>
      ) : formReady && definition ? (
        <QcScanForm
          serials={serials}
          definition={definition}
          // Catat Baru: yang tercatat di BU lain dipindahkan sebagai baris baru, bukan diisi sebagai cek ulang.
          match={info.rejectRecorded ? undefined : match}
          info={info}
          qc={qc}
          ownerId={ownerId}
          proof={proof}
          isKnown={isKnown}
          onConfirm={onConfirm}
          onClose={onClose}
          closeRef={closeRef}
        />
      ) : (
        <>
          <DialogTitle className="sr-only">Memuat Form QC</DialogTitle>
          <DialogDescription className="sr-only">
            Memeriksa serial dan memuat Form QC.
          </DialogDescription>
          <div role="status" data-testid="qc-scan-loading" className="min-h-0 flex-1 space-y-3 p-4">
            <div className="h-5 w-2/3 animate-pulse rounded bg-muted" />
            <div className="h-4 w-1/2 animate-pulse rounded bg-muted" />
            <div className="h-24 w-full animate-pulse rounded bg-muted" />
            {loading ? null : (
              <p className="text-sm text-destructive-text">
                Form QC untuk Tipe ini tidak ditemukan.
              </p>
            )}
          </div>
          <DialogFooter className="mx-0 mb-0 shrink-0 rounded-none p-4">
            <Button type="button" variant="outline" color="secondary" onClick={onClose}>
              Batal
            </Button>
          </DialogFooter>
        </>
      )}
    </QcDialogShell>
  );
}

function QcScanForm({
  serials,
  definition,
  match,
  info,
  qc,
  ownerId,
  proof,
  isKnown,
  onConfirm,
  onClose,
  closeRef,
}: {
  serials: string[];
  definition: SerialItemQcFormDto;
  match: SerialExistingDto | undefined;
  info: StrictInfo;
  qc: QcScanContext;
  ownerId: string;
  proof: ProofSession;
  isKnown: IsKnown;
  onConfirm: (result: StrictScanResult) => void;
  onClose: () => void;
  closeRef: RefObject<(() => void) | null>;
}) {
  // Serial yang sudah tercatat = cek ulang: BU dibatasi `recheckBuIds` (bawaan BU saat ini bila termasuk).
  const keepsDefaultBu = match === undefined || match.recheckBuIds.includes(qc.buId);
  const recheckBu =
    match && !keepsDefaultBu
      ? match.recheckBuIds.includes(match.buId)
        ? { id: match.buId, label: formatBuLabel({ code: match.buCode, name: match.buName }) }
        : { id: '', label: '' }
      : { id: qc.buId, label: info.buLabel };
  return (
    <QcFormContent
      closeRef={closeRef}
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
