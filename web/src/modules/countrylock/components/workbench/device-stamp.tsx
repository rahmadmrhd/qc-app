import { cn } from 'cn';
import { formatStamp } from '@/lib/format-stamp';

/** Keterangan asal data tab Hasil inject (termasuk Data perangkat) dan Log: perangkat mana, terhubung atau data terakhir, dan kapan. */
export function DeviceStamp({
  name,
  connected,
  updatedAt,
}: {
  name: string;
  connected: boolean;
  updatedAt: number;
}) {
  return (
    <p
      data-slot="device-stamp"
      className="flex shrink-0 flex-wrap gap-x-3 border-b px-3 py-1 text-xs text-muted-foreground"
    >
      <span className="font-mono">{name}</span>
      <span className={cn(connected ? 'text-success-text' : 'text-warning-text')}>
        {connected ? 'Perangkat terhubung' : 'Perangkat terputus, ini data terakhir'}
      </span>
      <span>Diperbarui {formatStamp(new Date(updatedAt).toISOString())}</span>
    </p>
  );
}
