// Sumber Ponsel di panel Kredensial (spek §3.1): satu baris status, tombol QR, dan Putuskan.

import type { QcBridge } from '@countrylock/bridge-contract';
import { OCR_LINK_LIMITS } from '@shared/ocr-link';
import { QrCode, Unplug } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { encode } from 'uqr';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { UseOcrLink } from '../../use-ocr-link';

export function ocrPhoneStatusText({
  connected,
  reading,
  limited,
}: Pick<UseOcrLink, 'connected' | 'reading' | 'limited'>): string {
  if (limited) return `Akun ini sudah dipakai di ${OCR_LINK_LIMITS.computersPerUser} komputer`;
  if (!connected) return 'Belum ada ponsel';
  return reading ? 'Ponsel terhubung, sedang membaca' : 'Ponsel terhubung';
}

export function OcrPhoneStatus({ bridge, link }: { bridge: QcBridge; link: UseOcrLink }) {
  const [open, setOpen] = useState(false);
  // Ponsel bergabung = kode sudah dipakai.
  useEffect(() => {
    if (link.joins > 0) setOpen(false);
  }, [link.joins]);

  return (
    <div className="space-y-1.5">
      <p role="status" className="text-xs text-muted-foreground">
        {ocrPhoneStatusText(link)}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          color="primary"
          disabled={!link.ready}
          onClick={() => setOpen(true)}
        >
          <QrCode aria-hidden />
          Kode QR
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          color="secondary"
          onClick={() =>
            void link.disconnect().catch(() => toast.error('Gagal memutuskan ponsel.'))
          }
        >
          <Unplug aria-hidden />
          Putuskan
        </Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sambungkan ponsel</DialogTitle>
            <DialogDescription>
              Scan dengan ponsel untuk membuka OCR Scan. Kode berlaku 2 menit dan hanya sekali
              pakai.
            </DialogDescription>
          </DialogHeader>
          {open ? <QrBody bridge={bridge} createCode={link.createCode} /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function QrBody({ bridge, createCode }: { bridge: QcBridge; createCode(): Promise<string> }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let renew: ReturnType<typeof setTimeout> | undefined;
    setUrl(null);
    setFailed(false);
    void Promise.all([bridge.auth.status(), createCode()])
      .then(([status, code]) => {
        if (cancelled) return;
        setUrl(`${status.serverUrl.replace(/\/+$/, '')}/ocr-scan?code=${code}`);
        // Dihitung dari sekarang, bukan `expiresAt`: jam komputer boleh beda dengan jam server.
        renew = setTimeout(() => setAttempt(attempt + 1), OCR_LINK_LIMITS.codeMs);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      clearTimeout(renew);
    };
  }, [bridge, createCode, attempt]);

  if (failed) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-destructive-text">Kode QR gagal dibuat.</p>
        <Button type="button" size="sm" onClick={() => setAttempt(attempt + 1)}>
          Coba lagi
        </Button>
      </div>
    );
  }
  if (url === null) return <p className="text-sm text-muted-foreground">Membuat kode...</p>;
  return <QrImage text={url} />;
}

function QrImage({ text }: { text: string }) {
  const { data, size } = encode(text, { ecc: 'M', border: 2 });
  const path = data
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')))
    .join('');
  return (
    <svg
      role="img"
      aria-label="Kode QR sambungan ponsel"
      data-url={text}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="mx-auto aspect-square w-full max-w-64"
    >
      {/* Hitam di atas putih di kedua tema agar terbaca kamera. */}
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
