// Tautan dalam aplikasi lewat protokol OS `qc://`. Hanya dua bentuk yang sah; apa pun selain itu
// ditolak agar tautan dari luar tak dapat mengarahkan ke rute lain atau menyuntikkan nilai:
//   qc://country-lock               -> { route: '/country-lock' }
//   qc://auth?code=<kode>&state=<s> -> { route: null, auth: { code, state } } (login desktop, cadangan;
//   sejak 2026-11-16 jalur utamanya callback loopback `auth/loopback.ts`)
//   qc://auth?error=<LOGIN_FAILED|NOT_WHITELISTED>&state=<s> -> { route: null, authError: { error, state } }
//   (login gagal di sisi server, mis. akun Google tak terdaftar; hanya kode dari daftar tetap yang diterima)
//   qc://country-lock?handoff=<tiket>[&as=<email>] -> { route: '/country-lock', handoff: { ticket, hint? } }
//   (serah-terima dari peramban, keputusan pemilik 2026-11-16; `as` hanya petunjuk tampilan, tak pernah dipercaya)

import { AUTH_ERROR_CODES, type AuthErrorCode } from '@countrylock/bridge-contract';

/**
 * Kode galat login yang boleh dikirim server ke desktop (loopback atau `qc://auth`). Daftar tetap, satu definisi di
 * `countrylock/src/bridge-contract.ts` (dibagi dengan `AuthStatus.error`): nilai lain ditolak, jadi teks yang tampil ke
 * pengguna selalu dari peta pesan lokal, tak pernah dari URL.
 */
export { AUTH_ERROR_CODES, type AuthErrorCode };

/** Galat login dari server; `proof` = bukti permintaan akses (hanya bersama `NOT_WHITELISTED`). */
export interface AuthFailure {
  error: AuthErrorCode;
  state: string;
  proof?: string;
}

export interface QcUrl {
  route: string | null;
  auth?: { code: string; state: string };
  authError?: AuthFailure;
  /** Tiket serah-terima dari peramban; `hint` = email akun peramban (hanya untuk tampilan). */
  handoff?: { ticket: string; hint: string | null };
}

/** Tiket = base64url(JSON) + "." + HMAC (server membatasi 1024 karakter). */
const HANDOFF_TICKET = /^[A-Za-z0-9_-]{16,900}\.[A-Za-z0-9_-]{16,200}$/;
/** Email petunjuk: satu alamat polos tanpa spasi/karakter kontrol, dibatasi panjangnya. */
const HANDOFF_HINT = /^[^\s@<>"'\\]{1,64}@[^\s@<>"'\\]{1,190}$/;

function parseHandoff(search: URLSearchParams): QcUrl['handoff'] | null {
  const keys = [...search.keys()];
  if (keys.length === 0 || keys.length > 2) return null;
  if (!keys.includes('handoff') || keys.some((key) => key !== 'handoff' && key !== 'as'))
    return null;
  const ticket = search.getAll('handoff');
  const hint = search.getAll('as');
  if (ticket.length !== 1 || hint.length > 1) return null;
  const [t] = ticket;
  if (t === undefined || !HANDOFF_TICKET.test(t)) return null;
  const [h] = hint;
  if (h !== undefined && !HANDOFF_HINT.test(h)) return null;
  return { ticket: t, hint: h ?? null };
}

/** Kode login = base64url(JSON) + "." + HMAC (server membatasi 1024 karakter). */
const AUTH_CODE = /^[A-Za-z0-9_.-]{1,1024}$/;
const AUTH_STATE = /^[A-Za-z0-9_-]{8,128}$/;

/**
 * `code` dan `state` dari query login: tepat dua kunci (`code`, `state`), masing-masing satu nilai berformat sah.
 * Dipakai bersama oleh `qc://auth` dan callback loopback `http://127.0.0.1:<port>/callback`.
 */
export function parseAuthParams(params: URLSearchParams): { code: string; state: string } | null {
  const keys = [...params.keys()];
  if (keys.length !== 2 || !keys.includes('code') || !keys.includes('state')) return null;
  const code = params.getAll('code');
  const state = params.getAll('state');
  if (code.length !== 1 || state.length !== 1) return null;
  const [c] = code;
  const [s] = state;
  if (c === undefined || s === undefined) return null;
  if (!AUTH_CODE.test(c) || !AUTH_STATE.test(s)) return null;
  return { code: c, state: s };
}

/**
 * `error` dan `state` dari query login gagal, plus `proof` opsional (hanya untuk `NOT_WHITELISTED`): tak ada kunci
 * lain, masing-masing satu nilai berformat sah, `error` salah satu kode di `AUTH_ERROR_CODES`. Dipakai bersama oleh
 * `qc://auth` dan callback loopback.
 */
export function parseAuthErrorParams(params: URLSearchParams): AuthFailure | null {
  const keys = [...params.keys()];
  const hasProof = keys.includes('proof');
  if (keys.length !== (hasProof ? 3 : 2) || !keys.includes('error') || !keys.includes('state')) {
    return null;
  }
  const error = params.getAll('error');
  const state = params.getAll('state');
  const proof = params.getAll('proof');
  if (error.length !== 1 || state.length !== 1 || proof.length > 1) return null;
  const [e] = error;
  const [s] = state;
  const [p] = proof;
  if (e === undefined || s === undefined) return null;
  if (!(AUTH_ERROR_CODES as readonly string[]).includes(e) || !AUTH_STATE.test(s)) return null;
  if (p !== undefined && (e !== 'NOT_WHITELISTED' || !AUTH_CODE.test(p))) return null;
  return { error: e as AuthErrorCode, state: s, ...(p === undefined ? {} : { proof: p }) };
}

function parseAuth(parsed: URL): QcUrl | null {
  if (parsed.pathname !== '' && parsed.pathname !== '/') return null;
  if (
    parsed.hash !== '' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.port !== ''
  ) {
    return null;
  }
  const auth = parseAuthParams(parsed.searchParams);
  if (auth) return { route: null, auth };
  const authError = parseAuthErrorParams(parsed.searchParams);
  return authError ? { route: null, authError } : null;
}

export function parseQcUrl(url: string): QcUrl | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  // `qc-beta:` = versi beta; tiap aplikasi hanya meneruskan skemanya sendiri (index.ts, `DEEP_LINK`).
  if (parsed.protocol !== 'qc:' && parsed.protocol !== 'qc-beta:') return null;
  if (parsed.hostname === 'auth') return parseAuth(parsed);
  if (parsed.hostname !== 'country-lock') return null;
  if (parsed.pathname !== '' && parsed.pathname !== '/') return null;
  if (parsed.hash !== '') return null;
  if (parsed.username !== '' || parsed.password !== '' || parsed.port !== '') return null;
  if (parsed.search === '') return { route: '/country-lock' };
  const handoff = parseHandoff(parsed.searchParams);
  return handoff ? { route: '/country-lock', handoff } : null;
}
