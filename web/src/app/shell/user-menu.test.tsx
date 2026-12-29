import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';

const installMock = vi.hoisted(() => ({
  state: 'unavailable' as 'unavailable' | 'prompt' | 'ios-manual',
  install: vi.fn().mockResolvedValue(undefined),
}));
const logoutMock = vi.hoisted(() => vi.fn());

vi.mock('@/app/pwa/install', () => ({
  useInstall: () => ({ state: installMock.state, install: installMock.install }),
}));
vi.mock('@/modules/auth/use-me', () => ({
  useMe: () => ({ name: 'Rina', email: 'rina@qc.local' }),
}));
vi.mock('@/modules/auth/use-logout', () => ({ useLogout: () => logoutMock }));
vi.mock('@/modules/push/components/push-settings-dialog', () => ({
  PushSettingsDialog: ({ onClose }: { onClose: () => void }) => (
    <div role="dialog" aria-label="Notifikasi push">
      <button type="button" onClick={onClose}>
        tutup-push
      </button>
    </div>
  ),
}));

vi.mock('@/modules/guide/components/guide-menu-dialog', () => ({
  GuideMenuDialog: ({ onClose }: { onClose: () => void }) => (
    <div role="dialog" aria-label="Panduan">
      <button type="button" onClick={onClose}>
        tutup-panduan
      </button>
    </div>
  ),
}));

import { mockMatchMedia } from '@/test/match-media';
import { UserMenu } from './user-menu';

// UserMenu membaca useIsMobile (matchMedia tidak ada di jsdom).
mockMatchMedia(false);

async function openMenu() {
  await userEvent.click(screen.getByRole('button', { name: /Rina/ }));
}

beforeEach(() => {
  vi.clearAllMocks();
  installMock.state = 'unavailable';
});

test('butir Notifikasi push tampil di peramban, tetapi tidak di aplikasi desktop', async () => {
  const { unmount } = render(<UserMenu />);
  await openMenu();
  expect(screen.getByRole('menuitem', { name: /Notifikasi push/ })).toBeInTheDocument();
  unmount();
  (window as unknown as { qcBridge?: unknown }).qcBridge = { version: 1 };
  try {
    render(<UserMenu />);
    await openMenu();
    expect(screen.queryByRole('menuitem', { name: /Notifikasi push/ })).not.toBeInTheDocument();
  } finally {
    delete (window as unknown as { qcBridge?: unknown }).qcBridge;
  }
});

test('butir Pasang aplikasi tidak tampil bila tidak tersedia', async () => {
  render(<UserMenu />);
  await openMenu();
  expect(await screen.findByRole('menuitem', { name: 'Keluar' })).toBeInTheDocument();
  expect(screen.queryByRole('menuitem', { name: 'Pasang aplikasi' })).not.toBeInTheDocument();
});

test('status prompt: memilih Pasang aplikasi memanggil install', async () => {
  installMock.state = 'prompt';
  render(<UserMenu />);
  await openMenu();
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Pasang aplikasi' }));
  expect(installMock.install).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('status ios-manual: memilih Pasang aplikasi membuka petunjuk Bagikan lalu Tambahkan ke Layar Utama', async () => {
  installMock.state = 'ios-manual';
  render(<UserMenu />);
  await openMenu();
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Pasang aplikasi' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('Bagikan');
  expect(dialog).toHaveTextContent('Tambahkan ke Layar Utama');
  // Netral peramban: iOS 16.4+ mengizinkan Chrome/Firefox, jadi jangan menyebut Safari.
  expect(dialog).toHaveTextContent('tombol Bagikan di peramban');
  expect(dialog).not.toHaveTextContent('Safari');
  expect(installMock.install).not.toHaveBeenCalled();
});

test('butir Keluar tetap berfungsi', async () => {
  installMock.state = 'prompt';
  render(<UserMenu />);
  await openMenu();
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Keluar' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Keluar' }));
  expect(logoutMock).toHaveBeenCalledTimes(1);
});

test('butir Notifikasi push membuka dan menutup pengaturan push', async () => {
  render(<UserMenu />);
  await openMenu();
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Notifikasi push' }));
  expect(await screen.findByRole('dialog', { name: 'Notifikasi push' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'tutup-push' }));
  expect(screen.queryByRole('dialog', { name: 'Notifikasi push' })).not.toBeInTheDocument();
});

test('butir Panduan membuka dan menutup dialog panduan', async () => {
  render(<UserMenu />);
  await openMenu();
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Panduan' }));
  expect(await screen.findByRole('dialog', { name: 'Panduan' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'tutup-panduan' }));
  expect(screen.queryByRole('dialog', { name: 'Panduan' })).not.toBeInTheDocument();
});
