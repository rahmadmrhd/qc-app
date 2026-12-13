// Kontrak modul {{nounCap}} (kerangka dari `bun run qc make:module`, tanpa soft delete). DTO murni: tanpa API runtime/DOM.

export const {{upper}}_LIMITS = { name: 120 } as const;

export interface {{pascal}}Dto {
  id: string;
  name: string;
@@loc:   locationId: string;
  createdAt: string;
  /** Versi baris; dikirim sebagai ETag dan dikembalikan klien sebagai `expectedUpdatedAt`. */
  updatedAt: string;
}

@@loc: export interface List{{pluralPascal}}Input {
@@loc:   /** Lokasi yang dibaca; router memeriksa izin di tiap lokasi. */
@@loc:   locationIds: string[];
@@loc: }
@@loc:
export interface Get{{pascal}}Input {
  id: string;
@@loc:   locationIds: string[];
}

export interface Save{{pascal}}Input {
  /** Kosong = buat baru (rute `create`). */
  id?: string;
  /** Versi yang dilihat penyimpan (dari header `If-Match`); opsional demi klien lama. */
  expectedUpdatedAt?: string;
@@loc:   /** Lokasi baris; router memeriksa izin di lokasi ini, service memeriksa bahwa baris yang diubah memang di sini. */
@@loc:   locationId: string;
  name: string;
}
