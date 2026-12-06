import type { BundleActiveDownload } from '@countrylock/bridge-contract';
import { cn } from '@/lib/utils';
import { bundleFileDetail, bundleFilePercent } from '../lib/bundle-messages';

/** Batang kemajuan; `percent` `null` = belum diketahui (batang berdenyut). */
export function BundleProgressBar({
  label,
  percent,
  className,
}: {
  label: string;
  percent: number | null;
  className?: string;
}) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent ?? undefined}
      className={cn('h-2 w-full overflow-hidden rounded-full bg-muted', className)}
    >
      <div
        className={
          percent === null
            ? 'h-full w-1/3 animate-pulse rounded-full bg-primary motion-reduce:animate-none'
            : 'h-full rounded-full bg-primary transition-all'
        }
        style={percent === null ? undefined : { width: `${percent}%` }}
      />
    </div>
  );
}

/** Berkas bundel yang sedang diunduh, masing-masing dengan persentasenya (spek bundel §5.9). */
export function BundleActiveFiles({ files }: { files: readonly BundleActiveDownload[] }) {
  if (files.length === 0) return null;
  return (
    <ul className="flex w-full min-w-0 flex-col gap-2 text-left">
      {files.map((file) => (
        <li key={file.name} className="flex min-w-0 flex-col gap-1">
          <span className="truncate text-sm" title={file.name}>
            {file.name}
          </span>
          <BundleProgressBar
            label={`Progres ${file.name}`}
            percent={bundleFilePercent(file)}
            className="h-1.5"
          />
          <span className="text-xs text-muted-foreground">{bundleFileDetail(file)}</span>
        </li>
      ))}
    </ul>
  );
}
