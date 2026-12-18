import type { SerialArrivalDto } from '@shared/contract';
import { Link } from '@tanstack/react-router';
import { cn } from 'cn';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { formatDay } from '../lib/labels';

export interface ArrivalSectionProps {
  arrival: SerialArrivalDto | null | undefined;
  /** Id tipe yang tercatat pada serial ini, dibandingkan dengan `arrival.itemId`. */
  serialItemId: string;
}

/**
 * Kartu "Kedatangan" pada halaman detail Serial Number (spek 2026-12-18 §5.5).
 * Tidak dirender bila serial tidak ada di entry Barang Masuk mana pun (`arrival == null`).
 */
export function ArrivalSection({ arrival, serialItemId }: ArrivalSectionProps) {
  const [showOthers, setShowOthers] = useState(false);

  if (!arrival) return null;

  const matchesArrival = arrival.itemId === serialItemId;

  return (
    <section aria-label="Kedatangan" className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
        <h2 className="text-sm font-semibold">Kedatangan</h2>
        <Badge variant="soft" color="info">
          Barang Masuk
        </Badge>
      </div>
      <div className="space-y-3 p-4">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">Entry</dt>
            <dd className="mt-0.5 min-w-0 break-words">
              {arrival.canOpen ? (
                <Link
                  to="/serial/barang-masuk/$entryId"
                  params={{ entryId: arrival.entryId }}
                  className="font-medium text-info-text underline-offset-4 hover:underline"
                >
                  {arrival.number}
                </Link>
              ) : (
                <span className="font-medium">{arrival.number}</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Tanggal kedatangan</dt>
            <dd className="mt-0.5">{formatDay(arrival.arrivedOn)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">No PO</dt>
            <dd className="mt-0.5 min-w-0 break-words">{arrival.poNumber || '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Carton ID</dt>
            <dd className="mt-0.5 min-w-0 break-all font-mono">{arrival.cartonId || '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Brand</dt>
            <dd className="mt-0.5 min-w-0 break-words">{arrival.brandName}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">BU</dt>
            <dd className="mt-0.5 min-w-0 break-words">{arrival.buLabel}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">SKU dari vendor</dt>
            <dd className="mt-0.5 min-w-0 break-words">{arrival.sku}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Tipe saat dicatat</dt>
            <dd className="mt-0.5 space-y-1">
              {matchesArrival ? (
                <Badge variant="soft" color="success">
                  Sesuai kedatangan
                </Badge>
              ) : (
                <>
                  <Badge variant="soft" color="warning">
                    Tipe berbeda dari kedatangan
                  </Badge>
                  <p className="text-xs text-muted-foreground">
                    Kedatangan mencatat: {arrival.itemName}
                  </p>
                </>
              )}
            </dd>
          </div>
        </dl>

        {arrival.others.length > 0 ? (
          <div className="border-t pt-3">
            <button
              type="button"
              aria-expanded={showOthers}
              onClick={() => setShowOthers((prev) => !prev)}
              className="flex min-h-9 w-full items-center gap-1.5 text-left text-xs text-muted-foreground hover:text-foreground"
            >
              <ChevronDown
                aria-hidden
                className={cn('size-4 shrink-0 transition-transform', !showOthers && '-rotate-90')}
              />
              <span>Juga tercatat di {arrival.others.length} entry lebih lama</span>
            </button>
            {showOthers ? (
              <ul className="mt-2 space-y-1.5 pl-5 text-xs text-muted-foreground">
                {arrival.others.map((other) => (
                  <li key={other.entryId} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-medium text-foreground">{other.number}</span>
                    <span>{formatDay(other.arrivedOn)}</span>
                    <span>· {other.itemName}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
