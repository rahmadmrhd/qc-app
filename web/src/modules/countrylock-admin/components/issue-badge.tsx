import type { ClIssue } from '@shared/countrylock-bundle';
import { useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

const SEVERITY_LABELS: Record<ClIssue['severity'], string> = {
  error: 'Kesalahan',
  warning: 'Peringatan',
};

/**
 * Lencana "N peringatan" sebuah berkas beserta tooltip daftar temuannya, kesalahan lebih dulu (spek 2026-12-05 §5.1).
 * Berupa tombol agar dapat difokus keyboard dan diketuk di layar sentuh tanpa membuka berkasnya.
 */
export function IssueBadge({ path, issues }: { path: string; issues: readonly ClIssue[] }) {
  const [open, setOpen] = useState(false);
  /** Dibuka dengan klik: klik berikutnya menutup. Yang terbuka karena arahan kursor atau fokus justru dikunci. */
  const pinned = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (issues.length === 0) return null;
  const sorted = [...issues].sort(
    (a, b) => Number(b.severity === 'error') - Number(a.severity === 'error'),
  );
  const errors = issues.filter((issue) => issue.severity === 'error').length;
  const change = (next: boolean) => {
    if (!next) pinned.current = false;
    setOpen(next);
  };

  return (
    <Tooltip open={open} onOpenChange={change}>
      <TooltipTrigger asChild>
        <button
          ref={trigger}
          type="button"
          data-no-open=""
          data-no-longpress=""
          aria-label={`${issues.length} peringatan untuk ${path}${errors === 0 ? '' : ` (${errors} kesalahan)`}`}
          className="touch:min-h-11 inline-flex items-center rounded-4xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          // Radix menutup tooltip pada pointerdown dan klik pemicunya; keduanya ditahan agar ketukan dapat membuka.
          onPointerDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.preventDefault();
            const next = !pinned.current;
            pinned.current = next;
            setOpen(next);
          }}
        >
          <Badge variant="soft" color={sorted[0]?.severity === 'error' ? 'destructive' : 'warning'}>
            {issues.length} peringatan
          </Badge>
        </button>
      </TooltipTrigger>
      <TooltipContent
        collisionPadding={8}
        className="block max-w-xs"
        // Bagi Radix pemicunya "di luar" isi tooltip; tanpa ini ketukan kedua menutup lalu langsung membuka lagi.
        onPointerDownOutside={(event) => {
          if (trigger.current?.contains(event.target as Node)) event.preventDefault();
        }}
      >
        <ul className="space-y-1">
          {sorted.map((issue, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: dua temuan dapat sama persis; daftarnya tak berubah urut
            <li key={`${issue.code}\u0000${issue.message}\u0000${index}`} className="break-words">
              <span className="font-semibold">{SEVERITY_LABELS[issue.severity]}:</span>{' '}
              {issue.message}
            </li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}
