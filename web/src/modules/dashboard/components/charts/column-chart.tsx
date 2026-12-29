import type { SeriesData } from '@shared/dashboard';
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { seriesColor } from '../../lib/colors';
import { AXIS_TICK, ChartFrame, EmptyChart } from './chart-frame';
import { labelWidth, SERIES_LABEL, textWidth, valueAxisWidth } from './chart-values';
import { hasSeriesData, seriesConfig, seriesRows, seriesTable } from './series-data';

/** Lebar minimal per batang (per seri per titik) agar angkanya terbaca. */
const BAR_WIDTH = 28;

/** Grafik kolom per bucket; dua seri atau lebih = kolom berkelompok. */
export function ColumnChart({ data, label }: { data: SeriesData; label: string }) {
  if (!hasSeriesData(data)) return <EmptyChart />;
  // Celah antar kelompok memakan ~10% lebar, jadi slot per batang dilebihkan 15%.
  const slot = Math.max(
    BAR_WIDTH,
    Math.ceil(labelWidth(data.series.flatMap((item) => item.values)) * 1.15),
  );
  // Tiap titik juga harus muat label tanggalnya.
  const pointWidth = Math.max(
    slot * data.series.length,
    textWidth(data.points.map((p) => p.label)),
  );
  const axisWidth = valueAxisWidth(data.series.flatMap((item) => item.values));
  return (
    <ChartFrame
      label={label}
      scrollWidth={data.points.length * pointWidth + axisWidth + 8}
      head={['Periode', ...data.series.map((item) => item.label)]}
      rows={seriesTable(data)}
      legend={data.series.map((item, index) => ({
        key: item.key,
        label: item.label,
        color: seriesColor(index),
      }))}
    >
      <ChartContainer config={seriesConfig(data)} className="aspect-auto h-[240px] w-full">
        <BarChart data={seriesRows(data)} margin={{ left: 0, right: 8, top: 20 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={AXIS_TICK} interval={0} />
          <YAxis
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            width={axisWidth}
            tick={AXIS_TICK}
          />
          <ChartTooltip content={<ChartTooltipContent />} />
          {data.series.map((item, index) => (
            <Bar
              key={item.key}
              dataKey={`s${index}`}
              fill={seriesColor(index)}
              radius={[3, 3, 0, 0]}
              isAnimationActive={false}
            >
              <LabelList dataKey={`s${index}`} position="top" {...SERIES_LABEL} />
            </Bar>
          ))}
        </BarChart>
      </ChartContainer>
    </ChartFrame>
  );
}
