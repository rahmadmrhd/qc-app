import type { FileSize } from '@shared/files';
import { queryOptions, type UseQueryResult, useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useState } from 'react';
import { api } from '@/lib/api';

export type FileVariant = 'thumb' | FileSize;

export const fileKeys = {
  one: (id: string, size?: FileVariant) =>
    (size === undefined ? ['files', id] : ['files', id, size]) as readonly string[],
};

/**
 * Isi berkas tidak pernah berubah untuk id yang sama, jadi di-cache lama. `size` = varian kecil dari server
 * (`files.get?size=`, hanya gambar); tanpa `size` = berkas asli.
 */
export function fileQueryOptions(id: string, size?: FileVariant) {
  return queryOptions({
    queryKey: fileKeys.one(id, size),
    queryFn: () => api('files.get', size === undefined ? { id } : { id, size: String(size) }),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 30 * 60 * 1000,
  });
}

export function useFileUrl(
  id: string,
  size?: FileVariant,
): {
  url: string | null;
  isLoading: boolean;
  isError: boolean;
} {
  // Id kosong = tidak ada berkas (mis. konfigurasi tanpa logo): jangan memanggil server.
  return useBlobUrl(useQuery({ ...fileQueryOptions(id, size), enabled: id !== '' }));
}

/** URL objek (Blob) dari query yang hasilnya berisi `bytes` + `mime` (mis. `files.get`, `postelFiles.get`). */
export function useBlobUrl(
  query: Pick<
    UseQueryResult<{ bytes: Uint8Array; mime: string }>,
    'data' | 'isLoading' | 'isError'
  >,
): {
  url: string | null;
  isLoading: boolean;
  isError: boolean;
  mime?: string;
} {
  const data = query.data;
  // URL objek (Blob) dibuat di EFEK LAYOUT (bukan saat render; berjalan sebelum paint) dan di-revoke oleh cleanup efek
  // yang sama: render yang dibuang tidak membocorkan URL, dan siklus mount-cleanup-mount StrictMode membuat ulang
  // URL yang dipakai. URL disimpan berpasangan dengan data asalnya: URL milik data lain (id sebelumnya) tak pernah
  // dikembalikan, dan selama data ada tetapi URL belum dibuat status tetap "memuat" (bukan galat yang berkedip).
  const [made, setMade] = useState<{ data: typeof data; url: string } | null>(null);
  useLayoutEffect(() => {
    if (!data) {
      setMade(null);
      return;
    }
    const objectUrl = URL.createObjectURL(new Blob([data.bytes as BlobPart], { type: data.mime }));
    setMade({ data, url: objectUrl });
    return () => URL.revokeObjectURL(objectUrl);
  }, [data]);
  const url = data !== undefined && made?.data === data ? made.url : null;
  return {
    url,
    mime: data?.mime,
    isLoading: query.isLoading || (data !== undefined && url === null),
    isError: query.isError,
  };
}
