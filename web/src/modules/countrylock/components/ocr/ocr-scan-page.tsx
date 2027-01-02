// OCR Scan di ponsel (spek §3.2-§3.4): pilih komputer atau scan QR-nya, antrean yang sama dengan komputer,
// lalu kamera OCR. Komputer sumber kebenaran; tak ada yang disimpan di ponsel selain identitas komputer.

import { OCR_LINK_LIMITS } from '@shared/ocr-link';
import { ScanText } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { ListPage } from '@/components/page/list-page';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import type { OcrRotate } from '../../ocr/ocr-prefs';
import type { OcrFrameInfo } from '../../ocr/use-ocr-scan';
import { type PhoneLinkStatus, usePhoneLink } from '../../use-phone-link';
import { CredentialSection } from '../workbench/credential-section';
import { ComputerPicker } from './computer-picker';
import { LabelFormatDialog } from './label-format-dialog';
import { OcrCameraPanel, type OcrCameraPanelProps } from './ocr-camera-panel';
import { QrConnectDialog, type QrConnectDialogProps } from './qr-connect-dialog';

const STATUS_TEXT: Record<PhoneLinkStatus, string> = {
  idle: '',
  connecting: 'Menyambungkan...',
  connected: 'Terhubung',
  reconnecting: 'Menyambungkan lagi',
  limit: `Akun ini sudah dipakai di ${OCR_LINK_LIMITS.phonesPerUser} ponsel`,
  lost: 'Komputer offline atau sambungan sudah diputus. Scan QR lagi bila perlu.',
  replaced: 'Diambil alih ponsel lain',
  denied: 'Tidak diizinkan. Masuk lagi atau minta akses Country Lock.',
};

// Teks bawaan panel berbicara soal antrean desktop; di ponsel hasilnya baru dikirim.
const PHASE_TEXT = {
  added: 'Terbaca, dikirim ke komputer',
  exists: 'Sudah ada atau masih dikirim',
  outdated: 'Versi lama. Muat ulang halaman.',
};

export type OcrScanPageProps = Pick<
  OcrCameraPanelProps,
  'createEngine' | 'captureFrame' | 'frameIntervalMs'
> &
  Pick<QrConnectDialogProps, 'createBarcodeEngine'> & {
    /** Kode sambungan dari tautan QR. */
    code?: string;
    /** Membuang `code` dari alamat. */
    onCodeUsed?(): void;
  };

function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    let cancelled = false;
    const acquire = () => {
      if (document.hidden) return;
      navigator.wakeLock
        .request('screen')
        .then((next) => {
          if (cancelled) void next.release();
          else lock = next;
        })
        .catch(() => undefined);
    };
    acquire();
    // Kunci dilepas peramban saat tab tersembunyi.
    document.addEventListener('visibilitychange', acquire);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release();
    };
  }, [active]);
}

export function OcrScanPage({
  code,
  onCodeUsed,
  createBarcodeEngine,
  ...engineProps
}: OcrScanPageProps) {
  const link = usePhoneLink();
  const { snapshot, status, target, send, claim } = link;
  const [camera, setCamera] = useState(false);
  const [takenOver, setTakenOver] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(true);
  const [cameraId, setCameraId] = useState('');
  const [rotate, setRotate] = useState<OcrRotate>(0);
  const [frame, setFrame] = useState<OcrFrameInfo | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useUnsavedChanges(link.sending > 0);
  useWakeLock(camera);

  // Sekali per kode (ref bertahan lewat StrictMode).
  const claimedRef = useRef('');
  const onCodeUsedRef = useRef(onCodeUsed);
  onCodeUsedRef.current = onCodeUsed;
  useEffect(() => {
    if (code === undefined || claimedRef.current === code) return;
    claimedRef.current = code;
    onCodeUsedRef.current?.();
    void claim(code);
  }, [code, claim]);

  // Satu kamera pada satu waktu (spek §3.4): komputer memilih kameranya sendiri = kamera ponsel ditutup.
  const sourceRef = useRef(snapshot?.source);
  const snapshotRef = useRef(snapshot);
  const resumeRef = useRef(false);
  // Harus sebelum efek potret: `ready` dan potret bisa tiba pada render yang sama.
  useEffect(() => {
    if (link.readies > 0) resumeRef.current = true;
  }, [link.readies]);
  useEffect(() => {
    if (snapshot === snapshotRef.current) return;
    snapshotRef.current = snapshot;
    const before = sourceRef.current;
    sourceRef.current = snapshot?.source;
    const resume = resumeRef.current;
    resumeRef.current = false;
    if (!camera) return;
    if (before === 'phone' && snapshot?.source === 'computer') {
      setCamera(false);
      send({ type: 'camera', open: false });
      setTakenOver(true);
    } else if (resume && snapshot?.source === 'phone') {
      // Komputer lupa kamera ponsel terbuka selama putus.
      send({ type: 'camera', open: true });
    }
  }, [snapshot, camera, send]);

  const gone = target === null || status === 'replaced' || status === 'denied';
  useEffect(() => {
    if (gone) {
      setCamera(false);
      setTakenOver(false);
    }
  }, [gone]);

  function openCamera() {
    setFrame(null);
    setTakenOver(false);
    send({ type: 'camera', open: true });
    setCamera(true);
  }

  function closeCamera() {
    setCamera(false);
    send({ type: 'camera', open: false });
  }

  const session = snapshot?.session ?? '';
  const total = snapshot ? snapshot.rows.length + snapshot.more : 0;

  return (
    <ListPage title="OCR Scan">
      <div className="space-y-4">
        {link.error ? (
          <Alert color="destructive">
            <AlertDescription>{link.error}</AlertDescription>
          </Alert>
        ) : null}

        {target === null ? (
          <ComputerPicker onPick={link.setTarget} onScanQr={() => setQrOpen(true)} />
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 rounded-lg border bg-card p-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{target.name}</p>
                <p role="status" className="text-xs text-muted-foreground">
                  {snapshot ? `Mode ${snapshot.mode === 'multi' ? 'Multi' : 'Tunggal'} · ` : ''}
                  {STATUS_TEXT[status]}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                {status === 'replaced' || status === 'denied' ? (
                  <Button type="button" size="sm" onClick={link.reconnect}>
                    Sambungkan lagi
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  color="secondary"
                  onClick={() => link.setTarget(null)}
                >
                  Ganti
                </Button>
              </div>
            </div>

            {takenOver && snapshot?.source === 'computer' ? (
              <Alert color="warning">
                <AlertDescription className="space-y-2">
                  <p>Kamera komputer sedang dipakai.</p>
                  <Button type="button" size="sm" onClick={openCamera}>
                    Ambil alih
                  </Button>
                </AlertDescription>
              </Alert>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={!snapshot || gone} onClick={openCamera}>
                <ScanText aria-hidden />
                Mulai scan
              </Button>
              <Button
                type="button"
                variant="outline"
                color="secondary"
                disabled={!snapshot?.brandId}
                onClick={() => setFormatOpen(true)}
              >
                Format label
              </Button>
            </div>
            {snapshot && !snapshot.brandId ? (
              <p className="text-xs text-muted-foreground">
                Pilih Merk di komputer untuk mengubah format label.
              </p>
            ) : null}

            {link.sending > 0 ? (
              <p className="text-sm text-info-text">Mengirim {link.sending} perintah...</p>
            ) : link.notice ? (
              <p className="text-sm text-muted-foreground">{link.notice}</p>
            ) : null}

            {snapshot ? (
              <>
                <CredentialSection
                  supported
                  rows={snapshot.rows}
                  open={queueOpen}
                  onToggle={() => setQueueOpen((open) => !open)}
                  onAdd={(c) =>
                    send({
                      type: 'add',
                      ...c,
                      seen: [],
                      charset: snapshot.format.charset,
                      picked: false,
                      manual: true,
                    })
                  }
                  onUpdate={(rowId, c) => send({ type: 'update', session, rowId, ...c })}
                  onRemove={(rowId) => send({ type: 'remove', session, rowId })}
                  onRemoveAll={(ids) => {
                    for (const rowId of ids) send({ type: 'remove', session, rowId });
                  }}
                />
                {snapshot.more > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {snapshot.more} baris lain hanya di komputer.
                  </p>
                ) : null}
              </>
            ) : null}
          </>
        )}
      </div>

      <AlertDialog
        open={camera && snapshot !== null}
        onOpenChange={(open) => {
          if (!open) closeCamera();
        }}
      >
        <AlertDialogContent
          ref={contentRef}
          size="full"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            contentRef.current?.focus();
          }}
        >
          <AlertDialogTitle className="sr-only">Scan stiker</AlertDialogTitle>
          <AlertDialogDescription className="sr-only">
            Arahkan kamera ke stiker perangkat.
          </AlertDialogDescription>
          {snapshot ? (
            <div className="flex h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom))] min-h-0 flex-col">
              <div className="min-h-0 flex-1">
                <OcrCameraPanel
                  {...engineProps}
                  touch
                  source="ocr-phone"
                  cameraId={cameraId}
                  rotate={rotate}
                  format={snapshot.format}
                  onCameraChange={setCameraId}
                  onRotate={() => setRotate(((rotate + 90) % 360) as OcrRotate)}
                  onClose={closeCamera}
                  onAddScan={async ({ username, password, seen, charset }, picked = false) => {
                    // Stiker yang sama terbaca berulang selagi diarahkan: jangan kirim ulang. Yang hanya
                    // mirip tetap dikirim (komputer menjadikannya alternatif).
                    const row = snapshot.rows.find(
                      (r) => r.username === username && r.password === password,
                    );
                    if (row) return row.state === 'rejected' ? 'already-rejected' : 'exists';
                    if (link.isSending(username, password)) return 'exists';
                    const queued = send({
                      type: 'add',
                      username,
                      password,
                      seen,
                      charset,
                      picked,
                    });
                    if (!queued) return 'invalid';
                    navigator.vibrate?.(100);
                    return 'added';
                  }}
                  onFrame={setFrame}
                  phaseText={PHASE_TEXT}
                />
              </div>
              <div className="flex shrink-0 items-center justify-between gap-2 border-t px-3 py-2">
                <div className="min-w-0 text-xs text-muted-foreground">
                  <p className="truncate">
                    {target?.name} · {STATUS_TEXT[status]} · {total} antrean
                  </p>
                  {link.sending > 0 ? (
                    <p>Mengirim {link.sending}...</p>
                  ) : link.notice ? (
                    <p>{link.notice}</p>
                  ) : null}
                  {frame ? (
                    <p>
                      Bingkai {frame.width}×{frame.height}, {frame.ms} ms, WASM 1 thread
                    </p>
                  ) : null}
                </div>
                <Button type="button" onClick={closeCamera}>
                  Selesai
                </Button>
              </div>
            </div>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>

      <QrConnectDialog
        open={qrOpen}
        onOpenChange={setQrOpen}
        createBarcodeEngine={createBarcodeEngine}
        onCode={(next) => {
          setQrOpen(false);
          void claim(next);
        }}
      />

      {snapshot ? (
        <LabelFormatDialog
          open={formatOpen}
          onOpenChange={setFormatOpen}
          format={snapshot.format}
          description={`Disimpan di komputer untuk Merk ${snapshot.brandName}.`}
          onSave={(format) => send({ type: 'format', brandId: snapshot.brandId, ...format })}
        />
      ) : null}
    </ListPage>
  );
}
