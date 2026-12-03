import type { BundleStatus } from '@countrylock/bridge-contract';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { createFakeBridge, createFakeBundleStatus } from '../fake-bridge';
import { BundleEmptyState } from './bundle-empty-state';

const CASES: [Partial<BundleStatus>, RegExp][] = [
  [{ state: 'error', error: 'UNAVAILABLE' }, /Tidak dapat menghubungi server/],
  [{ state: 'error', error: 'REJECTED' }, /belum punya bundel Country Lock.*Hubungi admin/],
  [{ state: 'error', error: 'NO_BUNDLE' }, /belum punya bundel Country Lock.*Hubungi admin/],
  [{ state: 'error', error: 'APP_TOO_OLD' }, /terlalu lama.*Perbarui aplikasinya/],
  [{ state: 'error', error: 'RATE_LIMITED', retryAfterSeconds: 42 }, /Coba lagi sekitar 42 detik/],
  [{ state: 'error', error: 'CORRUPT' }, /Bundel di komputer ini rusak/],
  [{ state: 'disabled' }, /tidak aktif pada build ini/],
];

describe('BundleEmptyState', () => {
  test.each(CASES)('pesan untuk %j', (patch, message) => {
    render(
      <BundleEmptyState
        bridge={createFakeBridge()}
        status={createFakeBundleStatus(patch)}
        onSync={() => undefined}
      />,
    );
    expect(screen.getByText('Belum ada bundel Country Lock')).toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
  });

  test('tombol Sinkronkan sekarang memanggil onSync; nonaktif selama menyinkronkan; hilang bila sinkron nonaktif', async () => {
    const onSync = vi.fn();
    const { rerender } = render(
      <BundleEmptyState bridge={createFakeBridge()} status={null} onSync={onSync} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Sinkronkan sekarang' }));
    expect(onSync).toHaveBeenCalledTimes(1);

    rerender(
      <BundleEmptyState
        bridge={createFakeBridge()}
        status={createFakeBundleStatus({ state: 'syncing', phase: 'download' })}
        onSync={onSync}
      />,
    );
    expect(screen.getByRole('button', { name: 'Menyinkronkan...' })).toBeDisabled();

    rerender(
      <BundleEmptyState
        bridge={createFakeBridge()}
        status={createFakeBundleStatus({ state: 'disabled' })}
        onSync={onSync}
      />,
    );
    expect(screen.queryByRole('button', { name: /Sinkronkan/ })).toBeNull();
  });

  test('APP_TOO_OLD menawarkan Perbarui aplikasi lewat jembatan', async () => {
    const update = vi.fn(async () => ({ status: 'restarting' as const, message: 'Mulai ulang' }));
    render(
      <BundleEmptyState
        bridge={createFakeBridge({ app: { update } })}
        status={createFakeBundleStatus({ state: 'error', error: 'APP_TOO_OLD' })}
        onSync={() => undefined}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Perbarui aplikasi' }));
    expect(update).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Mulai ulang')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Memperbarui...' })).toBeDisabled();
  });

  test.each([
    [
      'pesan hasil',
      async () => ({ status: 'busy' as const, message: 'Inject masih berjalan' }),
      'Inject masih berjalan',
    ],
    [
      'galat jembatan',
      async () => Promise.reject(new Error('rahasia internal')),
      'Pembaruan aplikasi gagal. Coba lagi nanti.',
    ],
  ])(
    'Perbarui aplikasi: %s tampil dan tombol dapat ditekan lagi',
    async (_name, update, message) => {
      render(
        <BundleEmptyState
          bridge={createFakeBridge({ app: { update } })}
          status={createFakeBundleStatus({ state: 'error', error: 'APP_TOO_OLD' })}
          onSync={() => undefined}
        />,
      );
      await userEvent.click(screen.getByRole('button', { name: 'Perbarui aplikasi' }));
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Perbarui aplikasi' })).toBeEnabled();
      expect(document.body.textContent).not.toContain('rahasia internal');
    },
  );

  test('galat berkas lokal: pesan menunjuk disk, bukan koneksi', () => {
    render(
      <BundleEmptyState
        bridge={createFakeBridge()}
        status={createFakeBundleStatus({ state: 'error', error: 'DISK' })}
        onSync={() => undefined}
      />,
    );
    expect(
      screen.getByText(
        /Berkas bundel di komputer ini tidak dapat dibaca atau disimpan\. Periksa ruang disk dan pastikan berkasnya tidak dikunci program lain\./,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Tidak dapat menghubungi server/)).not.toBeInTheDocument();
  });

  test('bundel rusak saat sinkron ditahan: tetap disebut rusak beserta sisa waktu tunggu', () => {
    render(
      <BundleEmptyState
        bridge={createFakeBridge()}
        status={createFakeBundleStatus({
          state: 'error',
          error: 'RATE_LIMITED',
          retryAfterSeconds: 500,
          damaged: true,
        })}
        onSync={() => undefined}
      />,
    );
    expect(screen.getByText('Bundel Country Lock rusak')).toBeInTheDocument();
    expect(screen.getByText(/Coba lagi sekitar 500 detik/)).toBeInTheDocument();
  });

  test('bundel lokal rusak: judul menyebut rusak, bukan belum ada', () => {
    render(
      <BundleEmptyState
        bridge={createFakeBridge()}
        status={createFakeBundleStatus({ state: 'error', error: 'CORRUPT', damaged: true })}
        onSync={() => undefined}
      />,
    );
    expect(screen.getByText('Bundel Country Lock rusak')).toBeInTheDocument();
    expect(screen.queryByText('Belum ada bundel Country Lock')).toBeNull();
  });
});
