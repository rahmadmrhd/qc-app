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
  /** Satu garis ringkas (keadaan sehat). Tanpa `compact` = bagian lengkap dengan kotak pesan dan `children`. */
  compact: boolean;
  /** Pesan status; selalu berupa teks, warna hanya penegas. */
  summary: string;
  /** Rincian kecil di samping pesan saat ringkas (mis. adapter dan alamat). */
  meta?: string;
  /** Tombol di kanan baris ringkas. */
  action?: ReactNode;
  /** Isi tambahan saat tidak ringkas: rincian, pilihan, dan tombol. */
  children?: ReactNode;
}

/**
 * Satu baris status dalam kartu "Koneksi" (jaringan komputer dan router jump). Saat sehat hanya satu garis supaya halaman
 * tidak penuh kartu besar; saat butuh perhatian melebar menampilkan pesan dan tindakan.
 */
export function StatusSection({
  icon,
  title,
  tone,
  compact,
  summary,
  meta,
  action,
  children,
}: StatusSectionProps) {
  const heading = (
    <span className="flex items-center gap-2 text-sm font-medium">
      <span aria-hidden="true" className={cn('shrink-0 [&_svg]:size-4', ICON_TONE[tone])}>
        {icon}
      </span>
      {title}
    </span>
  );

  if (compact) {
    return (
      <section
        aria-label={title}
        className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0"
      >
        <div className="w-44 shrink-0">{heading}</div>
        <div className="min-w-0 flex-1">
          <p className="text-sm">{summary}</p>
          {meta ? <p className="text-xs text-muted-foreground">{meta}</p> : null}
        </div>
        {action}
      </section>
    );
  }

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
