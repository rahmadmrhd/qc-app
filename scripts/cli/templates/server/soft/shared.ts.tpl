// Kontrak modul {{nounCap}} (kerangka dari `bun run qc make:module`, DENGAN soft delete). DTO murni: tanpa API runtime/DOM.
import type { ListStatusFilter, SoftDeleteInfo } from './batch';

export const {{upper}}_LIMITS = { name: 120 } as const;

export type {{pascal}}Status = 'active' | 'inactive';

export interface {{pascal}}Dto {
  id: string;
  name: string;
  status: {{pascal}}Status;
  createdAt: string;
  /** Versi baris; dikirim sebagai ETag dan dikembalikan klien sebagai `expectedUpdatedAt`. */
  updatedAt: string;
  /** Ada hanya pada {{noun}} terhapus (soft delete); jejak penghapusan. */
  deleted?: SoftDeleteInfo;
}

export interface List{{pluralPascal}}Input {
  /** Bawaan = {{noun}} hidup (aktif + nonaktif). `deleted` hanya bagi pemegang `{{manage}}`; selain itu `FORBIDDEN`. */
  status?: ListStatusFilter;
}

export interface Get{{pascal}}Input {
  id: string;
}

export interface Save{{pascal}}Input {
  /** Kosong = buat baru (rute `create`). */
  id?: string;
  /** Versi yang dilihat penyimpan (dari header `If-Match`); opsional demi klien lama. */
  expectedUpdatedAt?: string;
  name: string;
}

export interface Set{{pascal}}StatusInput {
  id: string;
  status: {{pascal}}Status;
}
