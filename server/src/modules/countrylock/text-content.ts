import { appError } from '@server/core/errors';
import {
  CL_SETTINGS_FOLDER_MESSAGE,
  CL_TEXT_MAX_BYTES,
  isClTextContent,
  isReservedFolderPath,
  validateNewClPath,
} from '@shared/countrylock-bundle';
import { CL_REJECT_PREFIX, clRejectContent, clRejectName } from '@shared/countrylock-reject';

// `ignoreBOM`: BOM dipertahankan sebagai karakter, sehingga teks yang disandikan ulang sama persis byte demi byte.
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Isi `bytes` sebagai teks bila memenuhi aturan berkas teks Country Lock (spek 2026-12-04 §7.6), selain itu `null`. */
export function decodeClText(bytes: Uint8Array): string | null {
  if (bytes.length > CL_TEXT_MAX_BYTES) return null;
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    return null;
  }
  return isClTextContent(text, bytes.length) ? text : null;
}

/**
 * Alasan jalur berkas BARU ditolak, atau `null`: aturan karakter (spek 2026-12-04 §5), folder `settings.json` (§7.1), lalu
 * daftar tolak menurut nama (§7.8). Berkas yang sudah tersimpan tidak diperiksa.
 */
export function newClFileProblem(path: string): string | null {
  const problem = validateNewClPath(path);
  if (problem !== null) return problem;
  if (path.includes('/') && isReservedFolderPath(path)) return CL_SETTINGS_FOLDER_MESSAGE;
  const reason = clRejectName(path.slice(path.lastIndexOf('/') + 1));
  return reason === '' ? null : `${CL_REJECT_PREFIX}${reason}`;
}

export function assertNewFileName(path: string, field: string): void {
  const problem = newClFileProblem(path);
  if (problem !== null) throw appError('VALIDATION', problem, { [field]: problem });
}

/** Alasan ISI BARU ditolak menurut tandanya (spek §7.8), atau `null`. */
export function clContentProblem(bytes: Uint8Array): string | null {
  const reason = clRejectContent(bytes.subarray(0, 64));
  return reason === '' ? null : `${CL_REJECT_PREFIX}${reason}`;
}

export function assertAcceptedContent(bytes: Uint8Array, field: string): void {
  const problem = clContentProblem(bytes);
  if (problem !== null) throw appError('VALIDATION', problem, { [field]: problem });
}
