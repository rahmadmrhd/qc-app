// Kode QR sambungan ponsel: dibaca dari teks QR, dan diingat selama login Google (server selalu kembali ke `/`).
// Hanya kode berformat sah yang disimpan; tujuan kembalinya tetap `/ocr-scan`, bukan URL bebas.

import { OCR_LINK_CODE_RE } from '@shared/ocr-link';

export const OCR_RETURN_KEY = 'qc.ocr-link.code';

const validCode = (value: unknown): value is string =>
  typeof value === 'string' && OCR_LINK_CODE_RE.test(value);

/** Kode dari tautan QR komputer (`.../ocr-scan?code=`); `null` bila bukan itu. */
export function codeFromQr(text: string): string | null {
  try {
    const url = new URL(text);
    const code = url.searchParams.get('code');
    return url.pathname.endsWith('/ocr-scan') && validCode(code) ? code : null;
  } catch {
    return null;
  }
}

/** Dipanggil sebelum dialihkan ke login. */
export function keepOcrCode(pathname: string, search: unknown): void {
  const code = (search as { code?: unknown } | null)?.code;
  if (pathname !== '/ocr-scan' || !validCode(code)) return;
  try {
    sessionStorage.setItem(OCR_RETURN_KEY, code);
  } catch {
    // Penyimpanan diblokir: operator scan QR lagi.
  }
}

/** Sesudah login (mendarat di `/`): ambil kode yang disimpan, sekali pakai. */
export function takeOcrCode(pathname: string): string | null {
  if (pathname !== '/') return null;
  try {
    const code = sessionStorage.getItem(OCR_RETURN_KEY);
    sessionStorage.removeItem(OCR_RETURN_KEY);
    return validCode(code) ? code : null;
  } catch {
    return null;
  }
}
