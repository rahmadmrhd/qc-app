import { z } from 'zod';
import { FILTER_LIST_MAX } from '@/lib/filter-limits';
import type { ArrivalListFilter } from '../keys';

/** Search params daftar Barang Masuk; nilai tak sah dibuang agar URL lama/rusak tetap terbuka. */
export const arrivalsSearchSchema = z.object({
  q: z.string().optional().catch(undefined),
  brandIds: z.array(z.string().max(100)).max(FILTER_LIST_MAX).optional().catch(undefined),
  buIds: z.array(z.string().max(100)).max(FILTER_LIST_MAX).optional().catch(undefined),
  itemIds: z.array(z.string().max(100)).max(FILTER_LIST_MAX).optional().catch(undefined),
  status: z.enum(['live', 'deleted']).optional().catch(undefined),
  /** Tampilan daftar: per entry (bawaan) atau per serial lintas entry. */
  view: z.enum(['entry', 'serial']).optional().catch(undefined),
  /** Urutan pengelompokan tampilan per serial. */
  groupBy: z.enum(['entry-item', 'item-entry']).optional().catch(undefined),
});

export type ArrivalsSearch = z.infer<typeof arrivalsSearchSchema>;

/** Mengonversi search param ke filter query; `?status=deleted` tanpa hak `edit` jatuh ke daftar hidup. */
export function arrivalFilterOfSearch(search: ArrivalsSearch, canEdit: boolean): ArrivalListFilter {
  const filter: ArrivalListFilter = {};
  const q = search.q?.trim();
  if (q) filter.q = q;
  if (search.brandIds && search.brandIds.length > 0) filter.brandIds = search.brandIds;
  if (search.buIds && search.buIds.length > 0) filter.buIds = search.buIds;
  if (search.itemIds && search.itemIds.length > 0) filter.itemIds = search.itemIds;
  if (search.status === 'deleted' && canEdit) filter.status = 'deleted';
  return filter;
}
