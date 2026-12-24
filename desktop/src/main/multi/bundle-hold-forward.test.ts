import type { BundleStatus } from '@countrylock/bridge-contract';
import { BUNDLE_DOWNLOAD_BLOCK } from '@countrylock/bundle-hold';
import { describe, expect, test, vi } from 'vitest';
import { forwardBundleHold } from './bundle-hold-forward';

const status = (patch: Partial<BundleStatus>): BundleStatus => ({
  state: 'idle',
  phase: null,
  progress: null,
  activeNumber: 1,
  readyNumber: null,
  syncedAt: null,
  error: null,
  retryAfterSeconds: null,
  ...patch,
});

describe('forwardBundleHold', () => {
  test('status sinkron proses utama menahan dan melepas mesin tanpa renderer', () => {
    const setBundleHold = vi.fn();
    const onStatus = forwardBundleHold({ setBundleHold, isRunning: () => false });
    onStatus(status({ state: 'syncing', phase: 'manifest' }));
    onStatus(status({ state: 'syncing', phase: 'download' }));
    onStatus(status({ state: 'syncing', phase: 'verify' }));
    onStatus(status({ state: 'ok' }));
    expect(setBundleHold.mock.calls.map((call) => call[0])).toEqual([
      null,
      BUNDLE_DOWNLOAD_BLOCK,
      BUNDLE_DOWNLOAD_BLOCK,
      null,
    ]);
  });

  test('batch yang sedang berjalan tidak ditahan', () => {
    const setBundleHold = vi.fn();
    const onStatus = forwardBundleHold({ setBundleHold, isRunning: () => true });
    onStatus(status({ state: 'syncing', phase: 'download' }));
    expect(setBundleHold.mock.calls).toEqual([[null]]);
  });

  test.each([
    status({ state: 'error', error: 'DISK' }),
    status({ state: 'error', error: 'UNAVAILABLE' }),
    status({ state: 'disabled' }),
    status({ state: 'idle' }),
  ])('keadaan akhir %j melepas kunci', (end) => {
    const setBundleHold = vi.fn();
    const onStatus = forwardBundleHold({ setBundleHold, isRunning: () => false });
    onStatus(status({ state: 'syncing', phase: 'activate' }));
    onStatus(end);
    expect(setBundleHold.mock.calls.at(-1)?.[0]).toBeNull();
  });
});
