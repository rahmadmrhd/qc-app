import type { SerialPublicReportDto } from '@shared/serial-public';
import type { SerialQcPublicDto } from '@shared/serial-qc-public';

/** Awalan rute publik laporan rusak (sub-aplikasi `/api/public`, di luar `API_ROUTES`). */
export const PUBLIC_REPORT_BASE = '/api/public/serial-reports';

/** Galat memuat halaman publik; `status` 0 = jaringan atau jawaban tak terbaca. */
export class PublicReportError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Laporan publik gagal dimuat (${status})`);
    this.name = 'PublicReportError';
    this.status = status;
  }
  /** Token salah, kedaluwarsa, laporan tak ada, atau kena batas laju: satu pesan seragam di halaman. */
  get isInvalidLink(): boolean {
    return this.status === 404 || this.status === 429;
  }
}

/** URL gambar pesan lewat rute berkas bertoken (server memeriksa bahwa berkas milik pesan pada laporan itu). */
export function publicFileUrl(token: string, fileId: string): string {
  return `${PUBLIC_REPORT_BASE}/${encodeURIComponent(token)}/files/${encodeURIComponent(fileId)}`;
}

/**
 * Memuat laporan lewat tautan bertanda tangan. `fetch` biasa (bukan `api()`): tanpa header kustom, tanpa pemicu
 * "belum login", tanpa cache, dan tanpa Referer (token ada di URL halaman). Cookie sesi (bila ada) ikut terkirim
 * agar server dapat menandai `viewerCanOpen`; token tidak pernah memberi izin.
 */
export async function fetchPublicReport(
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SerialPublicReportDto> {
  let response: Response;
  try {
    response = await fetchImpl(`${PUBLIC_REPORT_BASE}/${encodeURIComponent(token)}`, {
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/json' },
    });
  } catch {
    throw new PublicReportError(0);
  }
  if (!response.ok) throw new PublicReportError(response.status);
  try {
    return (await response.json()) as SerialPublicReportDto;
  } catch {
    throw new PublicReportError(0);
  }
}

/** Awalan rute publik hasil Form QC (sub-aplikasi `/api/public`, di luar `API_ROUTES`). */
export const PUBLIC_QC_BASE = '/api/public/qc-results';

/** Galat memuat halaman publik hasil QC; `status` 0 = jaringan atau jawaban tak terbaca. */
export class PublicQcError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Hasil QC publik gagal dimuat (${status})`);
    this.name = 'PublicQcError';
    this.status = status;
  }
  /** Token salah, dicabut, hasil tak ada, atau kena batas laju: satu pesan seragam di halaman. */
  get isInvalidLink(): boolean {
    return this.status === 404 || this.status === 429;
  }
}

/** URL foto bukti lewat rute berkas bertoken (server memeriksa bahwa foto milik hasil itu). */
export function publicQcFileUrl(token: string, fileId: string): string {
  return `${PUBLIC_QC_BASE}/${encodeURIComponent(token)}/files/${encodeURIComponent(fileId)}`;
}

/** URL logo BU hasil itu (hanya bila `hasLogo`). */
export function publicQcLogoUrl(token: string): string {
  return `${PUBLIC_QC_BASE}/${encodeURIComponent(token)}/logo`;
}

/** URL unduhan PDF hasil Form QC lewat rute bertoken. */
export function publicQcPdfUrl(token: string): string {
  return `${PUBLIC_QC_BASE}/${encodeURIComponent(token)}/pdf`;
}

function pdfFilenameFromDisposition(header: string | null, fallbackSerial: string): string {
  const match = header?.match(/filename="([^"]+)"/i);
  const raw = match?.[1]?.trim() ?? '';
  if (raw !== '' && !raw.includes('/') && !raw.includes('\\')) return raw;
  const clean = fallbackSerial
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[._]+|_+$/g, '')
    .slice(0, 80);
  return `qc-${clean === '' ? 'hasil' : clean}.pdf`;
}

/**
 * Mengunduh berkas PDF hasil Form QC lewat rute publik bertoken tanpa kredensial, tanpa cache, dan tanpa Referer.
 */
export async function fetchPublicQcPdf(
  token: string,
  fallbackSerial = '',
  fetchImpl: typeof fetch = fetch,
): Promise<{ bytes: Uint8Array; mime: string; filename: string }> {
  let response: Response;
  try {
    response = await fetchImpl(publicQcPdfUrl(token), {
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/pdf' },
    });
  } catch {
    throw new PublicQcError(0);
  }
  if (!response.ok) throw new PublicQcError(response.status);
  try {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return {
      bytes,
      mime: 'application/pdf',
      filename: pdfFilenameFromDisposition(
        response.headers.get('content-disposition'),
        fallbackSerial,
      ),
    };
  } catch {
    throw new PublicQcError(0);
  }
}

/**
 * Memuat hasil Form QC lewat tautan bertoken. `fetch` biasa (bukan `api()`), tanpa kredensial: tanpa cookie, tanpa
 * header kustom, tanpa cache, dan tanpa Referer (token ada di URL halaman). Token tidak pernah memberi izin.
 */
export async function fetchPublicQcResult(
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SerialQcPublicDto> {
  let response: Response;
  try {
    response = await fetchImpl(`${PUBLIC_QC_BASE}/${encodeURIComponent(token)}`, {
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/json' },
    });
  } catch {
    throw new PublicQcError(0);
  }
  if (!response.ok) throw new PublicQcError(response.status);
  try {
    return (await response.json()) as SerialQcPublicDto;
  } catch {
    throw new PublicQcError(0);
  }
}
