import { ChevronDown, ChevronUp, ExternalLink, RefreshCw, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { readHeadroomBandTop } from '../lib/headroom-band';
import type { UseDeviceWeb } from '../use-device-web';
import { useOverlayOpen } from '../use-overlay-open';
import type { ViewerFold } from '../use-viewer-fold';
import { PANEL_BAR_CLASS } from './workbench/bar';

/** Ukuran minimum penampil (sama dengan `VIEWER_MIN` di proses utama; di bawahnya disembunyikan). */
const MIN_WIDTH = 320;
const MIN_HEIGHT = 200;
/** Toleransi pembulatan saat memeriksa apakah badan penampil seluruhnya ada di area terlihat. */
const EDGE_TOLERANCE_PX = 1;
/** Jeda sebelum mencoba mengirim kotak lagi setelah proses utama menolak atau gagal. */
const RETRY_AFTER_MS = 500;

interface RoundedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Geometry = 'ok' | 'small' | 'short' | 'offscreen';

/**
 * Alasan luar yang memaksa penampil tersembunyi, di luar aturan yang sudah dihitung sendiri (overlay/blocked/geometri):
 * `drag` = pembatas panel sedang diseret, `panel-overlay` = panel kontrol melayang terbuka (rentang non-`wide`),
 * `web-off` = operator menyembunyikan Panel web (`showWeb === false`, menu Layout/palet/tombol mata editor). Semuanya
 * disalurkan lewat `setVisible(false)`, BUKAN `close()`: halaman perangkat tetap hidup dan tidak dimuat ulang saat
 * ditampilkan lagi (Review Focus 6/7).
 */
export type DeviceWebForcedHidden = 'drag' | 'panel-overlay' | 'web-off';

const FORCED_HIDDEN_REASON: Record<DeviceWebForcedHidden, string> = {
  drag: 'Penampil disembunyikan selagi ukuran panel diubah',
  'panel-overlay': 'Penampil disembunyikan selama panel melayang terbuka',
  'web-off': 'Panel web disembunyikan',
};

function measure(element: HTMLElement): RoundedRect {
  const rect = element.getBoundingClientRect();
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

/**
 * Letak badan terhadap area yang terlihat: terlalu kecil, jendela terlalu pendek (badan lebih tinggi daripada area di
 * bawah `bandTop`: menggulir tak akan membantu), di luar area (tergulir ke bawah header/bar yang menempel atau keluar
 * jendela; pada satu kolom badan ikut tergulir bersama halaman), atau layak. Tampilan asli tidak ikut terpotong oleh
 * header HTML, jadi penampil hanya boleh terlihat bila seluruh badannya ada di bawah `bandTop`.
 */
function geometryOf(rect: RoundedRect, bandTop: number): Geometry {
  if (rect.width < MIN_WIDTH || rect.height < MIN_HEIGHT) return 'small';
  const tolerance = EDGE_TOLERANCE_PX;
  if (rect.height > window.innerHeight - bandTop + tolerance) return 'short';
  const outside =
    rect.y < bandTop - tolerance ||
    rect.y + rect.height > window.innerHeight + tolerance ||
    rect.x < -tolerance ||
    rect.x + rect.width > window.innerWidth + tolerance;
  return outside ? 'offscreen' : 'ok';
}

/**
 * Panel "Penampil perangkat": bilah kendali dan badan kosong yang ukurannya dilaporkan ke proses utama, yang menaruh
 * tampilan halaman perangkat tepat di atasnya (tampilan asli di atas HTML). Halaman perangkat tidak melewati renderer
 * sama sekali; yang dikirim hanya kotak letak. Penampil disembunyikan selama ada dialog/menu/sidebar melayang di atas
 * halaman, selama inject berjalan pada perangkat itu (`blocked`), saat panel dilipat, saat halaman gagal dimuat (agar
 * keterangan di HTML terlihat), dan saat badannya terlalu kecil atau tidak seluruhnya terlihat.
 */
export function DeviceWebPanel({
  device,
  fold,
  blocked,
  activeMac = null,
  forcedHidden,
  onOpenInBrowser,
  onRetry,
  onReopen,
}: {
  device: UseDeviceWeb;
  /** Terbuka atau dilipat; dipegang halaman agar tombol "Lihat" dapat membuka lipatan. */
  fold: ViewerFold;
  /** Inject sedang berjalan pada perangkat yang dilihat: penampil ditunda. */
  blocked: boolean;
  /** MAC perangkat Multi yang sedang dilihat (kosong bila mode tunggal). */
  activeMac?: string | null;
  /** Alasan luar yang memaksa penampil tersembunyi (lihat `DeviceWebForcedHidden`); `undefined` = tak dipaksa. */
  forcedHidden?: DeviceWebForcedHidden;
  /** Jalur jembatan lama (< v28, `multi.openWeb`); hanya dipakai bila `device.openExternal` tiada dan ada MAC aktif. */
  onOpenInBrowser?: (mac: string) => void;
  /** "Coba lagi" saat pembukaan ditolak (belum ada tampilan untuk dimuat ulang); bawaan memuat ulang tampilan yang ada. */
  onRetry?: () => void;
  /** Mode tunggal: membuka lagi penampil yang sudah ditutup lewat tombol "Muat ulang". */
  onReopen?: () => void;
}) {
  const { status, setBounds, setVisible, reload, close, openExternal } = device;
  const { open, setOpen } = fold;
  const overlay = useOverlayOpen();
  const [geometry, setGeometry] = useState<Geometry>('ok');
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [rectAccepted, setRectAccepted] = useState(false);
  const sentRef = useRef<string | null>(null);
  const pendingRef = useRef<string | null>(null);
  const retryAtRef = useRef(0);
  const hasView = status !== null && status.state !== 'idle';
  const failed = status?.state === 'failed';

  const hiddenReason = blocked
    ? 'Penampil ditunda selama inject berjalan'
    : overlay
      ? 'Penampil disembunyikan selama dialog terbuka'
      : forcedHidden !== undefined
        ? FORCED_HIDDEN_REASON[forcedHidden]
        : geometry === 'small'
          ? 'Ruang terlalu kecil untuk penampil'
          : geometry === 'short'
            ? 'Jendela terlalu pendek untuk penampil'
            : geometry === 'offscreen'
              ? 'Gulir ke penampil agar terlihat'
              : null;
  const shouldShow = open && hiddenReason === null && !failed;
  // Kotak hanya dikirim saat tampilan memang boleh bergerak: tak ada gunanya (dan tak boleh) selama disembunyikan.
  const canSend =
    device.supported &&
    open &&
    hasView &&
    !failed &&
    !blocked &&
    !overlay &&
    forcedHidden === undefined;
  const canSendRef = useRef(canSend);
  canSendRef.current = canSend;

  /** Mengukur badan, memperbarui keadaan geometri, dan mengirim kotak bila layak dan berubah. */
  const sync = useCallback(() => {
    const element = bodyRef.current;
    if (element === null) return;
    const rect = measure(element);
    const next = geometryOf(rect, readHeadroomBandTop(element));
    setGeometry((previous) => (previous === next ? previous : next));
    if (next !== 'ok' || !canSendRef.current) return;
    // Zoom jendela mengubah `devicePixelRatio` tanpa mengubah kotak CSS: ikut kunci agar perubahan zoom dikirim ulang.
    const key = `${rect.x},${rect.y},${rect.width},${rect.height}@${window.devicePixelRatio}`;
    if (key === sentRef.current || key === pendingRef.current) return;
    if (Date.now() < retryAtRef.current) return;
    pendingRef.current = key;
    void setBounds(rect).then((accepted) => {
      if (pendingRef.current === key) pendingRef.current = null;
      // Hanya kotak yang diterima dianggap terkirim; yang gagal dicoba lagi sesudah jeda.
      if (accepted) {
        sentRef.current = key;
        setRectAccepted(true);
      } else retryAtRef.current = Date.now() + RETRY_AFTER_MS;
    });
  }, [setBounds]);

  // Tampilan baru di proses utama (host atau pemuatan berganti) belum tentu menerima kotak yang dikirim lebih dulu (mis.
  // selagi tampilan lama dibuang): kunci terkirim dibuang agar kotak dikirim ulang. Dideklarasikan SEBELUM perulangan.
  const epoch = `${status?.host ?? ''}|${status?.state === 'loading' ? 'L' : ''}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `epoch` hanya pemicu pengiriman ulang kotak.
  useEffect(() => {
    sentRef.current = null;
    pendingRef.current = null;
    setRectAccepted(false);
  }, [epoch]);

  // Perulangan pengukuran: `ResizeObserver` tidak terpicu oleh pergeseran posisi (HeadroomBar, animasi sidebar, gulir
  // halaman), jadi tiap bingkai kotak dibandingkan dengan yang terakhir dikirim. Berhenti selama penampil disembunyikan
  // oleh dialog, inject, lipatan, atau halaman gagal (dan saat dilepas); lanjut begitu boleh terlihat lagi.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `openSeq` hanya memulai ulang perulangan untuk tampilan baru.
  useEffect(() => {
    if (!canSend) return;
    let frame = 0;
    let stopped = false;
    // Tampilan baru (open) belum punya kotak letak: kotak yang sama dengan sebelumnya tetap harus dikirim.
    sentRef.current = null;
    pendingRef.current = null;
    retryAtRef.current = 0;
    setRectAccepted(false);
    const tick = (): void => {
      if (stopped) return;
      sync();
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
    };
  }, [canSend, device.openSeq, sync]);

  // Terlihat atau tidak mengikuti keadaan di atas. Saat kembali terlihat, kotak terbaru dikirim dulu (bila berubah), baru
  // ditampilkan: tak ada kilasan di tempat lama.
  useEffect(() => {
    if (!device.supported) return;
    if (shouldShow) {
      sync();
      setVisible(true);
    } else {
      setVisible(false);
    }
  }, [device.supported, shouldShow, setVisible, sync]);

  // Fix item 3: `WorkbenchFrame` dapat MELEPAS region `wb-editor` seluruhnya (Tunggal, `showWeb=false`) dalam SATU
  // commit yang sama dengan perubahan prop ini — React langsung membongkar komponen tanpa menjalankan efek di atas
  // dengan nilai `shouldShow` baru (tak ada render ulang untuk dilewati sebelum unmount), jadi `setVisible(false)`
  // di atas tak pernah terpanggil lewat jalur itu. Efek KHUSUS unmount ini menjamin proses utama selalu diberi tahu
  // begitu panel ini lepas dari pohon, APA PUN sebabnya (tombol mata toolbar, dialog, atau jalur lain manapun).
  useEffect(() => {
    return () => setVisible(false);
  }, [setVisible]);

  let placeholder: string | null = null;
  if (status === null || status.state === 'idle') placeholder = 'Pilih perangkat untuk dilihat';
  else if (hiddenReason !== null) placeholder = hiddenReason;
  else if (shouldShow && rectAccepted && status.visible === false) {
    // Proses utama menyembunyikannya sendiri (ukuran DIP terlalu kecil, atau inject berjalan): ikuti, bukan hanya cek CSS.
    // Hanya setelah kotak untuk tampilan ini diterima: selama pemuatan normal tak ada kilasan keterangan.
    placeholder = 'Penampil disembunyikan: ruang terlalu kecil atau inject sedang berjalan';
  }

  return (
    <section
      aria-label="Penampil perangkat"
      data-slot="device-web-panel"
      className={cn('relative flex h-full min-h-0 w-full flex-col', open && 'min-h-[13rem]')}
    >
      <div data-slot="workbench-bar" className={PANEL_BAR_CLASS}>
        <h2 className="text-sm font-semibold">Penampil perangkat</h2>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
          {status?.host ?? ''}
        </span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          color="primary"
          disabled={!hasView && onReopen === undefined}
          // Nama aksesibel dibedakan dari "Muat ulang" spanduk pembaruan UI di halaman yang sama.
          aria-label="Muat ulang penampil"
          onClick={hasView ? reload : onReopen}
        >
          <RefreshCw />
          Muat ulang
        </Button>
        {openExternal ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            color="primary"
            // Ditolak (tanpa host) = proses utama tak memegang alamat apa pun.
            disabled={!hasView || status?.host == null}
            onClick={openExternal}
          >
            <ExternalLink />
            Buka di peramban
          </Button>
        ) : activeMac !== null && onOpenInBrowser ? (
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
          onClick={() => setOpen(!open)}
        >
          {open ? <ChevronUp /> : <ChevronDown />}
        </Button>
      </div>
      {open ? (
        // Badan kosong: tampilan asli menutupinya. Tak ada isi dari halaman perangkat di DOM ini, hanya keterangan.
        <div ref={bodyRef} data-slot="device-web-body" className="relative min-h-[200px] flex-1">
          {failed && hiddenReason === null ? (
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
                onClick={status?.host === null && onRetry ? onRetry : reload}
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
