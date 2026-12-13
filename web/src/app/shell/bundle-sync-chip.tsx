import { LoaderCircle } from 'lucide-react';
import { useBundleSyncStatus } from '@/app/bundle-sync-store';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { BundleActiveFiles } from '@/modules/countrylock/components/bundle-progress';
import {
  bundlePhaseLabel,
  bundleProgressDetail,
  bundleProgressPercent,
} from '@/modules/countrylock/lib/bundle-messages';

/**
 * Chip di header: bundel Country Lock sedang disinkronkan di background (setelah "Jalankan di background" atau saat
 * sinkron dimulai dari halaman lain). Tombol tak tampil bila tidak sedang menyinkronkan atau masih tahap memeriksa. Di
 * layar sempit hanya ikon + persen. Wilayah live terpisah dari tombol dan hanya memuat nama tahap, agar pembaca layar
 * tidak diumumkan ulang tiap satu berkas selesai.
 */
export function BundleSyncChip() {
  const { status } = useBundleSyncStatus();
  if (status === null) return null;

  const active = status.state === 'syncing' && status.phase !== 'manifest';
  const phase = active ? bundlePhaseLabel(status) : '';
  const percent = active ? bundleProgressPercent(status) : null;
  const stage = active
    ? `Bundel Country Lock: ${bundlePhaseLabel({ ...status, progress: null })}`
    : '';

  return (
    <>
      <span role="status" className="sr-only">
        {stage}
      </span>
      {active ? (
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              color="primary"
              size="sm"
              className="gap-1.5 px-2"
              aria-label={`Bundel Country Lock: ${phase}`}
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
            <p className="text-sm text-muted-foreground">{bundleProgressDetail(status)}</p>
            <BundleActiveFiles files={status.progress?.active ?? []} />
          </PopoverContent>
        </Popover>
      ) : null}
    </>
  );
}
