import type { FileSize } from '@shared/files';
import { API_BASE } from '@/lib/api/client';

/** URL rute `files.get`; `size` = lebar tetap atau `thumb` (hanya gambar), tanpa/`original` = berkas asli. */
export function fileUrl(id: string, size?: 'thumb' | 'original' | FileSize): string {
  const base = `${API_BASE}/files/${encodeURIComponent(id)}`;
  return size === undefined || size === 'original' ? base : `${base}?size=${size}`;
}
