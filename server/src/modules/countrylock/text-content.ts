import { CL_TEXT_MAX_BYTES, isClTextContent } from '@shared/countrylock-bundle';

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
