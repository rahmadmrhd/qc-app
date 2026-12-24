/**
 * Tautan bertanda tangan ke halaman publik laporan rusak:
 * - v1 (legacy 1-unit): `v1.<caseId>.<expSeconds>.<base64url(sig)>`, kedaluwarsa tersemat di token.
 * - v2 (LP induk banyak unit): `v2.<reportId>.<base64url(sig)>`, masa berlaku dinilai dinamis saat akses
 *   (berlaku selama LP masih terbuka hingga 60 hari WIB setelah seluruh unit non-dikeluarkan selesai).
 */
import { decodeBytes, encodeBytes } from '../../core/base64url';
import { createLinkSigner } from '../../core/signed-link';

const signerV1 = createLinkSigner('qc:serial-report-link:v1');

const V2_LABEL = 'qc:serial-report-link:v2';
const V2_VERSION = 'v2';
const TOKEN_MAX_LENGTH = 300;
const ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const SIG_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const encoder = new TextEncoder();

async function hmacV2Key(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const derived = await crypto.subtle.sign('HMAC', base, encoder.encode(V2_LABEL));
  return crypto.subtle.importKey('raw', derived, { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

/**
 * Waktu kedaluwarsa (epoch ms, akhir detik terakhir yang masih sah) dari token v1 yang SUDAH lolos `verifyReportToken`.
 */
export function reportTokenExpiresAt(token: string): number {
  return Number(token.split('.')[2]) * 1000 + 999;
}

/** Membuat token v1 untuk `caseId` (dipakai uji & jalur tunggal legacy) sampai `expiresAtMs`. */
export function signReportToken(
  secret: string,
  caseId: string,
  expiresAtMs: number,
): Promise<string> {
  return signerV1.sign(secret, caseId, expiresAtMs);
}

/** Membuat token v2 untuk laporan induk `reportId` (berlaku selama terbuka s.d. 60 hari WIB setelah selesai). */
export async function signReportTokenV2(secret: string, reportId: string): Promise<string> {
  const payload = `${V2_VERSION}.${reportId}`;
  const key = await hmacV2Key(secret, 'sign');
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(payload)));
  return `${payload}.${encodeBytes(sig)}`;
}

/** `{ caseId }` untuk token v1 sah; selain itu `null`. */
export async function verifyReportToken(
  secret: string,
  token: string,
  nowMs: number,
): Promise<{ caseId: string } | null> {
  const verified = await signerV1.verify(secret, token, nowMs);
  return verified === null ? null : { caseId: verified.id };
}

/** Memverifikasi token v2 (`v2.<reportId>.<sig>`); mengembalikan `{ reportId }` atau `null`. */
export async function verifyReportTokenV2(
  secret: string,
  token: string,
): Promise<{ reportId: string } | null> {
  if (secret === '' || token.length > TOKEN_MAX_LENGTH) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [version, id, sig] = parts as [string, string, string];
  if (version !== V2_VERSION) return null;
  if (!ID_PATTERN.test(id) || !SIG_PATTERN.test(sig)) return null;
  const sigBytes = decodeBytes(sig);
  if (!sigBytes || encodeBytes(sigBytes) !== sig) return null;
  const key = await hmacV2Key(secret, 'verify');
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes,
    encoder.encode(`${version}.${id}`),
  );
  return valid ? { reportId: id } : null;
}

export type VerifiedReportToken =
  | { version: 'v1'; caseId: string; expiresAt: number }
  | { version: 'v2'; reportId: string };

/** Memverifikasi token publik versi v2 atau v1. */
export async function verifyAnyReportToken(
  secret: string,
  token: string,
  nowMs: number,
): Promise<VerifiedReportToken | null> {
  if (token.startsWith('v2.')) {
    const v2 = await verifyReportTokenV2(secret, token);
    return v2 ? { version: 'v2', reportId: v2.reportId } : null;
  }
  const v1 = await verifyReportToken(secret, token, nowMs);
  return v1 ? { version: 'v1', caseId: v1.caseId, expiresAt: reportTokenExpiresAt(token) } : null;
}
