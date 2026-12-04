import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { installIntersectionObserver } from '@/test/intersection-observer';
import { renderInRouter } from '@/test/render-in-router';
import { defaultProfile } from '../lib/default-settings';
import { profileServer, profileSettings } from './profile-fixtures';
import { ProfilesPage } from './profiles-page';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));

let server: ReturnType<typeof profileServer>;

beforeEach(() => {
  installIntersectionObserver();
  server = profileServer();
  apiMock.mockReset();
  apiMock.mockImplementation((id: string, input: unknown) => server.handle(id, input));
});

const rowOf = async (name: string) => {
  const link = await screen.findByRole('link', { name });
  return { link, row: link.closest('tr') as HTMLElement };
};

describe('ProfilesPage', () => {
  test('daftar menampilkan Merk, cara inject, alamat web, dan jumlah firmware', async () => {
    await renderInRouter(<ProfilesPage />, { path: '/countrylock/profiles' });
    const { link, row } = await rowOf('Ruijie');
    for (const header of ['Merk', 'Cara inject', 'Alamat web', 'Firmware']) {
      expect(screen.getByRole('columnheader', { name: header })).toBeInTheDocument();
    }
    expect(link).toHaveAttribute('href', '/countrylock/profiles/b-ruijie');
    expect(within(row).getByText('Seperti Ubiquiti (airOS)')).toBeInTheDocument();
    expect(within(row).getByText('https://{ip}/')).toBeInTheDocument();
    await waitFor(() => expect(within(row).getByText('2')).toBeInTheDocument());
    const { row: mikrotik } = await rowOf('Mikrotik');
    expect(within(mikrotik).getByText('Seperti Mikrotik (RouterOS)')).toBeInTheDocument();
    expect(within(mikrotik).getByText('1')).toBeInTheDocument();
  });

  test('daftar firmware gagal dimuat: kolom Firmware berisi "—", bukan "…"', async () => {
    server.state.firmwaresError = new ApiError('UNAVAILABLE', 'Server tidak tersedia', 'r1');
    await renderInRouter(<ProfilesPage />, { path: '/countrylock/profiles' });
    const { row } = await rowOf('Ruijie');
    await waitFor(() => expect(within(row).getByText('—')).toBeInTheDocument());
    expect(within(row).queryByText('…')).toBeNull();
  });

  test('nama Merk gagal dimuat: daftar mengatakannya, dan Coba lagi memuat namanya', async () => {
    server.state.brandsError = new ApiError('UNAVAILABLE', 'Server tidak tersedia', 'r1');
    await renderInRouter(<ProfilesPage />, { path: '/countrylock/profiles' });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Nama Merk gagal dimuat');
    server.state.brandsError = null;
    await userEvent.click(within(alert).getByRole('button', { name: 'Coba lagi' }));
    expect(await screen.findByRole('link', { name: 'Ruijie' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('Tambah membuka form profil baru', async () => {
    const { router } = await renderInRouter(<ProfilesPage />, { path: '/countrylock/profiles' });
    await userEvent.click(await screen.findByRole('button', { name: 'Tambah profil' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/countrylock/profiles/new'));
  });

  test.each([
    ['belum ada', null],
    ['skema lama', JSON.stringify({ ...profileSettings(), schema: 1, profiles: undefined })],
    ['rusak', '{'],
  ])('settings.json %s: diarahkan ke Pengaturan', async (_name, text) => {
    server.state.text = text;
    const { router } = await renderInRouter(<ProfilesPage />, { path: '/countrylock/profiles' });
    const open = await screen.findByRole('button', { name: 'Buka Pengaturan' });
    expect(screen.queryByRole('button', { name: /Tambah/ })).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    await userEvent.click(open);
    await waitFor(() => expect(router.state.location.pathname).toBe('/countrylock/settings'));
  });

  test('profil milik Merk yang sudah tidak ada tampil sebagai "Merk tidak ditemukan"', async () => {
    const settings = profileSettings();
    server.state.text = JSON.stringify({
      ...settings,
      profiles: [...settings.profiles, defaultProfile('b-hilang', 'mikrotik')],
    });
    await renderInRouter(<ProfilesPage />, { path: '/countrylock/profiles' });
    const { link } = await rowOf('Merk tidak ditemukan');
    expect(link).toHaveAttribute('href', '/countrylock/profiles/b-hilang');
    expect(screen.getByRole('link', { name: 'Ruijie' })).toBeInTheDocument();
  });
});
