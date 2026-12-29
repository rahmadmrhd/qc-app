import type { ListStatusFilter } from '@shared/batch';

export interface QcFormListFilter {
  query: string;
  status: ListStatusFilter;
}

export const DEFAULT_QC_FORM_FILTER: QcFormListFilter = { query: '', status: 'all' };

export const qcFormKeys = {
  all: ['qcform'] as const,
  list: ['qcform', 'list'] as const,
  page: (filter: QcFormListFilter) => ['qcform', 'list', filter] as const,
  one: (id: string) => ['qcform', 'one', id] as const,
  versions: (id: string) => ['qcform', 'versions', id] as const,
  itemOptions: (query: string) => ['qcform', 'itemOptions', query] as const,
};
