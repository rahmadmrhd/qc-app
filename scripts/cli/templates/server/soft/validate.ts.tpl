import { readObject } from '@server/core/validate';
import { normalizeKey } from '@shared/items';
import {
  type Get{{pascal}}Input,
  type Save{{pascal}}Input,
  type Set{{pascal}}StatusInput,
  {{upper}}_LIMITS,
} from '@shared/{{kebab}}';

const STATUS_VALUES = ['active', 'inactive'] as const;

export function validateGet{{pascal}}(raw: unknown): Get{{pascal}}Input {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  reader.done();
  return { id };
}

export function validateSave{{pascal}}(raw: unknown): Save{{pascal}}Input {
  const reader = readObject(raw);
  const id = reader.optionalId('id');
  const expectedUpdatedAt = reader.optionalId('expectedUpdatedAt');
  const name = reader.str('name', { required: true, max: {{upper}}_LIMITS.name });
  if (name !== '' && normalizeKey(name) === '') {
    reader.fail('name', 'Nama harus memuat huruf atau angka');
  }
  reader.done();
  return id ? { id, ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}), name } : { name };
}

export function validateSet{{pascal}}Status(raw: unknown): Set{{pascal}}StatusInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const status = reader.oneOf('status', STATUS_VALUES);
  reader.done();
  return { id, status };
}
