import { LoaderCircle } from 'lucide-react';
import { useBundleSyncStatus } from '@/app/bundle-sync-store';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { bundlePhaseLabel, bundleProgressPercent } from '@/modules/countrylock/lib/bundle-messages';

/**
 * Chip di header: bundel Country Lock sedang disinkronkan di background (setelah "Jalankan di background" atau saat
 * sinkron dimulai dari halaman lain). Tak tampil bila tidak sedang menyinkronkan atau masih tahap memeriksa. Di layar
 * sempit hanya ikon + persen; label lengkap tetap ada untuk pembaca layar.
 */
export function BundleSyncChip() {
  const { status } = useBundleSyncStatus();
  if (status?.state !== 'syncing' || status.phase === 'manifest') return null;

  const phase = bundlePhaseLabel(status);
  const percent = bundleProgressPercent(status);
  const label = `Bundel Country Lock: ${phase}`;

  return (
    <div role="status" aria-live="polite">
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            color="primary"
            size="sm"
            className="gap-1.5 px-2"
            aria-label={label}
          >
            <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
            <span className="sm:hidden" aria-hidden="true">
              {percent !== null ? `${percent}%` : ''}
            </span>
            <span className="hidden sm:inline">
              Sinkron bundel{percent !== null ? ` ${percent}%` : ''}
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-72 max-w-[calc(100vw-2rem)]">
          <p className="text-sm font-medium">Menyinkronkan bundel Country Lock</p>
          <p className="text-sm text-muted-foreground">{phase}</p>
        </PopoverContent>
      </Popover>
    </div>
  );
}
