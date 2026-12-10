import type { ReactNode } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { cn } from '@/lib/utils';

type Tone = 'info' | 'success' | 'warning' | 'destructive';

const ICON_TONE: Record<Tone, string> = {
  success: 'text-success-text',
  info: 'text-info-text',
  warning: 'text-warning-text',
  destructive: 'text-destructive-text',
};

interface StatusSectionProps {
  icon: ReactNode;
  title: string;
  tone: Tone;
  /** Pesan status; selalu berupa teks, warna hanya penegas. */
  summary: string;
  /** Isi tambahan: rincian, pilihan, dan tombol (termasuk "Periksa lagi"). */
  children?: ReactNode;
}

/**
 * Satu bagian status (jaringan komputer atau router jump) di dalam Popover bilah status (Task 9 revisi, 2026-12-10).
 * SELALU bentuk lengkap (judul + kotak pesan + rincian): dulu ada mode "ringkas" satu baris untuk keadaan sehat, tapi
 * kotak status ini kini HANYA dipakai di dalam Popover berlebar tetap (384px) — baris ringkas (judul + pesan + tombol
 * sejajar) tak pernah cukup lebar di sana dan membuat teks bertumpuk (laporan uji perangkat nyata); dibuang, bukan
 * dipertahankan sebagai cabang mati.
 */
export function StatusSection({ icon, title, tone, summary, children }: StatusSectionProps) {
  const heading = (
    <span className="flex items-center gap-2 text-sm font-medium">
      <span aria-hidden="true" className={cn('shrink-0 [&_svg]:size-4', ICON_TONE[tone])}>
        {icon}
      </span>
      {title}
    </span>
  );

  return (
    <section aria-label={title} className="space-y-3 py-3 first:pt-0 last:pb-0">
      <h3>{heading}</h3>
      <Alert color={tone}>
        <AlertDescription>{summary}</AlertDescription>
      </Alert>
      {children}
    </section>
  );
}
