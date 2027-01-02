// Membaca QR "Sambungkan ponsel" di layar komputer dengan pemindai barcode yang sudah ada.

import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import type { BarcodeEngine } from '@/modules/serial/lib/barcode-engine';
import { SCAN_FRAME } from '@/modules/serial/lib/scan-region';
import { CAMERA_ERROR_TEXT, useCameraScanner } from '@/modules/serial/lib/use-camera-scanner';
import { codeFromQr } from '../../lib/ocr-return';

export interface QrConnectDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  onCode(code: string): void;
  /** Suntikan untuk tes. */
  createBarcodeEngine?: () => Promise<BarcodeEngine>;
}

export function QrConnectDialog({ open, onOpenChange, ...props }: QrConnectDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogTitle>Scan QR komputer</AlertDialogTitle>
        <AlertDialogDescription>
          Di komputer, tekan Kode QR lalu pas-kan kodenya di dalam bingkai.
        </AlertDialogDescription>
        {open ? <QrReader {...props} /> : null}
        <Button
          type="button"
          variant="outline"
          color="secondary"
          onClick={() => onOpenChange(false)}
        >
          Batal
        </Button>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function QrReader({
  onCode,
  createBarcodeEngine,
}: Pick<QrConnectDialogProps, 'onCode' | 'createBarcodeEngine'>) {
  const [wrong, setWrong] = useState(false);
  const camera = useCameraScanner({
    open: true,
    deviceId: '',
    createEngine: createBarcodeEngine,
    onPayload: (payload) => {
      const code = codeFromQr(payload);
      if (code === null) setWrong(true);
      else onCode(code);
    },
  });
  return (
    <div className="space-y-2">
      <div className="relative aspect-square w-full overflow-hidden rounded-md bg-black">
        <video
          ref={camera.videoRef}
          autoPlay
          playsInline
          muted
          className="size-full object-cover"
        />
        {/* Hanya isi bingkai yang dibaca (sama dengan pemotongan pemindai). */}
        <div
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-lg border-2 border-white/80"
          style={{ width: `${SCAN_FRAME.width * 100}%`, height: `${SCAN_FRAME.height * 100}%` }}
        />
      </div>
      {camera.state.status === 'error' ? (
        <div role="alert" className="space-y-2">
          <p className="text-sm text-destructive-text">
            {camera.state.kind === 'denied' || camera.state.kind === 'busy'
              ? CAMERA_ERROR_TEXT[camera.state.kind]
              : 'Kamera tidak bisa dibuka.'}
          </p>
          <Button type="button" size="sm" onClick={camera.retry}>
            Coba lagi
          </Button>
        </div>
      ) : wrong ? (
        <p role="status" className="text-sm text-warning-text">
          Itu bukan QR sambungan ponsel.
        </p>
      ) : null}
    </div>
  );
}
