import type {
  ListArrivalRowsInput,
  ListArrivalSerialGroupsInput,
  ListArrivalSerialsInput,
  ListArrivalsInput,
} from '@shared/contract';

export type ArrivalListFilter = Omit<ListArrivalsInput, 'cursor'>;
export type ArrivalSerialsFilter = Omit<ListArrivalSerialsInput, 'cursor'>;
export type ArrivalSerialGroupsFilter = Omit<ListArrivalSerialGroupsInput, 'cursor'>;
export type ArrivalRowsFilter = Omit<ListArrivalRowsInput, 'id' | 'cursor'>;

/** Kunci cache Barang Masuk; sengaja tidak masuk whitelist `query-persist`. */
export const arrivalKeys = {
  all: ['arrival'] as const,
  listRoot: ['arrival', 'list'] as const,
  list: (filter: ArrivalListFilter) => ['arrival', 'list', filter] as const,
  one: (id: string) => ['arrival', 'one', id] as const,
  serialsRoot: ['arrival', 'serials'] as const,
  serials: (filter: ArrivalSerialsFilter) => ['arrival', 'serials', filter] as const,
  serialGroups: (filter: ArrivalSerialGroupsFilter) =>
    ['arrival', 'serials', 'groups', filter] as const,
  typeOptions: (query: string, ids: readonly string[]) =>
    ['arrival', 'type-options', query, ids] as const,
  rowsRoot: (id: string) => ['arrival', 'rows', id] as const,
  rows: (id: string, filter: ArrivalRowsFilter) => ['arrival', 'rows', id, filter] as const,
};
