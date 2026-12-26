import type { QcFormField } from '@shared/qc-form';
import { expect, test } from 'vitest';
import { diffQcFields } from './version-diff';

const field = (key: string, over: Partial<QcFormField> = {}): QcFormField => ({
  key,
  type: 'text',
  label: key,
  help: '',
  required: false,
  unit: '',
  options: [],
  ...over,
});

test('isian ditambah, dihapus, dan diubah dikenali lewat key, bukan label', () => {
  const diff = diffQcFields(
    [field('a'), field('b'), field('c')],
    [field('a', { label: 'Label baru', required: true }), field('d'), field('c')],
  );
  expect(diff.map((entry) => [entry.key, entry.kind])).toEqual([
    ['a', 'changed'],
    ['d', 'added'],
    ['b', 'removed'],
  ]);
  expect(diff[0]?.changes).toEqual([
    { name: 'Label', before: 'a', after: 'Label baru' },
    { name: 'Wajib', before: 'Opsional', after: 'Wajib' },
  ]);
});

test('memindahkan satu isian hanya menandai isian itu; menyisipkan tidak menandai yang lain', () => {
  const list = ['a', 'b', 'c', 'd'].map((key) => field(key));
  const moved = ['b', 'c', 'd', 'a'].map((key) => field(key));
  expect(diffQcFields(list, moved).map((entry) => [entry.key, entry.kind])).toEqual([
    ['a', 'moved'],
  ]);
  expect(diffQcFields(list, [field('x'), ...list]).map((entry) => entry.kind)).toEqual(['added']);
  expect(diffQcFields(list, list)).toEqual([]);
});
