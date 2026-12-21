import {
  API_ROUTES,
  type ApiVerb,
  downloadOutput,
  formatEtag,
  type RequestParts,
  toRequestParts,
} from '@shared/api';
import { parseApiId, restBase } from '@shared/api-versions';
import {
  type ApiId,
  type ApiInput,
  type ApiOutput,
  ERROR_CODES,
  type ErrorCode,
} from '@shared/contract';
import { observeServerBuild } from '@/app/pwa/build-id';
import { beginBusy } from '@/app/pwa/busy';
import { raiseOutdatedLevel } from '@/app/pwa/client-outdated';
import { isDesktop } from '@/lib/platform';
import { ApiError } from './api-error';
import { XHR_PROGRESS_ON_DESKTOP, xhrSend } from './xhr-upload';

/**
 * Awalan jalur REST v1; jalur tabel (`/brands/{id}`) relatif terhadap awalan versi id-nya (`restBase`). Nilainya tetap
 * `/api/v1` (dipakai sumber gambar dan tes paritas); id berversi (`<id>@2`) memakai awalan versinya di `requestUrl`.
 */
export const API_BASE = restBase(1);
/** Header wajib semua permintaan tulis (mitigasi CSRF di server). */
export const CSRF_HEADERS = { 'X-Requested-With': 'qc' } as const;

export interface ApiClientOptions {
  /** Awalan URL sebelum `/api/v1` (bawaan: origin yang sama). */
  baseUrl?: string;
  /** Bawaan: `fetch` global dipilih saat panggilan (tes dapat menggantinya lewat `vi.stubGlobal`). */
  fetchImpl?: typeof fetch;
}

/** Opsi per panggilan (hanya untuk jalur yang membutuhkan; panggilan biasa tak memakainya). */
export interface ApiCallOptions {
  /** Pembatal permintaan (mis. batas waktu pengurasan antrean). Abort dipetakan ke `UNAVAILABLE` seperti galat jaringan. */
  signal?: AbortSignal;
  /**
   * Progres unggah (byte terkirim dari total). Bila diberikan pada rute non-unduhan, permintaan dikirim lewat
   * `XMLHttpRequest` (`fetch` tak punya progres unggah), kecuali di desktop selama `XHR_PROGRESS_ON_DESKTOP` false.
   * Persen dapat 100% sebelum server selesai menjawab.
   */
  onUploadProgress?(loaded: number, total: number): void;
}

export type ApiCall = <M extends ApiId>(
  id: M,
  input: ApiInput<M>,
  options?: ApiCallOptions,
) => Promise<ApiOutput<M>>;

interface ProblemShape {
  code: ErrorCode;
  detail?: string;
  title?: string;
  requestId?: string;
  fields?: Record<string, string>;
}

function isProblem(value: unknown): value is ProblemShape {
  if (typeof value !== 'object' || value === null) return false;
  const code = (value as { code?: unknown }).code;
  return typeof code === 'string' && (ERROR_CODES as readonly string[]).includes(code);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Galat dari respons non-2xx: problem+json bila ada, selain itu dipetakan dari status (halaman galat proksi). */
function errorFromResponse(status: number, text: string): ApiError {
  const body = parseJson(text);
  if (isProblem(body)) {
    // 412 (If-Match basi) tetap `CONFLICT` agar penanganan di UI tidak berubah.
    const code: ErrorCode = status === 412 ? 'CONFLICT' : body.code;
    return new ApiError(
      code,
      // Hanya teks yang dipakai: `detail`/`title` non-string (proksi atau galat salah bentuk) jatuh ke berikutnya.
      typeof body.detail === 'string'
        ? body.detail
        : typeof body.title === 'string'
          ? body.title
          : 'Terjadi kesalahan pada server',
      typeof body.requestId === 'string' ? body.requestId : '-',
      body.fields,
      { status },
    );
  }
  if (status === 401) {
    return new ApiError('UNAUTHENTICATED', 'Sesi tidak valid atau sudah berakhir', '-', undefined, {
      status,
    });
  }
  if (status === 403)
    return new ApiError('FORBIDDEN', 'Permintaan ditolak', '-', undefined, { status });
  // Bun.serve memutus badan di atas batas dengan 413 polos sebelum aplikasi berjalan (tanpa problem+json).
  if (status === 413) {
    return new ApiError('VALIDATION', 'Badan permintaan terlalu besar', '-', undefined, { status });
  }
  if (status === 429 || status === 503) {
    return new ApiError('UNAVAILABLE', 'Layanan sedang sibuk atau tidak tersedia', '-', undefined, {
      status,
    });
  }
  return new ApiError('INTERNAL', 'Respons server tidak valid', '-', undefined, { status });
}

/** URL permintaan: awalan versi diturunkan dari akhiran id (`qrcodes.save@2` -> `/api/v2`). */
export function requestUrl(baseUrl: string, id: string, parts: RequestParts): string {
  const query = new URLSearchParams(parts.query).toString();
  return `${baseUrl}${restBase(parseApiId(id).version)}${parts.path}${query === '' ? '' : `?${query}`}`;
}

function headersOf(verb: ApiVerb, parts: RequestParts, download: boolean): Record<string, string> {
  const headers: Record<string, string> = { Accept: download ? '*/*' : 'application/json' };
  if (verb !== 'GET') Object.assign(headers, CSRF_HEADERS);
  if (parts.body !== undefined) headers['Content-Type'] = 'application/json';
  // Badan mentah: jenis isinya dari rute. Multipart: biarkan peramban memberi Content-Type beserta boundary.
  if (parts.raw !== undefined) headers['Content-Type'] = parts.raw.contentType;
  if (parts.ifMatch !== undefined) headers['If-Match'] = formatEtag(parts.ifMatch);
  return headers;
}

/** Badan permintaan: JSON, byte mentah (Blob), atau multipart/form-data. */
function bodyOf(parts: RequestParts): string | Blob | FormData | undefined {
  if (parts.raw !== undefined) {
    return new Blob([parts.raw.data as BlobPart], { type: parts.raw.contentType });
  }
  if (parts.multipart !== undefined) {
    const form = new FormData();
    for (const [name, data] of Object.entries(parts.multipart)) {
      form.append(name, new Blob([data as BlobPart]), `${name}.bin`);
    }
    return form;
  }
  return parts.body === undefined ? undefined : JSON.stringify(parts.body);
}

/** Bagian setelah respons (fetch atau XHR): galat non-2xx, unduhan biner, atau JSON. */
function finishResponse<M extends ApiId>(
  id: M,
  input: ApiInput<M>,
  response: { ok: boolean; status: number; headers: Headers },
  text: string,
  bytes: Uint8Array | undefined,
): ApiOutput<M> {
  if (!response.ok) {
    const error = errorFromResponse(response.status, text);
    // Hanya kode dari badan problem+json sah yang dihitung: 426 polos (mis. dari proksi) jatuh ke INTERNAL.
    if (error.code === 'CLIENT_OUTDATED') raiseOutdatedLevel('outdated');
    throw error;
  }
  if (bytes !== undefined) return downloadOutput(id, input, response.headers, bytes);
  if (text === '') return undefined as unknown as ApiOutput<M>;
  const data = parseJson(text);
  if (data === undefined) throw new ApiError('INTERNAL', 'Respons server tidak valid', '-');
  return data as ApiOutput<M>;
}

/**
 * Klien REST bertipe berbasis tabel rute `shared/api.ts`: `api(id, input)` merakit verba, jalur, query, badan,
 * dan `If-Match` dari input datar (bentuk input/keluaran sama dengan kabel lama, jadi `queries.ts` hampir tak
 * berubah). Sesi lewat cookie (`credentials: same-origin`). Galat dipetakan ke `ApiError` dari `code` problem+json.
 */
export function createApiClient(options: ApiClientOptions = {}): ApiCall {
  const baseUrl = (options.baseUrl ?? '').replace(/\/$/, '');
  // Permintaan tulis menandai registri "sibuk" selama berjalan: muat ulang otomatis (PWA) tidak boleh memotongnya.
  async function call<M extends ApiId>(
    id: M,
    input: ApiInput<M>,
    callOptions?: ApiCallOptions,
  ): Promise<ApiOutput<M>> {
    const parts = toRequestParts(id, input);
    const end = parts.verb === 'GET' ? undefined : beginBusy();
    try {
      return await perform(id, input, parts, callOptions);
    } finally {
      end?.();
    }
  }
  async function perform<M extends ApiId>(
    id: M,
    input: ApiInput<M>,
    parts: RequestParts,
    callOptions?: ApiCallOptions,
  ): Promise<ApiOutput<M>> {
    const isDownload = API_ROUTES[id].download !== undefined;
    const url = requestUrl(baseUrl, id, parts);
    const headers = headersOf(parts.verb, parts, isDownload);
    const body = bodyOf(parts);
    const useXhr =
      callOptions?.onUploadProgress !== undefined &&
      !isDownload &&
      (!isDesktop() || XHR_PROGRESS_ON_DESKTOP);
    let status: number;
    let responseHeaders: Headers;
    let text = '';
    let bytes: Uint8Array | undefined;
    try {
      if (useXhr) {
        const result = await xhrSend(url, {
          method: parts.verb,
          headers,
          body,
          ...(callOptions?.signal ? { signal: callOptions.signal } : {}),
          ...(callOptions?.onUploadProgress
            ? { onUploadProgress: callOptions.onUploadProgress }
            : {}),
        });
        status = result.status;
        responseHeaders = result.headers;
        text = result.text;
      } else {
        const doFetch = options.fetchImpl ?? fetch;
        const response = await doFetch(url, {
          method: parts.verb,
          credentials: 'same-origin',
          // JSON jangan pernah dilayani dari cache HTTP peramban (ETag updatedAt bukan validator isi); unduhan biner
          // mengikuti kebijakan Cache-Control server (immutable/revalidate).
          ...(isDownload ? {} : { cache: 'no-store' as const }),
          headers,
          body,
          ...(callOptions?.signal ? { signal: callOptions.signal } : {}),
        });
        status = response.status;
        responseHeaders = response.headers;
        // Unduhan sukses = byte mentah; selain itu teks (JSON atau problem+json).
        if (isDownload && response.ok) bytes = new Uint8Array(await response.arrayBuffer());
        else text = await response.text();
      }
    } catch (error) {
      // Offline, DNS gagal, atau badan terputus: server tidak terjangkau (FR-P15); UI menampilkan data terakhir/antrean.
      if (error instanceof ApiError) throw error;
      throw new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-', undefined, { cause: error });
    }
    observeServerBuild(responseHeaders);
    return finishResponse(
      id,
      input,
      { ok: status >= 200 && status < 300, status, headers: responseHeaders },
      text,
      bytes,
    );
  }
  return call;
}

/** Klien bawaan (origin yang sama). */
export const api: ApiCall = createApiClient();
