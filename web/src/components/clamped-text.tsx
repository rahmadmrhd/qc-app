import { useState } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/**
 * Pesan panjang yang tidak boleh melebarkan tabel/kartu: dibungkus dan dipotong `lines` baris, isi penuh lewat Tooltip
 * (hover/fokus di desktop, ketuk di layar sentuh). Pesan pendek tampil apa adanya.
 */
export function ClampedText({
  text,
  lines = 2,
  className,
}: {
  text: string;
  lines?: 1 | 2 | 3;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const clamp = lines === 1 ? 'line-clamp-1' : lines === 3 ? 'line-clamp-3' : 'line-clamp-2';
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-testid="clamped-text"
          onClick={() => setOpen((value) => !value)}
          className={cn('block min-w-0 cursor-help break-words text-left', clamp, className)}
        >
          {text}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[min(22rem,90vw)] whitespace-normal break-words">
        {text}
      </TooltipContent>
    </Tooltip>
  );
}
