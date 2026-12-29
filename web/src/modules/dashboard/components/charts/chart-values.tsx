import { formatNumber } from '../../lib/format';
import { AXIS_TICK } from './chart-frame';

/** Tinggi satu baris label sumbu (px). */
export const LINE_HEIGHT = 14;

/** Lebar teks dalam satuan huruf; M dan W jauh lebih lebar daripada huruf lain. */
const units = (text: string): number => text.length + (text.match(/[MW]/g)?.length ?? 0) / 2;

/** Potongan selebar maks. `max` satuan. */
function chunk(text: string, max: number): string[] {
  const chunks = [''];
  for (const char of text) {
    const next = (chunks.at(-1) ?? '') + char;
    if (units(next) <= max) chunks[chunks.length - 1] = next;
    else chunks.push(char);
  }
  return chunks;
}

/**
 * Memecah label menjadi baris maks. `max` satuan di spasi; hanya kata yang lebih panjang dipecah setelah - + /
 * (atau di mana saja bila tetap tak muat). Teks tak pernah dibuang.
 */
export function wrapLabel(text: string, max: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const parts =
      units(word) <= max ? [word] : word.split(/(?<=[-+/])/).flatMap((part) => chunk(part, max));
    for (const [index, part] of parts.entries()) {
      const line = lines.at(-1);
      const joined = `${line}${index === 0 ? ' ' : ''}${part}`;
      if (line !== undefined && units(joined) <= max) lines[lines.length - 1] = joined;
      else lines.push(part);
    }
  }
  return lines.length > 0 ? lines : [text];
}

/** Label sumbu kategori utuh dalam beberapa baris; `middle` = dipusatkan tegak (sumbu kiri). */
export function wrappedTick(max: number, middle = false) {
  return ({
    x,
    y,
    textAnchor,
    payload,
  }: {
    x?: number | string;
    y?: number | string;
    textAnchor?: 'start' | 'middle' | 'end' | 'inherit';
    payload?: { value: unknown };
  }) => {
    const lines = wrapLabel(String(payload?.value ?? ''), max);
    const first = middle ? 4 - ((lines.length - 1) * LINE_HEIGHT) / 2 : 12;
    return (
      <text x={x} y={y} textAnchor={textAnchor} {...AXIS_TICK}>
        {lines.map((line, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: baris teks statis, boleh kembar
          <tspan key={index} x={x} dy={index === 0 ? first : LINE_HEIGHT}>
            {line}
          </tspan>
        ))}
      </text>
    );
  };
}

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

/** Perkiraan lebar angka terpanjang (px, huruf 12 px) berikut jaraknya. */
export const labelWidth = (values: readonly number[]): number =>
  Math.max(0, ...values.map((value) => formatNumber(value).length)) * 7 + 6;

/** Perkiraan lebar label teks terpanjang (px, huruf 12 px) berikut jaraknya. */
export const textWidth = (labels: readonly string[]): number =>
  Math.max(0, ...labels.map((label) => label.length)) * 7 + 8;

/**
 * Lebar sumbu angka agar tick terpanjang tak terpotong. `width="auto"` recharts masih memotong digit pertama.
 * Tick teratas bisa melewati nilai terbesar, jadi dilebihkan 1,5 kali; tanda minus selalu dicadangkan.
 */
export const valueAxisWidth = (values: readonly number[]): number =>
  Math.max(36, textWidth([`-${Math.ceil(Math.max(0, ...values.map(Math.abs)) * 1.5)}`]) + 6);
