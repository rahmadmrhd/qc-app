import type { AppUpdateState } from '@countrylock/bridge-contract';

type Downloading = Extract<AppUpdateState, { status: 'downloading' }>;

const mb = (bytes: number): string => (bytes / 1024 / 1024).toFixed(1);

export function updatePercent({ transferred, total }: Downloading): number | undefined {
  return total > 0 ? Math.floor((transferred / total) * 100) : undefined;
}

/** `aria-live="off"`: persen yang terus berubah tidak dibacakan berulang oleh pembaca layar. */
export function AppUpdateProgress({ state }: { state: Downloading }) {
  const percent = updatePercent(state);
  return (
    <div aria-live="off" className="w-full space-y-1">
      <div
        role="progressbar"
        aria-label="Mengunduh pembaruan"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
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
      <p className="text-xs tabular-nums text-muted-foreground">
        {percent === undefined
          ? `Mengunduh versi ${state.version}…`
          : `Mengunduh versi ${state.version}: ${percent}% (${mb(state.transferred)} dari ${mb(state.total)} MB)`}
      </p>
    </div>
  );
}
