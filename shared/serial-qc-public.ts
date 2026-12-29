import type { QcAnswers, QcFormField } from './qc-form';

/**
 * DTO halaman publik hasil Form QC (`GET /api/public/qc-results/<token>`; tautan bertoken acak, tanpa login). Bukan
 * bagian `ApiContract` (rute publik dilayani sub-aplikasi `/api/public`, bukan `API_ROUTES`): hanya tipe dan daftar
 * putih field. TANPA angka stok, nama pemeriksa, versi form, surel pengguna, id internal (selain id foto), atau catatan internal.
 */

/** Satu foto bukti entri hasil; `id` = id berkas yang dilayani `.../files/<id>`. */
export interface SerialQcPhotoDto {
  id: string;
  label: string;
}

export interface SerialQcPublicDto {
  /**
   * Id hasil (`serial_qc_results.id`): hanya agar pemegang tautan yang sudah login dapat memanggil rute berizin
   * `serialQcResults.get` lalu pindah ke detail Serial. Id bukan rahasia; izin tetap diperiksa rute itu.
   */
  resultId: string;
  formName: string;
  fields: QcFormField[];
  answers: QcAnswers;
  verdict: 'pass' | 'fail';
  /** Hanya ada bila `verdict` = `fail`. */
  failNote?: string;
  /** Satu nomor, atau dua nomor pada unit berpasangan. */
  serials: string[];
  itemLabel: string;
  /** Label BU (`formatBuLabel`), mis. `CODE - Nama`. */
  buLabel?: string;
  /** Perpindahan BU pada cek ulang yang memindahkan BU (`from` → `to`); hanya ada bila BU berpindah. */
  buMove?: { from: string; to: string };
  /** Nama lokasi pengujian/unit. */
  locationLabel?: string;
  /** `YYYY-MM-DD`. */
  testDate: string;
  photos: SerialQcPhotoDto[];
  /** True bila berkas PDF sudah siap diunduh lewat rute publik `.../pdf` (bukan URL). */
  pdfAvailable: boolean;
  /** True bila BU pemegang hasil punya logo, diunduh lewat rute publik `.../logo`. */
  hasLogo: boolean;
}

/** Bentuk token publik: 16 byte acak, base64url tanpa padding. Diperiksa SEBELUM kueri basis data. */
export const QC_RESULT_TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/;

export function isQcResultToken(value: string): boolean {
  return QC_RESULT_TOKEN_PATTERN.test(value);
}
