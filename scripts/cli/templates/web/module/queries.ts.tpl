import type { {{dto}}, {{saveInput}} } from '{{typesModule}}';
import { type QueryClient, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export const {{camel}}Keys = {
  all: ['{{apiGroup}}'] as const,
  list: ['{{apiGroup}}', 'list'] as const,
  one: (id: string) => ['{{apiGroup}}', 'one', id] as const,
};

export function {{camel}}ListQueryOptions() {
  return queryOptions({ queryKey: {{camel}}Keys.list, queryFn: () => api('{{apiGroup}}.list', null) });
}

/** Satu {{label}}; data awal dari daftar yang sudah termuat, jadi View yang dibuka dari daftar langsung tampil. */
export function {{camel}}QueryOptions(queryClient: QueryClient, id: string) {
  const seed = queryClient.getQueryData<{{dto}}[]>({{camel}}Keys.list)?.find((row) => row.id === id);
  return queryOptions({
    queryKey: {{camel}}Keys.one(id),
    queryFn: () => api('{{apiGroup}}.get', { id }),
    retry: false,
    ...(seed
      ? {
          initialData: seed,
          initialDataUpdatedAt: queryClient.getQueryState({{camel}}Keys.list)?.dataUpdatedAt ?? 0,
        }
      : {}),
  });
}

export function useSave{{pascal}}() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {{saveInput}}) => api('{{apiGroup}}.save', input),
    onSuccess: async (saved) => {
      queryClient.setQueryData({{camel}}Keys.one(saved.id), saved);
      await queryClient.invalidateQueries({ queryKey: {{camel}}Keys.all });
    },
  });
}
