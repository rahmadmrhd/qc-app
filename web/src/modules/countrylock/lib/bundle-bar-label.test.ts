import { expect, test } from 'vitest';
import { createFakeBundleStatus } from '../fake-bridge';
import { bundleBarLabel } from './bundle-messages';

test('label segmen bundel: nomor aktif, progres, dan bundel yang menunggu inject', () => {
  const label = (patch: Parameters<typeof createFakeBundleStatus>[0]) =>
    bundleBarLabel(createFakeBundleStatus(patch), 4);
  expect(bundleBarLabel(null, 4)).toBe('Bundel nomor 4');
  expect(label({ state: 'syncing', phase: 'manifest' })).toBe('Memeriksa bundel…');
  expect(
    label({
      state: 'syncing',
      phase: 'download',
      progress: { done: 0, total: 2, doneBytes: 40, totalBytes: 100, active: [] },
    }),
  ).toBe('Mengunduh bundel 40%');
  expect(label({ state: 'ok', activeNumber: 4, readyNumber: 5 })).toBe(
    'Bundel nomor 4 · nomor 5 menunggu inject selesai',
  );
});
