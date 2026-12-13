/** Hasil `{{id}}` (kerangka dari `bun run qc make:route`: ganti dengan DTO yang sebenarnya). */
export interface {{resultType}} {
  id: string;
}
@@id:
@@id: /** Input `{{id}}`. */
@@id: export interface {{inputType}} {
@@id:   id: string;
@@id: }
@@empty:
@@empty: /** Input `{{id}}` (tanpa field; tambahkan field bila perlu). */
@@empty: export type {{inputType}} = Record<string, never>;
