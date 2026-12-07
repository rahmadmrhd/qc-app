// Isi tab "Data perangkat" panel bawah (BARU, butir 60): daftar berlabel hanya-baca dari `deviceDataRows`/
// `deviceDataFromMulti`/`deviceDataFromSingle` (`./device-data`).

import type { DeviceDataRow } from './device-data';

export function DeviceDataPanel({ rows }: { rows: readonly DeviceDataRow[] }) {
  if (rows.length === 0) {
    return <p className="p-3 text-sm text-muted-foreground">Belum ada perangkat terpilih.</p>;
  }
  return (
    <dl
      aria-label="Data perangkat"
      className="h-full min-h-0 divide-y divide-border overflow-auto text-sm"
    >
      {rows.map((row) => (
        <div key={row.label} className="flex items-center justify-between gap-3 px-3 py-1.5">
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="font-mono break-all">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
