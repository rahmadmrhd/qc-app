import type { ListArrivalRowsInput, ListArrivalsInput } from '@shared/contract';

export type ArrivalListFilter = Omit<ListArrivalsInput, 'cursor'>;
export type ArrivalRowsFilter = Omit<ListArrivalRowsInput, 'id' | 'cursor'>;

/** Kunci cache Barang Masuk; sengaja tidak masuk whitelist `query-persist`. */
export const arrivalKeys = {
  all: ['arrival'] as const,
  listRoot: ['arrival', 'list'] as const,
  list: (filter: ArrivalListFilter) => ['arrival', 'list', filter] as const,
  one: (id: string) => ['arrival', 'one', id] as const,
  rowsRoot: (id: string) => ['arrival', 'rows', id] as const,
  rows: (id: string, filter: ArrivalRowsFilter) => ['arrival', 'rows', id, filter] as const,
};
