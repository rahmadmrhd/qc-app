import type { SeriesData } from '@shared/dashboard';
import {
  CartesianGrid,
  LabelList,
  Line,
  LineChart as RechartsLineChart,
  XAxis,
  YAxis,
} from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { seriesColor } from '../../lib/colors';
import { AXIS_TICK, ChartFrame, EmptyChart } from './chart-frame';
import { labelWidth, SERIES_LABEL, textWidth, valueAxisWidth } from './chart-values';
import { hasSeriesData, seriesConfig, seriesRows, seriesTable } from './series-data';

/** Lebar minimal per titik agar angkanya terbaca. */
const POINT_WIDTH = 32;

/** Grafik garis per bucket (satu garis per seri). */
export function LineChart({ data, label }: { data: SeriesData; label: string }) {
  if (!hasSeriesData(data)) return <EmptyChart />;
  const axisWidth = textWidth(data.points.map((point) => point.label));
  const slot = Math.max(
    POINT_WIDTH,
    axisWidth,
    labelWidth(data.series.flatMap((item) => item.values)),
  );
  const valueWidth = valueAxisWidth(data.series.flatMap((item) => item.values));
  return (
    <ChartFrame
      label={label}
      // Area titik + sumbu angka + margin kanan + padding sumbu tanggal.
      scrollWidth={data.points.length * slot + valueWidth + 16 + axisWidth}
      head={['Periode', ...data.series.map((item) => item.label)]}
      rows={seriesTable(data)}
      legend={data.series.map((item, index) => ({
        key: item.key,
        label: item.label,
        color: seriesColor(index),
      }))}
    >
      <ChartContainer config={seriesConfig(data)} className="aspect-auto h-[240px] w-full">
        <RechartsLineChart data={seriesRows(data)} margin={{ left: 0, right: 16, top: 20 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={false}
            tick={AXIS_TICK}
            interval={0}
            padding={{ left: axisWidth / 2, right: axisWidth / 2 }}
          />
          <YAxis
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            width={valueWidth}
            // Ruang bagi angka di bawah titik agar tak menimpa label tanggal.
            padding={{ bottom: data.series.length > 1 ? 20 : 0 }}
            tick={AXIS_TICK}
          />
          <ChartTooltip content={<ChartTooltipContent />} />
          {data.series.map((item, index) => (
            <Line
              key={item.key}
              dataKey={`s${index}`}
              type="monotone"
              stroke={seriesColor(index)}
              strokeWidth={2}
              dot={{ r: 3 }}
              isAnimationActive={false}
            >
              <LabelList
                dataKey={`s${index}`}
                // Seri selang-seling di atas dan bawah titik agar angka yang berdekatan tak bertumpuk.
                // shortcut: cukup untuk satu atau dua seri (semua widget garis kini satu seri); atur ulang bila lebih.
                position={index % 2 === 0 ? 'top' : 'bottom'}
                offset={8}
                {...SERIES_LABEL}
              />
            </Line>
          ))}
        </RechartsLineChart>
      </ChartContainer>
    </ChartFrame>
  );
}
