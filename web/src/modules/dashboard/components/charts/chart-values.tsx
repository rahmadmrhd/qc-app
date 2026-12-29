import type { ReactNode } from 'react';
import { formatNumber } from '../../lib/format';

/** Angka yang selalu tampil di grafik, tanpa perlu hover (keputusan pemilik 2026-12-29). */
export const VALUE_LABEL = {
  fill: 'var(--foreground)',
  fontSize: 12,
  formatter: (value: unknown) => formatNumber(Number(value)),
} as const;

/** Deret waktu: nol tak diberi angka, agar hari kosong tidak memenuhi grafik. */
export const SERIES_LABEL = {
  ...VALUE_LABEL,
  formatter: (value: unknown) => (Number(value) === 0 ? '' : formatNumber(Number(value))),
} as const;

/** Wilayah gulir horizontal: grafik selebar minimal `width` px agar angka tiap titik tidak bertumpuk. */
export function ChartScroller({
  label,
  width,
  children,
}: {
  label: string;
  width: number;
  children: (style: { minWidth: string; width: number }) => ReactNode;
}) {
  return (
    <section
      data-slot="chart-scroller"
      aria-label={`${label} (dapat digulir)`}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: wilayah gulir harus dapat difokus keyboard (axe: scrollable-region-focusable)
      tabIndex={0}
      className="w-full overflow-x-auto"
    >
      {children({ minWidth: '100%', width })}
    </section>
  );
}
