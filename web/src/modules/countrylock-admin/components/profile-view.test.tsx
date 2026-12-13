import { SETTINGS_PATH } from '@shared/countrylock-bundle';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { installIntersectionObserver } from '@/test/intersection-observer';
import { clickMoreAction, hasNoMoreActions } from '@/test/more-actions';
import { renderInRouter } from '@/test/render-in-router';
import { defaultProfile } from '../lib/default-settings';
import { profileServer, profileSettings, SETTINGS_UPDATED_AT } from './profile-fixtures';
import { ProfileView } from './profile-view';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastMock }));

let server: ReturnType<typeof profileServer>;

beforeEach(() => {
  installIntersectionObserver();
  server = profileServer();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
  apiMock.mockReset();
  apiMock.mockImplementation((id: string, input: unknown) => server.handle(id, input));
});

function withMissing(...ids: string[]) {
  const settings = profileSettings();
  server.state.text = JSON.stringify({
    ...settings,
    profiles: [...settings.profiles, ...ids.map((id) => defaultProfile(id, 'mikrotik'))],
  });
}

async function open(brandId: string, title: string) {
  const view = await renderInRouter(<ProfileView brandId={brandId} />, {
    path: `/countrylock/profiles/${brandId}`,
  });
  await screen.findByRole('heading', { level: 1, name: title });
  return view;
}

/** Membuka konfirmasi Hapus; menunggu nama Merk dan firmware selesai dimuat. */
async function askDelete() {
  await waitFor(() => expect(apiMock).toHaveBeenCalledWith('clFirmwares.list', null));
  // Profil tanpa Merk tak punya Ubah, jadi Hapus menjadi satu-satunya tombol.
  if (hasNoMoreActions()) await userEvent.click(screen.getByRole('button', { name: 'Hapus' }));
  else await clickMoreAction('Hapus');
  return await screen.findByRole('alertdialog');
}

const confirm = (dialog: HTMLElement) =>
  userEvent.click(within(dialog).getByRole('button', { name: 'Hapus' }));

describe('ProfileView', () => {
  test('menampilkan cara inject, kredensial, mode, dan firmware Merk itu', async () => {
    await open('b-ruijie', 'Ruijie');
    expect(screen.getByText('Seperti Ubiquiti (airOS)')).toBeInTheDocument();
    expect(screen.getByText('ruijie')).toBeInTheDocument();
    expect(screen.getByText('pabrik')).toBeInTheDocument();
    expect(screen.getByText('Mode single')).toBeInTheDocument();
    expect(screen.getByText('Mode multi')).toBeInTheDocument();
    expect(await screen.findByText('Label AC')).toBeInTheDocument();
    expect(screen.queryByText('Label ROS')).toBeNull();
  });

  test('Ubah membuka form profil itu', async () => {
    const { router } = await open('b-ruijie', 'Ruijie');
    await userEvent.click(screen.getByRole('button', { name: 'Ubah' }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/countrylock/profiles/b-ruijie/edit'),
    );
  });

  test('hapus profil menyebut firmware Merk itu', async () => {
    const { router } = await open('b-ruijie', 'Ruijie');
    const dialog = await askDelete();
    expect(dialog).toHaveTextContent('Label AC');
    expect(dialog).toHaveTextContent('Label AX');
    expect(dialog).toHaveTextContent('Terbitkan akan menolak selama profilnya tidak ada');
    await confirm(dialog);
    await waitFor(() => expect(router.state.location.pathname).toBe('/countrylock/profiles'));
    expect(server.state.saves).toHaveLength(1);
    expect(server.state.saves[0]).toMatchObject({
      path: SETTINGS_PATH,
      role: 'settings',
      message: 'Profil Ruijie dihapus',
      baseSeq: 2,
      expectedUpdatedAt: SETTINGS_UPDATED_AT,
    });
    expect(server.savedSettings()).toEqual({
      ...profileSettings(),
      profiles: [profileSettings().profiles[0]],
    });
    expect(toastMock.success).toHaveBeenCalledWith('Profil dihapus');
  });

  test('profil Merk yang tidak ditemukan bisa dihapus; semuanya ikut terbuang dan jumlahnya disebut', async () => {
    withMissing('b-hilang', 'b-hilang2');
    const { router } = await open('b-hilang', 'Merk tidak ditemukan');
    const dialog = await askDelete();
    expect(dialog).toHaveTextContent('Hapus 2 profil?');
    expect(dialog).toHaveTextContent('Semua 2 profil yang Merk-nya tidak ditemukan ikut dibuang');
    await confirm(dialog);
    await waitFor(() => expect(router.state.location.pathname).toBe('/countrylock/profiles'));
    expect(server.savedSettings().profiles.map((profile) => profile.brandId)).toEqual([
      'b-mikrotik',
      'b-ruijie',
    ]);
  });

  test('hapus profil lain ditolak server selama ada Merk tidak ditemukan: pesan dan saran tampil', async () => {
    withMissing('b-hilang');
    server.state.saveError = new ApiError('VALIDATION', 'Merk pada profil tidak ditemukan', 'r1', {
      text: 'Merk pada profil tidak ditemukan',
    });
    const { router } = await open('b-ruijie', 'Ruijie');
    await confirm(await askDelete());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Merk pada profil tidak ditemukan');
    expect(alert).toHaveTextContent('hapus profil itu dulu');
    expect(server.state.saves).toHaveLength(1);
    expect(router.state.location.pathname).toBe('/countrylock/profiles/b-ruijie');
  });

  test('hapus atas data usang ditolak dengan pesan lalu dimuat ulang, tanpa simpan ulang', async () => {
    server.state.saveError = new ApiError('CONFLICT', 'Berkas sudah diubah', 'r1', undefined, {
      status: 412,
    });
    await open('b-ruijie', 'Ruijie');
    const dialog = await askDelete();
    const gets = server.state.gets;
    await confirm(dialog);
    await waitFor(() => expect(server.state.gets).toBeGreaterThan(gets));
    expect(toastMock.error).toHaveBeenCalledWith(
      'Data sudah diubah orang lain; muat ulang lalu ulangi',
    );
    expect(server.state.saves).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  const unavailable = () => new ApiError('UNAVAILABLE', 'Server tidak tersedia', 'r1');
  const deleteButton = (dialog: HTMLElement) =>
    within(dialog).getByRole('button', { name: 'Hapus' });
  const retryIn = (scope: HTMLElement) =>
    userEvent.click(within(scope).getByRole('button', { name: 'Coba lagi' }));

  test('daftar firmware gagal dimuat: dialog Hapus mengatakannya, dan Coba lagi membuka tombol Hapus', async () => {
    server.state.firmwaresError = unavailable();
    await open('b-ruijie', 'Ruijie');
    const dialog = await askDelete();
    await waitFor(() => expect(dialog).toHaveTextContent('Daftar firmware gagal dimuat'));
    expect(dialog).not.toHaveTextContent('masih dimuat');
    expect(deleteButton(dialog)).toBeDisabled();
    server.state.firmwaresError = null;
    await retryIn(dialog);
    await waitFor(() => expect(deleteButton(dialog)).toBeEnabled());
    expect(dialog).toHaveTextContent('Label AC');
    expect(within(dialog).queryByRole('button', { name: 'Coba lagi' })).toBeNull();
  });

  test('nama Merk gagal dimuat: dialog Hapus mengatakannya, dan Coba lagi membuka tombol Hapus', async () => {
    server.state.brandsError = unavailable();
    await open('b-ruijie', 'Merk');
    const dialog = await askDelete();
    await waitFor(() => expect(dialog).toHaveTextContent('Nama Merk gagal dimuat'));
    expect(dialog).not.toHaveTextContent('masih dimuat');
    expect(deleteButton(dialog)).toBeDisabled();
    server.state.brandsError = null;
    await retryIn(dialog);
    await waitFor(() => expect(deleteButton(dialog)).toBeEnabled());
    expect(dialog).toHaveTextContent('Hapus 1 profil Ruijie?');
  });

  test('nama Merk gagal dimuat: halaman menawarkan Coba lagi', async () => {
    server.state.brandsError = unavailable();
    await open('b-ruijie', 'Merk');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Nama Merk gagal dimuat');
    server.state.brandsError = null;
    await retryIn(alert);
    expect(await screen.findByRole('heading', { level: 1, name: 'Ruijie' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('daftar firmware gagal dimuat: bagian Firmware menawarkan Coba lagi', async () => {
    server.state.firmwaresError = unavailable();
    await open('b-ruijie', 'Ruijie');
    const retry = await screen.findByRole('button', { name: 'Coba lagi' });
    server.state.firmwaresError = null;
    await userEvent.click(retry);
    expect(await screen.findByText('Label AC')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Coba lagi' })).toBeNull();
  });

  test('id yang tidak punya profil: "Profil tidak ditemukan"', async () => {
    await open('b-lain', 'Profil tidak ditemukan');
    expect(screen.queryByRole('button', { name: 'Hapus' })).toBeNull();
  });
});
