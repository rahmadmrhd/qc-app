import { normalizeSerial, SERIAL_LIMITS, serialProblem } from '@shared/serials';
import type { IsKnown } from './scan-table';

export interface SerialFieldProblems {
  /** SN 1 ternormalisasi. */
  serial: string;
  /** SN 2 ternormalisasi ('' bila bukan item pair). */
  serial2: string;
  /** Pesan galat SN 1 (`null` = sah). */
  error: string | null;
  /** Pesan galat SN 2 (`null` = sah atau bukan item pair). */
  error2: string | null;
}

/**
 * Memeriksa isian SN 1 (dan SN 2 pada item pair) yang diketik, ditempel, atau dipindai: tidak kosong, panjang dan
 * karakter sah, belum ada di draft, dan SN 2 berbeda dari SN 1. Satu definisi untuk langkah scan dan langkah Verifikasi.
 */
export function serialFieldProblems(
  text1: string,
  text2: string,
  pair: boolean,
  isKnown: IsKnown,
): SerialFieldProblems {
  const serial = normalizeSerial(text1);
  const problem = serialProblem(serial);
  const error =
    problem === 'empty'
      ? 'Isi serial dulu.'
      : problem === 'too_long'
        ? `Terlalu panjang (maks. ${SERIAL_LIMITS.serialMax} karakter).`
        : problem === 'control_chars'
          ? 'Ada karakter yang tidak boleh dipakai.'
          : isKnown(serial)
            ? 'Sudah ada di draft.'
            : null;
  const serial2 = pair ? normalizeSerial(text2) : '';
  const problem2 = serialProblem(serial2);
  const error2 = !pair
    ? null
    : problem2 === 'empty'
      ? 'Isi SN 2 dulu.'
      : problem2 === 'too_long'
        ? `SN 2 terlalu panjang (maks. ${SERIAL_LIMITS.serialMax} karakter).`
        : problem2 === 'control_chars'
          ? 'SN 2 memuat karakter yang tidak boleh dipakai.'
          : serial2 === serial
            ? 'SN 2 tidak boleh sama dengan SN 1.'
            : isKnown(serial2)
              ? 'SN 2 sudah ada di draft.'
              : null;
  return { serial, serial2, error, error2 };
}
