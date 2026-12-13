import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { resetBundleSyncStore, startBundleSyncWatch } from '@/app/bundle-sync-store';
import { createFakeBridge, type FakeBridge } from '@/modules/countrylock/fake-bridge';
import { BundleSyncChip } from './bundle-sync-chip';

let bridge: FakeBridge;

beforeEach(() => {
  bridge = createFakeBridge();
  (window as unknown as { qcBridge?: unknown }).qcBridge = bridge;
  resetBundleSyncStore();
  startBundleSyncWatch();
});

afterEach(() => {
  resetBundleSyncStore();
  delete (window as unknown as { qcBridge?: unknown }).qcBridge;
});

describe('BundleSyncChip', () => {
  test('tanpa status (peramban) tidak merender apa pun', () => {
    resetBundleSyncStore();
    const { container } = render(<BundleSyncChip />);
    expect(container).toBeEmptyDOMElement();
  });

  test('tombol hanya saat menyinkronkan; rinciannya terbuka saat ditekan', async () => {
    render(<BundleSyncChip />);
    expect(screen.queryByRole('button')).toBeNull();
    act(() =>
      bridge.emitBundle({ state: 'syncing', phase: 'download', progress: { done: 2, total: 5 } }),
    );
    const chip = screen.getByRole('button', {
      name: 'Bundel Country Lock: Mengunduh 2 dari 5 berkas',
    });
    expect(chip).toHaveTextContent('40%');
    await userEvent.click(chip);
    expect(await screen.findByText('Menyinkronkan bundel Country Lock')).toBeInTheDocument();
  });

  test('pembaca layar hanya diumumkan saat tahap berganti, bukan tiap berkas; tombol di luar wilayah live', () => {
    render(<BundleSyncChip />);
    const region = () => screen.getByRole('status');
    act(() =>
      bridge.emitBundle({ state: 'syncing', phase: 'download', progress: { done: 1, total: 5 } }),
    );
    const first = region().textContent;
    expect(first).toBe('Bundel Country Lock: Mengunduh berkas');
    act(() => bridge.emitBundle({ progress: { done: 4, total: 5 } }));
    expect(region().textContent).toBe(first);
    expect(region().querySelector('button')).toBeNull();
    act(() => bridge.emitBundle({ phase: 'verify', progress: null }));
    expect(region()).toHaveTextContent('Bundel Country Lock: Memverifikasi');
    act(() => bridge.emitBundle({ state: 'ok', phase: null }));
    expect(region()).toBeEmptyDOMElement();
  });
});

describe('BundleSyncChip: persentase menurut ukuran', () => {
  test('chip memakai ukuran, bukan jumlah berkas, dan rinciannya memuat berkas aktif', async () => {
    render(<BundleSyncChip />);
    act(() =>
      bridge.emitBundle({
        state: 'syncing',
        phase: 'download',
        progress: {
          done: 1,
          total: 32,
          doneBytes: 70,
          totalBytes: 100,
          active: [{ name: 'XW.bin', received: 20, size: 40 }],
        },
      }),
    );
    const button = screen.getByRole('button', { name: /Mengunduh 1 dari 32 berkas/ });
    expect(button).toHaveTextContent('70%');
    await userEvent.click(button);
    expect(await screen.findByText('XW.bin')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Progres XW.bin' })).toHaveAttribute(
      'aria-valuenow',
      '50',
    );
  });
});
