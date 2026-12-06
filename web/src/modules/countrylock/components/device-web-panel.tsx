import { ChevronDown, ChevronUp, ExternalLink, RefreshCw, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { loadWorkbenchPrefs, saveWorkbenchPrefs } from '../lib/workbench-prefs';
import type { UseDeviceWeb } from '../use-device-web';
import { useOverlayOpen } from '../use-overlay-open';

/** Ukuran minimum penampil (sama dengan `VIEWER_MIN` di proses utama; di bawahnya disembunyikan). */
const MIN_WIDTH = 320;
const MIN_HEIGHT = 200;

interface RoundedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function measure(element: HTMLElement): RoundedRect {
  const rect = element.getBoundingClientRect();
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

const isTooSmall = (rect: RoundedRect): boolean =>
  rect.width < MIN_WIDTH || rect.height < MIN_HEIGHT;

/**
 * Panel "Penampil perangkat": bilah kendali dan badan kosong yang ukurannya dilaporkan ke proses utama, yang menaruh
 * tampilan halaman perangkat tepat di atasnya (tampilan asli di atas HTML). Halaman perangkat tidak melewati renderer
 * sama sekali; yang dikirim hanya kotak letak. Penampil disembunyikan selama ada dialog/menu di atas halaman, selama
 * inject berjalan pada perangkat itu (`blocked`), saat panel dilipat, dan saat kotaknya terlalu kecil.
 */
export function DeviceWebPanel({
  device,
  blocked,
  activeMac = null,
  onOpenInBrowser,
  onRetry,
}: {
  device: UseDeviceWeb;
  /** Inject sedang berjalan pada perangkat yang dilihat: penampil ditunda. */
  blocked: boolean;
  /** MAC perangkat Multi yang sedang dilihat (kosong bila mode tunggal). */
  activeMac?: string | null;
  /** Membuka perangkat di peramban sistem (jalur lama `multi.openWeb`); hanya ditawarkan bila ada MAC aktif. */
  onOpenInBrowser?: (mac: string) => void;
  /** "Coba lagi" saat pembukaan ditolak (belum ada tampilan untuk dimuat ulang); bawaan memuat ulang tampilan yang ada. */
  onRetry?: () => void;
}) {
  const { status, setBounds, setVisible, reload, close } = device;
  const overlay = useOverlayOpen();
  const [open, setOpen] = useState<boolean>(() => loadWorkbenchPrefs().viewerOpen);
  const [tooSmall, setTooSmall] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const lastSentRef = useRef<string | null>(null);
  const hasView = status !== null && status.state !== 'idle';

  const hiddenReason = blocked
    ? 'Penampil ditunda selama inject berjalan'
    : overlay
      ? 'Penampil disembunyikan selama dialog terbuka'
      : tooSmall
        ? 'Ruang terlalu kecil untuk penampil'
        : null;
  const shouldShow = open && hiddenReason === null;
  const shouldShowRef = useRef(shouldShow);
  shouldShowRef.current = shouldShow;
  const hasViewRef = useRef(hasView);
  hasViewRef.current = hasView;

  /** Mengukur badan; mengirim kotak hanya bila layak, tampilan boleh terlihat, dan berbeda dari yang terakhir dikirim. */
  const sync = useCallback(
    (force: boolean) => {
      const element = bodyRef.current;
      if (element === null) return;
      const rect = measure(element);
      const small = isTooSmall(rect);
      setTooSmall((previous) => (previous === small ? previous : small));
      // Tanpa tampilan di proses utama tak ada yang perlu diletakkan.
      if (small || !shouldShowRef.current || !hasViewRef.current) return;
      const key = `${rect.x},${rect.y},${rect.width},${rect.height}`;
      if (!force && key === lastSentRef.current) return;
      lastSentRef.current = key;
      setBounds(rect);
    },
    [setBounds],
  );

  // Perulangan pengukuran: `ResizeObserver` tidak terpicu oleh pergeseran posisi (HeadroomBar, animasi sidebar), jadi
  // tiap bingkai kotak dibandingkan dengan yang terakhir dikirim. Berhenti saat dilipat, tak ada tampilan, atau dilepas.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `openSeq` hanya memulai ulang perulangan untuk tampilan baru.
  useEffect(() => {
    if (!device.supported || !open || !hasView) return;
    let frame = 0;
    let stopped = false;
    // Tampilan baru (open) belum punya kotak letak: kotak yang sama dengan sebelumnya tetap harus dikirim.
    lastSentRef.current = null;
    const tick = (): void => {
      if (stopped) return;
      sync(false);
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
    };
  }, [device.supported, open, hasView, device.openSeq, sync]);

  // Terlihat atau tidak mengikuti keadaan di atas. Saat kembali terlihat, kotak terbaru dikirim dulu (paksa) supaya
  // tampilan tak muncul di tempat lama.
  useEffect(() => {
    if (!device.supported) return;
    if (shouldShow) {
      // Kotak terbaru lebih dulu (bila berubah selagi tersembunyi), baru ditampilkan: tak ada kilasan di tempat lama.
      sync(false);
      setVisible(true);
    } else {
      setVisible(false);
    }
  }, [device.supported, shouldShow, setVisible, sync]);

  function toggle(): void {
    const next = !open;
    setOpen(next);
    saveWorkbenchPrefs({ viewerOpen: next });
  }

  let placeholder: string | null = null;
  if (status === null || status.state === 'idle') placeholder = 'Pilih perangkat untuk dilihat';
  else if (hiddenReason !== null) placeholder = hiddenReason;

  return (
    <section
      aria-label="Penampil perangkat"
      data-slot="device-web-panel"
      className={cn(
        'flex shrink-0 flex-col rounded-lg border bg-card',
        open &&
          'h-[26rem] @min-[80rem]/ws:h-auto @min-[80rem]/ws:basis-[55%] @min-[80rem]/ws:min-h-[22rem]',
      )}
    >
      <div className="flex flex-wrap items-center gap-2 border-b p-2">
        <h2 className="text-sm font-semibold">Penampil perangkat</h2>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
          {status?.host ?? ''}
        </span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          color="primary"
          disabled={!hasView}
          // Nama aksesibel dibedakan dari "Muat ulang" spanduk pembaruan UI di halaman yang sama.
          aria-label="Muat ulang penampil"
          onClick={reload}
        >
          <RefreshCw />
          Muat ulang
        </Button>
        {activeMac !== null && onOpenInBrowser ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            color="primary"
            onClick={() => onOpenInBrowser(activeMac)}
          >
            <ExternalLink />
            Buka di peramban
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          color="primary"
          disabled={!hasView}
          onClick={close}
        >
          <X />
          Tutup
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          color="primary"
          aria-expanded={open}
          aria-label={open ? 'Lipat penampil' : 'Buka penampil'}
          onClick={toggle}
        >
          {open ? <ChevronUp /> : <ChevronDown />}
        </Button>
      </div>
      {open ? (
        // Badan kosong: tampilan asli menutupinya. Tak ada isi dari halaman perangkat di DOM ini, hanya keterangan.
        <div ref={bodyRef} className="relative min-h-[200px] flex-1">
          {status?.state === 'failed' && hiddenReason === null ? (
            <div
              role="alert"
              className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center"
            >
              <p className="text-sm font-medium text-destructive-text">Perangkat tidak menjawab</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                color="primary"
                onClick={status.host === null && onRetry ? onRetry : reload}
              >
                Coba lagi
              </Button>
            </div>
          ) : placeholder !== null ? (
            <p
              role="status"
              className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-muted-foreground"
            >
              {placeholder}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
