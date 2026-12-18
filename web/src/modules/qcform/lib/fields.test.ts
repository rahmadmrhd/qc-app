import { validateQcFields } from '@shared/qc-form';
import { expect, test } from 'vitest';
import { changeFieldType, duplicateField, moveField, newField } from './fields';

test('isian baru bertipe select membawa satu pilihan awal dan lolos validasi setelah diberi label', () => {
  const field = { ...newField('select'), label: 'Warna' };
  expect(field.options).toEqual(['Pilihan 1']);
  expect(validateQcFields([field])).toBeNull();
});

test('ganti jenis membuang properti yang tak berlaku', () => {
  const field = { ...newField('number'), label: 'Tegangan', unit: 'V', required: true };
  const asText = changeFieldType(field, 'text');
  expect(asText.unit).toBe('');
  expect(asText.options).toEqual([]);
  const asSection = changeFieldType(field, 'section');
  expect(asSection.required).toBe(false);
  expect(validateQcFields([{ ...asSection, label: 'Seksi' }])).toBeNull();
});

test('duplikat memberi key baru; pindah tidak keluar dari batas', () => {
  const field = newField('text');
  const copy = duplicateField(field);
  expect(copy.key).not.toBe(field.key);
  expect(moveField([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
  expect(moveField([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
  expect(moveField([1, 2, 3], 2, 1)).toEqual([1, 2, 3]);
});
