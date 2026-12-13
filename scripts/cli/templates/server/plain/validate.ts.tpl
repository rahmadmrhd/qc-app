import { readObject } from '@server/core/validate';
import { normalizeKey } from '@shared/items';
import { type Get{{pascal}}Input, type Save{{pascal}}Input, {{upper}}_LIMITS } from '@shared/{{kebab}}';
@@loc: import { appError } from '@server/core/errors';
@@loc:
@@loc: const MAX_LOCATION_IDS = 50;
@@loc:
@@loc: /** `locationIds` (1 sampai 50, teks tak kosong): router sudah memeriksa izinnya; di sini hanya bentuknya. */
@@loc: export function validateLocationIds(raw: unknown): string[] {
@@loc:   const source = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
@@loc:   const value = source.locationIds;
@@loc:   if (
@@loc:     !Array.isArray(value) ||
@@loc:     value.length === 0 ||
@@loc:     value.length > MAX_LOCATION_IDS ||
@@loc:     !value.every((id) => typeof id === 'string' && id.trim() !== '')
@@loc:   ) {
@@loc:     throw appError('VALIDATION', 'Lokasi wajib diisi', { locationIds: 'Lokasi wajib diisi' });
@@loc:   }
@@loc:   return [...new Set((value as string[]).map((id) => id.trim()))];
@@loc: }
@@loc:
@@loc: export function validateList{{pluralPascal}}(raw: unknown): { locationIds: string[] } {
@@loc:   return { locationIds: validateLocationIds(raw) };
@@loc: }

export function validateGet{{pascal}}(raw: unknown): Get{{pascal}}Input {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  reader.done();
@@glob:   return { id };
@@loc:   return { id, locationIds: validateLocationIds(raw) };
}

export function validateSave{{pascal}}(raw: unknown): Save{{pascal}}Input {
  const reader = readObject(raw);
  const id = reader.optionalId('id');
  const expectedUpdatedAt = reader.optionalId('expectedUpdatedAt');
@@loc:   const locationId = reader.str('locationId', { required: true, max: 100 });
  const name = reader.str('name', { required: true, max: {{upper}}_LIMITS.name });
  if (name !== '' && normalizeKey(name) === '') {
    reader.fail('name', 'Nama harus memuat huruf atau angka');
  }
  reader.done();
@@glob:   return id ? { id, ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}), name } : { name };
@@loc:   return id
@@loc:     ? { id, ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}), locationId, name }
@@loc:     : { locationId, name };
}
