import { flushSync } from 'react-dom';
import { Button } from '@/components/ui/button';
import { useHasUnsavedChanges } from './unsaved-changes';
import { setDownloadHidden, usePwaUpdate } from './update';

/** `aria-live="off"`: persen yang berubah tiap detik tidak dibacakan terus oleh pembaca layar. */
function DownloadBar({ percent }: { percent: number | undefined }) {
  return (
    <div aria-live="off" className="mt-2 flex items-center gap-2">
      <div
        role="progressbar"
        aria-label="Mengunduh versi baru"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
      >
        {percent === undefined ? (
          <div className="h-full w-full animate-pulse rounded-full bg-primary/50 motion-reduce:animate-none" />
        ) : (
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${percent}%` }}
          />
        )}
      </div>
      {percent !== undefined && (
        <span className="text-xs tabular-nums text-muted-foreground">{percent}%</span>
      )}
    </div>
  );
}

/**
 * Spanduk "Ada versi baru" (FR-P11-P13), hanya bila pembaruan tidak bisa selesai diam-diam. Letaknya di atas
 * bar aksi ponsel agar Simpan tetap terjangkau. Hanya selama unduhan ia dapat disembunyikan (`PwaDownloadChip`).
 */
export function PwaUpdateBanner() {
  const { visible, pending, downloading, percent, reload } = usePwaUpdate();
  const unsaved = useHasUnsavedChanges();
  if (!visible) return null;
  const waiting = pending || downloading;
  return (
    <div
      id="pwa-update-banner"
      role="status"
      tabIndex={-1}
      data-testid="pwa-update-banner"
      className="fixed inset-x-3 bottom-[calc(0.75rem+var(--action-bar-h,0px)+var(--kb,0px)+var(--status-bar-h,0px))] z-50 mx-auto flex max-w-md flex-col gap-2 rounded-lg border bg-card p-3 text-card-foreground shadow-lg sm:flex-row sm:items-center sm:gap-3"
    >
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">Ada versi baru</p>
        <p className="text-muted-foreground">
          {downloading
            ? pending
              ? 'Sedang diunduh. Halaman dimuat ulang sendiri setelah selesai.'
              : 'Sedang diunduh. Muat ulang bisa ditekan setelah selesai.'
            : !unsaved && 'Muat ulang untuk memakai versi terbaru.'}
          {unsaved &&
            ' Ada formulir yang belum disimpan; perubahan itu akan hilang bila dimuat ulang.'}
        </p>
        {downloading && <DownloadBar percent={percent} />}
      </div>
      <div className="flex shrink-0 gap-2">
        {downloading && (
          <Button
            variant="outline"
            color="primary"
            size="sm"
            className="flex-1"
            onClick={() => {
              // Tombol ini hilang: fokus pindah ke ikon header, bukan jatuh ke <body>.
              flushSync(() => setDownloadHidden(true));
              document.getElementById('pwa-download-chip')?.focus();
            }}
          >
            Sembunyikan
          </Button>
        )}
        <Button
          size="sm"
          onClick={() => {
            if (!waiting) reload();
          }}
          aria-disabled={waiting}
          aria-busy={waiting}
          className="flex-1 aria-disabled:opacity-50"
        >
          {pending ? 'Memuat…' : downloading ? 'Mengunduh…' : 'Muat ulang'}
        </Button>
      </div>
    </div>
  );
}
