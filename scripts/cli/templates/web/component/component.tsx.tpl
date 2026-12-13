import { cn } from 'cn';
import type { ReactNode } from 'react';

export interface {{pascal}}Props {
  title: string;
  className?: string | undefined;
  children?: ReactNode;
}

/** {{pascal}}: komponen kecil modul {{module}}. Ganti isinya; pakai token warna semantik (`text-muted-foreground`, `bg-card`), bukan palet mentah. */
export function {{pascal}}({ title, className, children }: {{pascal}}Props) {
  return (
    <section
      aria-label={title}
      className={cn('space-y-2 rounded-lg border bg-card p-4', className)}
    >
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}
