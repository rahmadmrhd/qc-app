import { expect, test } from 'vitest';
import { buildInjectedRow } from '@/modules/countrylock/lib/injected-row';
import { toRowInput } from './draft';
import { parseDraftRows } from './draft-store';

test('hasil inject bertahan di draft tersimpan dan ikut terkirim saat Simpan', () => {
  const inject = {
    outcome: 'success' as const,
    at: '2026-12-24T03:00:00.000Z',
    model: 'RB941',
    country: 'Indonesia',
    firmware: 'AC',
    interface: 'ether3',
  };
  const row = buildInjectedRow(
    {
      serial: 'AB12',
      itemId: 'i',
      itemLabel: 'I',
      buId: 'b',
      buLabel: 'B',
      locationId: 'l',
      locationLabel: 'L',
      inject,
    },
    { clientId: 'c1', now: new Date('2026-12-24T03:00:00Z') },
  );
  const [restored] = parseDraftRows(JSON.parse(JSON.stringify([row])));
  expect(restored?.inject).toEqual(inject);
  expect(toRowInput({ ...(restored as typeof row), stickers: [] }).inject).toEqual(inject);
  const [broken] = parseDraftRows([{ ...row, inject: { outcome: 'x' } }]);
  expect(broken).toBeDefined();
  expect(broken?.inject).toBeUndefined();
});
