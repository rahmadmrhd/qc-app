import type { BundleStatus } from '@countrylock/bridge-contract';
import { describe, expect, test } from 'vitest';
import { createFakeBundleStatus } from '../fake-bridge';
import { BUNDLE_DOWNLOAD_BLOCK, bundleBlockerOf } from './bundle-hold';

describe('bundleBlockerOf', () => {
  test.each<[Partial<BundleStatus>, boolean]>([
    [{ state: 'syncing', phase: 'download' }, true],
    [{ state: 'syncing', phase: 'verify' }, true],
    [{ state: 'syncing', phase: 'activate' }, true],
    [{ state: 'syncing', phase: 'manifest' }, false],
    [{ state: 'idle' }, false],
    [{ state: 'ok' }, false],
    [{ state: 'error', error: 'DISK' }, false],
    [{ state: 'disabled' }, false],
  ])('%j mengunci: %s', (patch, locked) => {
    expect(bundleBlockerOf(createFakeBundleStatus(patch))).toBe(
      locked ? BUNDLE_DOWNLOAD_BLOCK : null,
    );
  });

  test('status belum diketahui tidak mengunci; alasannya muat di kanal multiSetBlocked', () => {
    expect(bundleBlockerOf(null)).toBeNull();
    expect(BUNDLE_DOWNLOAD_BLOCK).toBe(
      'Bundel Country Lock sedang diunduh. Inject dapat dipakai lagi setelah selesai.',
    );
    expect(BUNDLE_DOWNLOAD_BLOCK.length).toBeLessThanOrEqual(200);
  });
});
