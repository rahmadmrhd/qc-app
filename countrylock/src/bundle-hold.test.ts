import { describe, expect, test } from 'bun:test';
import { BUNDLE_DOWNLOAD_BLOCK, bundleBlockerOf } from './bundle-hold';

describe('bundleBlockerOf', () => {
  test.each([
    [{ state: 'syncing', phase: 'download' }, true],
    [{ state: 'syncing', phase: 'verify' }, true],
    [{ state: 'syncing', phase: 'activate' }, true],
    [{ state: 'syncing', phase: 'manifest' }, false],
    [{ state: 'ok', phase: null }, false],
    [{ state: 'error', phase: null }, false],
    [{ state: 'disabled', phase: null }, false],
    [{ state: 'idle', phase: null }, false],
  ] as const)('%j', (status, locked) => {
    expect(bundleBlockerOf(status)).toBe(locked ? BUNDLE_DOWNLOAD_BLOCK : null);
  });

  test('status belum diketahui = tidak mengunci; alasan pas di batas kanal', () => {
    expect(bundleBlockerOf(null)).toBeNull();
    expect(BUNDLE_DOWNLOAD_BLOCK).toBe(
      'Bundel Country Lock sedang diunduh. Inject dapat dipakai lagi setelah selesai.',
    );
    expect(BUNDLE_DOWNLOAD_BLOCK.length).toBeLessThanOrEqual(200);
  });
});
