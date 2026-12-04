import { useQueries } from '@tanstack/react-query';
import { brandOptionsQueryOptions } from '../queries';

/** Batas id pada satu panggilan `clBrands.options`. */
const IDS_PER_CALL = 20;

export interface BrandNames {
  /** Nama per id Merk hidup; id yang tak ada di sini setelah `ready` = Merk tidak ditemukan. */
  names: ReadonlyMap<string, string>;
  /** Semua id sudah dijawab server. Selama `false`, jangan menyimpulkan ada Merk yang hilang. */
  ready: boolean;
  isError: boolean;
  /** Memuat ulang id yang belum terjawab ("Coba lagi" sesudah gagal). */
  retry: () => void;
}

/** Nama Merk untuk ditampilkan; "Merk tidak ditemukan" hanya disimpulkan setelah server menjawab semua id. */
export function brandTitleOf(brands: BrandNames, brandId: string): string {
  const name = brands.names.get(brandId);
  if (name !== undefined) return name;
  if (brands.ready) return 'Merk tidak ditemukan';
  return brands.isError ? 'Merk' : 'Memuat…';
}

/** Meresolusi nama Merk untuk sekumpulan id, dipecah per 20. */
export function useBrandNames(ids: readonly string[]): BrandNames {
  const unique = [...new Set(ids)];
  const chunks: string[][] = [];
  for (let at = 0; at < unique.length; at += IDS_PER_CALL) {
    chunks.push(unique.slice(at, at + IDS_PER_CALL));
  }
  const results = useQueries({
    queries: chunks.map((chunk) => brandOptionsQueryOptions({ ids: chunk })),
  });
  const names = new Map<string, string>();
  for (const result of results) {
    for (const option of result.data?.items ?? []) names.set(option.id, option.name);
  }
  return {
    names,
    ready: results.every((result) => result.data !== undefined),
    isError: results.some((result) => result.isError && result.data === undefined),
    retry: () => {
      for (const result of results) if (result.data === undefined) void result.refetch();
    },
  };
}
