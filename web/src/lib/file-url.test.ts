import { expect, test } from 'vitest';
import { fileUrl } from './file-url';

test('tanpa size dan original = URL asli', () => {
  expect(fileUrl('g1')).toBe('/api/v1/files/g1');
  expect(fileUrl('g1', 'original')).toBe('/api/v1/files/g1');
});

test('thumb dan lebar tetap menambah query size', () => {
  expect(fileUrl('g1', 'thumb')).toBe('/api/v1/files/g1?size=thumb');
  expect(fileUrl('g1', 640)).toBe('/api/v1/files/g1?size=640');
});

test('id di-encode', () => {
  expect(fileUrl('a/b?c', 160)).toBe('/api/v1/files/a%2Fb%3Fc?size=160');
});
