import type { PartsData } from '@shared/dashboard';
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from 'recharts';
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';
import { seriesColor } from '../../lib/colors';
import { AXIS_TICK, ChartFrame, EmptyChart } from './chart-frame';
import { LINE_HEIGHT, VALUE_LABEL, valueAxisWidth, wrapLabel, wrappedTick } from './chart-values';

/** Lebar minimal tiap batang; bila total melebihi lebar kartu, grafik digulir ke samping (keputusan pemilik 2026-11-25). */
// Cukup untuk LABEL_MAX huruf besar (±9 px per huruf).
const COLUMN_WIDTH = 104;
const LABEL_MAX = 11;
const CHART_HEIGHT = 230;

/** Kolom per kategori dengan gulir horizontal di dalam grafik; urutan data dari server dipertahankan. */
export function ScrollBarChart({ data, label }: { data: PartsData; label: string }) {
  if (data.slices.length === 0) return <EmptyChart />;
  const config: ChartConfig = { value: { label, color: seriesColor(0) } };
  const labelHeight =
    Math.max(...data.slices.map((slice) => wrapLabel(slice.label, LABEL_MAX).length)) *
      LINE_HEIGHT +
    10;
  const axisWidth = valueAxisWidth(data.slices.map((slice) => slice.value));
  return (
    <ChartFrame
      label={label}
      scrollWidth={data.slices.length * COLUMN_WIDTH + axisWidth + 8}
      head={['Kategori', 'Jumlah']}
      rows={data.slices.map((slice) => [slice.label, slice.value])}
    >
      <ChartContainer
        config={config}
        className="aspect-auto w-full"
        style={{ height: CHART_HEIGHT + labelHeight }}
      >
        <BarChart data={data.slices} margin={{ left: 0, right: 8, top: 20 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis
            dataKey="label"
            interval={0}
            height={labelHeight}
            tickLine={false}
            axisLine={false}
            tick={wrappedTick(LABEL_MAX)}
          />
          <YAxis
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            width={axisWidth}
            padding={{ bottom: data.slices.some((slice) => slice.value < 0) ? 16 : 0 }}
            tick={AXIS_TICK}
          />
          <ChartTooltip content={<ChartTooltipContent hideLabel={false} />} />
          <Bar
            dataKey="value"
            fill="var(--color-value)"
            radius={[3, 3, 0, 0]}
            // Tanpa ini batang bernilai 0 tak digambar, sehingga angkanya ikut hilang.
            minPointSize={1}
            isAnimationActive={false}
          >
            <LabelList dataKey="value" position="top" {...VALUE_LABEL} />
          </Bar>
        </BarChart>
      </ChartContainer>
    </ChartFrame>
  );
}
