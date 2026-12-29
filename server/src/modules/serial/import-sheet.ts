import { createHash } from 'node:crypto';
import { type Env, nowOf } from '@server/core/env';
import { appError } from '@server/core/errors';
import { readObject } from '@server/core/validate';
import { readBytesLimited } from '@server/http/body';
import { filenameFromDisposition } from '@shared/api';
import type { FetchSheetInput, FetchSheetResult } from '@shared/contract';

export const SHEET_MAX_BYTES = 10 * 1024 * 1024;
export const SHEET_ATTEMPT_LIMIT = 20;
const WINDOW_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 20_000;
/** Bun memutus koneksi yang diam 10 detik; rute ini menunggu unduhan lebih lama dari itu. */
export const SHEET_REQUEST_PATH = '/api/v1/serials/import-sheet';
export const SHEET_IDLE_SECONDS = TIMEOUT_MS / 1000 + 10;
const MAX_REDIRECTS = 5;
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const NOT_SHARED_MESSAGE = 'Spreadsheet belum dibagikan ke siapa saja yang punya link';
const FETCH_FAILED_MESSAGE =
  'Spreadsheet gagal diambil. Coba lagi, atau unduh sebagai .xlsx lalu impor berkasnya.';
const TOO_LARGE_MESSAGE = 'Spreadsheet lebih dari 10 MB';
const BAD_LINK_MESSAGE =
  'Tautan tidak dikenali. Tempel tautan spreadsheet dari docs.google.com/spreadsheets.';

const rejected = (message: string) => appError('VALIDATION', message);

/**
 * ID spreadsheet dari tautan yang ditempel. Hanya ID ini yang dipakai menyusun alamat unduhan, sehingga host, query,
 * dan userinfo dari pengguna tak pernah ikut diambil server (SSRF).
 */
export function spreadsheetIdOf(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'docs.google.com') return null;
  const match = /^\/spreadsheets(?:\/u\/\d{1,3})?\/d\/([A-Za-z0-9_-]{20,100})(?:\/|$)/.exec(
    url.pathname,
  );
  return match?.[1] ?? null;
}

function isAllowedHop(url: URL): boolean {
  return (
    url.protocol === 'https:' &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    (url.hostname === 'docs.google.com' || url.hostname.endsWith('.googleusercontent.com'))
  );
}

export function validateFetchSheet(raw: unknown): FetchSheetInput {
  const reader = readObject(raw);
  const url = reader.str('url', { required: true, max: 500 });
  if (url !== '' && spreadsheetIdOf(url) === null) reader.fail('url', BAD_LINK_MESSAGE);
  reader.done();
  return { url };
}

/** Percobaan (berhasil atau tidak) dihitung: rute ini membuat server menghubungi pihak luar. */
async function countAttempt(env: Env, email: string): Promise<void> {
  const key = `serial-sheet:${createHash('sha256').update(email).digest('hex')}`;
  const now = nowOf(env);
  const cutoff = now - WINDOW_MS;
  await env.DB.prepare(
    'INSERT INTO rate_limits (`key`, count, window_start) VALUES (?, 1, ?) ON DUPLICATE KEY UPDATE count = IF(window_start < ?, 1, count + 1), window_start = IF(window_start < ?, ?, window_start)',
  )
    .bind(key, now, cutoff, cutoff, now)
    .run();
  const row = await env.DB.prepare('SELECT count FROM rate_limits WHERE `key` = ?')
    .bind(key)
    .first<{ count: number | string }>();
  if (row && Number(row.count) > SHEET_ATTEMPT_LIMIT) {
    throw Object.assign(
      rejected('Terlalu sering mengambil spreadsheet. Coba lagi 10 menit lagi.'),
      {
        status: 429,
      },
    );
  }
}

/** Redirect diikuti manual agar tiap tujuan diperiksa; tanpa kredensial apa pun (hanya yang publik yang terbaca). */
async function download(
  fetcher: typeof fetch,
  id: string,
): Promise<{ bytes: Uint8Array; filename: string }> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = new URL(`https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetcher(url.href, { redirect: 'manual', signal, credentials: 'omit' });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      const next = new URL(response.headers.get('location') ?? '', url);
      if (next.hostname === 'accounts.google.com') throw rejected(NOT_SHARED_MESSAGE);
      if (!isAllowedHop(next)) throw rejected(FETCH_FAILED_MESSAGE);
      url = next;
      continue;
    }
    const type = response.headers.get('content-type') ?? '';
    const hidden = [401, 403, 404].includes(response.status) || type.startsWith('text/html');
    if (hidden || response.status !== 200) {
      await response.body?.cancel();
      throw rejected(hidden ? NOT_SHARED_MESSAGE : FETCH_FAILED_MESSAGE);
    }
    const bytes = await readBytesLimited(response, SHEET_MAX_BYTES);
    if (bytes === undefined) throw rejected(TOO_LARGE_MESSAGE);
    // Berkas xlsx = ZIP ("PK"); selain itu bukan hasil ekspor.
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw rejected(NOT_SHARED_MESSAGE);
    const filename = filenameFromDisposition(response.headers.get('content-disposition'));
    return { bytes, filename: filename || 'spreadsheet.xlsx' };
  }
  throw rejected(FETCH_FAILED_MESSAGE);
}

export async function fetchSheet(
  env: Env,
  user: { email: string },
  input: FetchSheetInput,
): Promise<FetchSheetResult> {
  const id = spreadsheetIdOf(input.url);
  if (id === null) throw rejected(BAD_LINK_MESSAGE);
  await countAttempt(env, user.email);
  try {
    return { ...(await download(env.FETCH ?? fetch, id)), mime: XLSX_MIME };
  } catch (error) {
    if (error instanceof Error && error.name === 'AppError') throw error;
    // Galat asli sengaja dibuang: pesannya dapat memuat alamat (dan ID) spreadsheet.
    throw rejected(FETCH_FAILED_MESSAGE);
  }
}
