import {
  CL_TEXT_MAX_BYTES,
  hasForbiddenControl,
  hiddenCharLine,
  hiddenCharMessage,
} from '@shared/countrylock-bundle';

export type ReadTextFileResult = { ok: true; text: string } | { ok: false; message: string };

const refused = (message: string): ReadTextFileResult => ({ ok: false, message });

/**
 * Membaca berkas yang akan dijadikan isi berkas teks bundel, dengan aturan yang sama dengan server: maks.
 * `CL_TEXT_MAX_BYTES`, UTF-8 sah (tanpa karakter pengganti), tanpa karakter kontrol, dan tanpa karakter tersembunyi. Berkas yang tak memenuhi
 * ditolak dengan pesan, tidak dibetulkan diam-diam. BOM di awal sengaja dibuang (bawaan `TextDecoder`): skrip
 * dikirim ke perangkat baris demi baris apa adanya, jadi BOM akan ikut terkirim (keputusan pemilik 2026-12-04).
 */
export async function readTextFile(file: File): Promise<ReadTextFileResult> {
  if (file.size > CL_TEXT_MAX_BYTES) {
    return refused(`Berkas teks maksimal ${CL_TEXT_MAX_BYTES / 1024} KB`);
  }
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    return refused('Berkas tidak dapat dibaca');
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return refused('Berkas bukan teks UTF-8');
  }
  if (hasForbiddenControl(text))
    return refused('Berkas memuat karakter kontrol yang tidak diizinkan');
  const hidden = hiddenCharLine(text);
  if (hidden !== null) return refused(hiddenCharMessage(hidden));
  return { ok: true, text };
}
