import { cn } from 'cn';
import type { ComponentProps, ReactNode } from 'react';
import { Button } from '@/components/ui/button';

/**
 * Wadah aksi mengambang ponsel di kanan bawah: di atas area aman, bar aksi bawah (`--action-bar-h`), dan papan ketik
 * (`--kb`). Halaman pemakai memberi padding bawah agar isi terakhir tak tertutup.
 */
export function FabDock({
  tour,
  busy,
  children,
}: {
  /** `data-tour` untuk panduan interaktif. */
  tour?: string;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-label="Aksi halaman"
      aria-busy={busy || undefined}
      data-slot="fab-dock"
      data-tour={tour}
      className="fixed right-4 bottom-[calc(1rem+max(env(safe-area-inset-bottom),var(--action-bar-h,0px)+var(--kb,0px)+var(--status-bar-h,0px)))] z-30 flex flex-col items-end"
    >
      {children}
    </section>
  );
}

/** Tombol mengambang bulat 56 px (ikon saja, wajib `aria-label`); meneruskan props agar dapat jadi pemicu menu. */
export function Fab({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      size="icon"
      data-slot="fab"
      className={cn(
        'size-14 touch:size-14 rounded-full shadow-lg [&_svg:not([class*=size-])]:size-6',
        className,
      )}
      {...props}
    />
  );
}
