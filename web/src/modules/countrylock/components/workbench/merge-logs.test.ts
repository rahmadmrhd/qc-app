import { expect, test } from 'vitest';
import { mergeDeviceLogs } from './merge-logs';

test('urut waktu gabungan dari beberapa perangkat, source = alamat perangkat', () => {
  const lines = mergeDeviceLogs([
    { ip: '10.0.0.1', log: ['[12:00:01] mulai', '[12:00:05] selesai'] },
    { ip: '10.0.0.2', log: ['[12:00:03] mulai'] },
  ]);
  expect(lines).toEqual([
    { time: '12:00:01', source: '10.0.0.1', text: 'mulai' },
    { time: '12:00:03', source: '10.0.0.2', text: 'mulai' },
    { time: '12:00:05', source: '10.0.0.1', text: 'selesai' },
  ]);
});

test('baris tanpa awalan waktu mewarisi jam baris sebelumnya pada perangkat yang sama, tidak pernah melempar', () => {
  expect(() =>
    mergeDeviceLogs([{ ip: '10.0.0.1', log: ['baris tanpa jam', '[12:00:02] lalu ini'] }]),
  ).not.toThrow();
  const lines = mergeDeviceLogs([
    { ip: '10.0.0.1', log: ['[12:00:02] pertama', 'tanpa jam ikut sebelumnya'] },
  ]);
  expect(lines).toEqual([
    { time: '12:00:02', source: '10.0.0.1', text: 'pertama' },
    { time: '12:00:02', source: '10.0.0.1', text: 'tanpa jam ikut sebelumnya' },
  ]);
});

test('baris tanpa jam di awal (sebelum ada baris berjam) memakai jam bawaan "00:00:00", tidak melempar', () => {
  const lines = mergeDeviceLogs([{ ip: '10.0.0.1', log: ['duluan tanpa jam'] }]);
  expect(lines).toEqual([{ time: '00:00:00', source: '10.0.0.1', text: 'duluan tanpa jam' }]);
});

test('limit memotong ke N baris TERBARU (ekor), bukan N baris pertama', () => {
  const lines = mergeDeviceLogs(
    [
      {
        ip: '10.0.0.1',
        log: ['[12:00:01] a', '[12:00:02] b', '[12:00:03] c', '[12:00:04] d'],
      },
    ],
    2,
  );
  expect(lines.map((l) => l.text)).toEqual(['c', 'd']);
});

test('tanpa perangkat atau tanpa baris log menghasilkan daftar kosong', () => {
  expect(mergeDeviceLogs([])).toEqual([]);
  expect(mergeDeviceLogs([{ ip: '10.0.0.1', log: [] }])).toEqual([]);
});

test('limit lebih besar dari jumlah baris tidak memotong apa pun', () => {
  const lines = mergeDeviceLogs([{ ip: '10.0.0.1', log: ['[12:00:01] a'] }], 50);
  expect(lines).toHaveLength(1);
});
