import { ApiError, api, describeError } from '@/lib/api';

/** Mengambil Google Spreadsheet publik lewat server (`serials.fetchSheet`) sebagai berkas `.xlsx`. */
export async function fetchSheetFile(url: string): Promise<File> {
  const data = await api('serials.fetchSheet', { url });
  const name = data.filename.toLowerCase().endsWith('.xlsx')
    ? data.filename
    : `${data.filename}.xlsx`;
  return new File([new Uint8Array(data.bytes)], name);
}

/** Teks galat baca berkas/unduhan: pesan pengurai berkas ditampilkan apa adanya. */
export function sheetErrorText(error: unknown): string {
  if (error instanceof ApiError) return describeError(error);
  return error instanceof Error ? error.message : 'File tidak bisa dibaca.';
}
