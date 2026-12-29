import type { CatalogItemDto } from '@shared/desktop-catalog';
import { expect, test } from 'vitest';
import { createFakeBundle, FAKE_MIKROTIK_BRAND_ID } from './fake-bridge';
import { multiChoices, multiTipeOptions } from './use-multi-brand';

const item = (id: string, parallelInject?: boolean) =>
  ({
    id,
    brand: 'Mikrotik',
    brandId: FAKE_MIKROTIK_BRAND_ID,
    model: id,
    parallelInject,
  }) as CatalogItemDto;
const driversWith = (items: CatalogItemDto[], mikrotik: boolean) =>
  multiChoices(createFakeBundle(), items, mikrotik)
    .map((choice) => choice.driver)
    .sort();

test('Mikrotik masuk Multi hanya bila punya Tipe paralel dan aplikasinya mendukung', () => {
  expect(driversWith([item('a')], true)).toEqual(['ubiquiti']);
  expect(driversWith([item('a', true)], false)).toEqual(['ubiquiti']);
  expect(driversWith([item('a', true)], true)).toEqual(['mikrotik', 'ubiquiti']);
});

test('Tipe Mikrotik yang tidak paralel tidak ditawarkan di Multi', () => {
  const choice = { brandId: FAKE_MIKROTIK_BRAND_ID, driver: 'mikrotik' as const };
  expect(multiTipeOptions([item('a'), item('b', true)], choice).map(({ id }) => id)).toEqual(['b']);
});
