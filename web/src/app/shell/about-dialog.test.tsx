import type { AppUpdateState } from '@countrylock/bridge-contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { resetAppUpdateStore } from '@/app/app-update-store';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { createFakeBridge } from '@/modules/countrylock/fake-bridge';
import { mockMatchMedia } from '@/test/match-media';
import { AboutDialog } from './about-dialog';

mockMatchMedia(false);
afterEach(() => {
  resetAppUpdateStore();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AboutDialog onClose={() => {}} />
    </QueryClientProvider>,
  );

test('menampilkan versi dan build server beserta pembuatnya', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ ok: true, version: '1.2.3', build: 'abcdef0123456789' })),
  );
  show();
  expect(await screen.findByText('1.2.3')).toBeInTheDocument();
  expect(screen.getByText(window.location.origin)).toBeInTheDocument();
  expect(screen.getByText('abcdef0')).toBeInTheDocument();
  expect(screen.getByText('Rahmad Maulana')).toBeInTheDocument();
});

test('server tak terjangkau: dialog tetap tampil', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Promise.reject(new Error('offline'))),
  );
  show();
  expect((await screen.findAllByText('Tidak dapat dimuat')).length).toBe(2);
  expect(screen.getByText('Rahmad Maulana')).toBeInTheDocument();
});

test('desktop: periksa pembaruan menampilkan catatan rilis dan baru memasang setelah dikonfirmasi', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ ok: true, version: '1.2.3', build: 'abc' })),
  );
  const bridge = createFakeBridge({ version: 29 });
  const update = vi.fn(async () => ({ status: 'restarting' as const, message: 'Memasang' }));
  bridge.app.check = async () => ({ status: 'available', version: '9.9.9', notes: 'catatan baru' });
  bridge.app.update = update;
  vi.stubGlobal('qcBridge', bridge);
  show();
  expect(await screen.findByText('0.0.0')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Periksa pembaruan' }));
  expect(await screen.findByText('catatan baru')).toBeInTheDocument();
  expect(update).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Unduh dan pasang' }));
  expect(update).toHaveBeenCalledOnce();
});

function desktopBridge() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ ok: true, version: '1.2.3', build: 'abc' })),
  );
  // Alur lama (jembatan 27-29): satu tombol "Unduh dan pasang" dengan dialog terkunci.
  const bridge = createFakeBridge({ version: 29 });
  vi.stubGlobal('qcBridge', bridge);
  return bridge;
}

const offered = (version: string) => ({ status: 'available' as const, version, notes: version });

async function confirmInstall() {
  await userEvent.click(screen.getByRole('button', { name: 'Periksa pembaruan' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Unduh dan pasang' }));
}

test('desktop: selama mengunduh dialog tak bisa ditutup', async () => {
  const bridge = desktopBridge();
  bridge.app.check = async () => offered('9.9.9');
  bridge.app.update = () => new Promise(() => {});
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AboutDialog onClose={onClose} />
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: 'Periksa pembaruan' });
  await confirmInstall();
  await screen.findByText(/Mengunduh pembaruan/);
  await userEvent.keyboard('{Escape}');
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
});

test.each([
  ['gagal', async () => ({ status: 'failed' as const, message: 'Unduhan gagal' })],
  ['melempar galat', async () => Promise.reject(new Error('ipc'))],
  ['sibuk', async () => ({ status: 'busy' as const, message: 'Sibuk' })],
])(
  'desktop: update %s membuka kunci dialog, dengan versi yang dikonfirmasi',
  async (_nama, result) => {
    const bridge = desktopBridge();
    bridge.app.check = async () => offered('9.9.9');
    const update = vi.fn(result);
    bridge.app.update = update;
    show();
    await screen.findByRole('button', { name: 'Periksa pembaruan' });
    await confirmInstall();
    expect(await screen.findByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(update).toHaveBeenCalledWith('9.9.9');
  },
);

test('desktop: kunci lepas 15 detik bila aplikasi tak mulai ulang', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const bridge = desktopBridge();
  bridge.app.check = async () => offered('9.9.9');
  bridge.app.update = async () => ({ status: 'restarting' as const, message: 'Memasang' });
  show();
  await screen.findByRole('button', { name: 'Periksa pembaruan' });
  await confirmInstall();
  await screen.findByText('Memasang');
  expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  expect(screen.getByText(/Aplikasi belum mulai ulang/)).toBeInTheDocument();
});

test('desktop: isian belum tersimpan menahan pemasangan', async () => {
  const bridge = desktopBridge();
  bridge.app.check = async () => offered('9.9.9');
  const update = vi.fn(async () => ({ status: 'restarting' as const, message: 'Memasang' }));
  bridge.app.update = update;
  const dirty = renderHook(() => useUnsavedChanges(true));
  show();
  await screen.findByRole('button', { name: 'Periksa pembaruan' });
  await confirmInstall();
  expect(await screen.findByText('Simpan isian dulu sebelum memperbarui.')).toBeInTheDocument();
  expect(update).not.toHaveBeenCalled();
  dirty.unmount();
});

test('jembatan v30: unduh di latar dengan bilah kemajuan, dialog tak terkunci, lalu pasang sekarang', async () => {
  const bridge = desktopBridge();
  bridge.version = 30;
  let emit: (state: AppUpdateState) => void = () => {};
  bridge.app.onState = (cb) => {
    emit = cb;
    return () => {};
  };
  bridge.app.check = async () => offered('9.9.9');
  const download = vi.fn(async () => ({ status: 'ready' as const, message: 'Siap' }));
  const install = vi.fn(async () => ({ status: 'restarting' as const, message: 'Memasang' }));
  bridge.app.download = download;
  bridge.app.install = install;
  show();
  // Tanpa penanda ini, menutup jendela dengan dialog Tentang terbuka tak memasang pembaruan.
  expect(screen.getByRole('dialog')).toHaveAttribute('data-close-safe');
  await userEvent.click(screen.getByRole('button', { name: 'Periksa pembaruan' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Unduh' }));
  expect(download).toHaveBeenCalledWith('9.9.9');
  act(() =>
    emit({ status: 'downloading', version: '9.9.9', transferred: 52428800, total: 104857600 }),
  );
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
  expect(screen.getByRole('button', { name: 'Close' })).toBeEnabled();
  act(() => emit({ status: 'ready', version: '9.9.9' }));
  await userEvent.click(screen.getByRole('button', { name: 'Pasang sekarang' }));
  expect(install).toHaveBeenCalledOnce();
});

test('jembatan v30: pasang sekarang ditahan selama ada isian belum tersimpan', async () => {
  const bridge = desktopBridge();
  bridge.app.state = async () => ({ status: 'ready', version: '9.9.9' });
  const install = vi.fn(async () => ({ status: 'restarting' as const, message: 'Memasang' }));
  bridge.app.install = install;
  bridge.version = 30;
  renderHook(() => useUnsavedChanges(true));
  show();
  await userEvent.click(await screen.findByRole('button', { name: 'Pasang sekarang' }));
  expect(screen.getByText('Simpan isian dulu sebelum memperbarui.')).toBeInTheDocument();
  expect(install).not.toHaveBeenCalled();
});
