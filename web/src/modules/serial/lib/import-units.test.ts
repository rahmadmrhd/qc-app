import { expect, test } from 'vitest';
import { type Decision, markDuplicates, recordedProbes, resolveUnit } from './import-units';

const u = (first: string, second: string, n: 1 | 2, d: Decision = {}, firstMac = false) =>
  resolveUnit({ first, second, firstMac }, n, d);

test('Tipe satu nomor: pakai SN 1, SN 2 diabaikan; SN 1 kosong memakai SN 2', () => {
  expect(u('SN1', 'MAC1', 1)).toMatchObject({
    serial: 'SN1',
    dropped2: 'MAC1',
    from2: false,
    hold: null,
  });
  expect(u('', 'SN2', 1)).toMatchObject({ serial: 'SN2', from2: true, hold: null });
  expect(u('SN1', '1.2E+11', 1).hold).toBeNull();
});

test('SN 1 mirip MAC dan SN 2 bukan: tahan sampai ditukar atau dipakai apa adanya', () => {
  expect(u('F09FC21A0042', 'ZX1', 1, {}, true).hold).toBe('swap');
  expect(u('F09FC21A0042', 'ZX1', 1, { swap: 'swapped' }, true)).toMatchObject({
    serial: 'ZX1',
    dropped2: 'F09FC21A0042',
    hold: null,
  });
  expect(u('F09FC21A0042', 'ZX1', 1, { swap: 'as-is' }, true)).toMatchObject({
    serial: 'F09FC21A0042',
    hold: null,
  });
  expect(u('F09FC21A0042', 'F09FC21A0043', 1, {}, true).hold).toBeNull();
  expect(u('123456789012', 'ZX1', 1).hold).toBeNull();
});

test('Tipe dua nomor: kosong, sama, dan tidak sah ditahan; ketikan menyelesaikan', () => {
  expect(u('SN1', '', 2).hold).toBe('missing2');
  expect(u('', 'SN2', 2).hold).toBe('missing2');
  expect(u('SN1', 'SN1', 2).hold).toBe('same');
  expect(u('SN1', '', 2, { typed2: 'b2' })).toMatchObject({ serial2: 'B2', hold: null });
  expect(u('SN1', 'SN1', 2, { typed2: 'B2' })).toMatchObject({ serial2: 'B2', hold: null });
  expect(u('SN1', '', 2, { typed2: 'sn1' }).hold).toBe('same');
  expect(u('SN1', '', 2, { typed2: 'N/A' }).hold).toBe('missing2');
  expect(u('SN1', '1.2E+11', 2).hold).toBe('bad2');
  // Keputusan milik Tipe satu nomor tidak dipakai sesudah Tipe diganti.
  expect(u('SN1', 'MAC1', 2, { swap: 'swapped' }).serial).toBe('SN1');
});

test('tanpa Tipe ditahan', () => {
  expect(resolveUnit({ first: 'A', second: '', firstMac: false }, undefined, {}).hold).toBe(
    'no_item',
  );
});

test('ganda dinilai dari nomor akhir pada tanggal sama; SN 2 diabaikan diperiksa sekali per nomor', () => {
  const row = (key: string, serial: string, testDate: string, serial2?: string) => ({
    key,
    serial,
    ...(serial2 ? { serial2 } : {}),
    testDate,
    from2: false,
    hold: null,
  });
  const dup = markDuplicates([
    row('a', 'S1', '2027-01-01', 'M1'),
    row('b', 'M1', '2027-01-01'),
    row('c', 'S1', '2027-01-02'),
    row('d', 'S1', '2027-01-01'),
  ]);
  expect([...dup]).toEqual(['b', 'd']);
  expect(
    recordedProbes([
      { ...row('a', 'S1', '2027-01-01'), dropped2: 'M1' },
      { ...row('b', 'S2', '2027-01-02'), dropped2: 'M1' },
    ]),
  ).toEqual([{ serial: 'M1', testDate: '2027-01-01' }]);
});

test('SN 2 diabaikan yang tidak sah tidak ditanyakan ke server', () => {
  const unit = { serial: 'A', from2: false, hold: null, testDate: '2026-01-01' } as const;
  expect(
    recordedProbes([
      { ...unit, dropped2: 'B'.repeat(70) },
      { ...unit, dropped2: 'OK2' },
    ]),
  ).toEqual([{ serial: 'OK2', testDate: '2026-01-01' }]);
});
