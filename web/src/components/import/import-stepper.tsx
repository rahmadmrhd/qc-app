import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Penunjuk langkah halaman impor; `step` mulai dari 1. */
export function ImportStepper({ labels, step }: { labels: readonly string[]; step: number }) {
  return (
    <ol className="flex flex-wrap gap-2 text-xs sm:text-sm" aria-label="Langkah impor">
      {labels.map((label, index) => {
        const current = index + 1 === step;
        const done = index + 1 < step;
        return (
          <li
            key={label}
            className={cn(
              'flex items-center gap-2 rounded-full border px-3 py-1',
              current ? 'border-foreground text-foreground' : 'border-border text-muted-foreground',
            )}
          >
            <span
              className={cn(
                'grid size-5 place-items-center rounded-full text-xs font-medium',
                current
                  ? 'bg-primary text-primary-foreground'
                  : done
                    ? 'bg-success text-success-foreground'
                    : 'bg-muted text-muted-foreground',
              )}
            >
              {done ? <Check className="size-3" aria-hidden /> : index + 1}
            </span>
            {label}
          </li>
        );
      })}
    </ol>
  );
}
