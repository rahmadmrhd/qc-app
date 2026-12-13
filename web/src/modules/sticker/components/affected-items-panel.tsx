import { type ItemFilter, isEmptyItemFilter } from '@shared/item-match';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { describeError } from '@/lib/api/describe-error';
import { previewableFilter } from '../lib/item-filter';
import { stickerTypeAffectedQuery } from '../queries';

/** Jeda ketik sebelum pratinjau dimuat ulang (ms). */
const PREVIEW_DELAY_MS = 500;

function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

export interface AffectedItemsPanelProps {
  filter: ItemFilter;
  /** Pratinjau tak ditampilkan bila pemanggil tak berhak membaca item. */
  enabled?: boolean;
}

/**
 * Panel "Tipe terdampak": item yang lolos filter yang BELUM disimpan, jumlah yang dikecualikan oleh pola exclude, dan
 * daftar (maks. 100) bertanda "dikecualikan oleh <pola>". Dimuat dengan jeda ketik dan hanya untuk filter yang sah.
 */
export function AffectedItemsPanel({ filter, enabled = true }: AffectedItemsPanelProps) {
  const ready = previewableFilter(filter);
  const debounced = useDebounced(ready, PREVIEW_DELAY_MS);
  const query = useQuery({
    ...stickerTypeAffectedQuery(debounced ?? { include: [], exclude: [] }),
    enabled: enabled && debounced !== null,
    placeholderData: keepPreviousData,
  });
  if (!enabled) return null;
  if (ready === null) {
    // Ada baris tetapi belum sah (mis. pola masih kosong): jangan menyebut "tanpa batasan".
    if (!isEmptyItemFilter(filter)) {
      return (
        <p className="text-sm text-muted-foreground" data-testid="affected-incomplete">
          Lengkapi pola untuk melihat tipe terdampak.
        </p>
      );
    }
    return (
      <p className="text-sm text-muted-foreground" data-testid="affected-empty">
        Tanpa batasan tipe: berlaku bagi semua tipe item menurut aturan jenis.
      </p>
    );
  }
  if (query.isError) {
    return (
      <p role="alert" className="text-sm text-destructive-text">
        {describeError(query.error)}
      </p>
    );
  }
  const data = query.data;
  if (data === undefined) {
    return <p className="text-sm text-muted-foreground">Memuat tipe terdampak...</p>;
  }
  return (
    <div className="space-y-2" data-testid="affected-panel" aria-live="polite">
      <p className="text-sm font-medium">Tipe terdampak</p>
      <p className="text-sm">
        {data.matched} dari {data.total} tipe memenuhi aturan
        {data.excluded > 0 ? `, ${data.excluded} dikecualikan` : ''}.
      </p>
      {data.items.length > 0 ? (
        <ul className="max-h-60 divide-y overflow-y-auto rounded-md border text-sm">
          {data.items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-baseline gap-x-2 px-3 py-1.5">
              <span className={item.excludedBy ? 'text-muted-foreground line-through' : undefined}>
                {item.brand} {item.model}
              </span>
              {item.excludedBy ? (
                <span className="text-xs text-warning-text">
                  dikecualikan oleh {item.excludedBy}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {data.truncated ? (
        <p className="text-xs text-muted-foreground">Daftar dibatasi 100 baris pertama.</p>
      ) : null}
    </div>
  );
}
