import { ArrowDown } from 'lucide-react';
import { flushSync } from 'react-dom';
import { Button } from '@/components/ui/button';
import { setDownloadHidden, usePwaUpdate } from '../pwa/update';

/**
 * Kemajuan unduhan versi baru di header selama spanduknya disembunyikan: lingkaran yang terisi menurut persen dengan
 * panah turun di dalamnya (persen tak terukur = busur berputar). Menekannya menampilkan spanduk lagi.
 */
export function PwaDownloadChip() {
  const { hidden, percent } = usePwaUpdate();
  if (!hidden) return null;
  return (
    <Button
      id="pwa-download-chip"
      variant="ghost"
      color="primary"
      size="icon"
      aria-label={`Mengunduh versi baru${percent === undefined ? '' : ` ${percent}%`}. Tampilkan rincian`}
      onClick={() => {
        flushSync(() => setDownloadHidden(false));
        document.getElementById('pwa-update-banner')?.focus();
      }}
    >
      <span aria-hidden="true" className="relative grid size-7 place-items-center">
        <svg
          aria-hidden="true"
          viewBox="0 0 28 28"
          fill="none"
          strokeWidth={2.5}
          className={`absolute inset-0 size-7 -rotate-90 ${percent === undefined ? 'animate-spin motion-reduce:animate-none' : ''}`}
        >
          <circle cx="14" cy="14" r="12" className="stroke-border" />
          <circle
            cx="14"
            cy="14"
            r="12"
            pathLength={100}
            strokeDasharray={`${percent ?? 25} 100`}
            className="stroke-info-text transition-[stroke-dasharray] duration-500"
          />
        </svg>
        <span className="grid size-5 place-items-center overflow-hidden rounded-full">
          <ArrowDown className="size-3.5 animate-download motion-reduce:animate-none" />
        </span>
      </span>
    </Button>
  );
}
