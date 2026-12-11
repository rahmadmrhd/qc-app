import { SETTINGS_PATH } from '@shared/countrylock-bundle';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { installIntersectionObserver } from '@/test/intersection-observer';
import { linkOptionNames, pickLink, pickSelect } from '@/test/link-field';
import { renderInRouter } from '@/test/render-in-router';
import { defaultProfile } from '../lib/default-settings';
import { clKeys } from '../queries';
import { profileServer, profileSettings, SETTINGS_UPDATED_AT } from './profile-fixtures';
import { ProfileFormPage } from './profile-form-page';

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
  // Hanya Mikrotik dan Ruijie yang sudah punya profil.
  toastMock.success.mockReset();
  apiMock.mockReset();
  apiMock.mockImplementation((id: string, input: unknown) => server.handle(id, input));
});

const stale = () =>
  new ApiError('CONFLICT', 'Berkas sudah diubah', 'r1', undefined, { status: 412 });

async function openAdd() {
  const view = await renderInRouter(<ProfileFormPage />, { path: '/countrylock/profiles/new' });
  await screen.findByRole('combobox', { name: 'Merk' });
  return view;
}

async function openEdit(brandId: string) {
  const view = await renderInRouter(<ProfileFormPage brandId={brandId} />, {
    path: `/countrylock/profiles/${brandId}/edit`,
  });
  await screen.findByLabelText('Username');
  return view;
}

const save = () => userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const injectStyle = () => screen.queryByRole('combobox', { name: 'Cara inject' });

async function retype(label: string, value: string) {
  await userEvent.clear(field(label));
  await userEvent.type(field(label), value);
}

describe('ProfileFormPage', () => {
  test('memilih Merk Mikrotik: cara inject tidak ditampilkan dan terisi sendiri', async () => {
    server.state.text = JSON.stringify({ ...profileSettings(), profiles: [] });
    const { router } = await openAdd();
    await pickLink(screen, 'Merk', 'Mikrotik');
    await waitFor(() => expect(field('Username').value).toBe('admin'));
    expect(injectStyle()).toBeNull();
    await save();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/countrylock/profiles/b-mikrotik'),
    );
    expect(server.state.saves[0]).toMatchObject({
      path: SETTINGS_PATH,
      role: 'settings',
      message: 'Profil Mikrotik ditambahkan',
      baseSeq: 2,
      expectedUpdatedAt: SETTINGS_UPDATED_AT,
    });
    expect(server.savedSettings().profiles).toEqual([defaultProfile('b-mikrotik', 'mikrotik')]);
  });

  test('Merk Ubiquiti sesudah Mikrotik: nilai bawaan ikut berganti', async () => {
    server.state.text = JSON.stringify({ ...profileSettings(), profiles: [] });
    await openAdd();
    await pickLink(screen, 'Merk', 'Ubiquiti');
    await waitFor(() => expect(field('Username').value).toBe('ubnt'));
    expect(field('Alamat web').value).toBe('https://{ip}/');
    expect(injectStyle()).toBeNull();
  });

  test('Merk lain wajib memilih Cara inject', async () => {
    await openAdd();
    await pickLink(screen, 'Merk', 'Merk Lain');
    await waitFor(() => expect(injectStyle()).not.toBeNull());
    expect(screen.getByText(/perangkat Merk ini harus cocok/)).toBeInTheDocument();
    await save();
    expect(await screen.findByText('Pilih Cara inject.')).toBeInTheDocument();
    expect(server.state.saves).toHaveLength(0);
    await pickSelect(screen, 'Cara inject', 'Seperti Ubiquiti (airOS)');
    expect(field('Username').value).toBe('ubnt');
    await save();
    await waitFor(() => expect(server.state.saves).toHaveLength(1));
    expect(server.savedSettings().profiles[2]).toEqual(defaultProfile('b-lain', 'ubiquiti'));
    expect(server.savedSettings().profiles.slice(0, 2)).toEqual(profileSettings().profiles);
  });

  test('tanpa Merk: simpan ditahan', async () => {
    await openAdd();
    await save();
    expect(await screen.findByText('Pilih Merk dulu.')).toBeInTheDocument();
    expect(server.state.saves).toHaveLength(0);
  });

  test('profil tersimpan yang berbeda dari tebakan nama tetap menampilkan Cara inject', async () => {
    const settings = profileSettings();
    server.state.text = JSON.stringify({
      ...settings,
      profiles: [defaultProfile('b-mikrotik', 'ubiquiti')],
    });
    await openEdit('b-mikrotik');
    await waitFor(() => expect(injectStyle()).not.toBeNull());
    expect(injectStyle()).toHaveValue('Seperti Ubiquiti (airOS)');
  });

  test('Merk yang sudah punya profil tidak ditawarkan', async () => {
    await openAdd();
    expect(await linkOptionNames(screen, 'Merk')).toEqual(['Ubiquiti', 'Merk Lain']);
  });

  test('pada Ubah, Merk terkunci; hanya profil itu yang berubah', async () => {
    const { router } = await openEdit('b-ruijie');
    expect(screen.getByRole('combobox', { name: 'Merk' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Simpan' })).toBeDisabled();
    await retype('Username', 'baru');
    await retype('IP target mode single', '192.168.1.20');
    await save();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/countrylock/profiles/b-ruijie'),
    );
    const [mikrotik, ruijie] = profileSettings().profiles;
    expect(server.state.saves[0]?.message).toBe('Profil Ruijie diperbarui');
    expect(server.savedSettings().profiles).toEqual([
      mikrotik,
      {
        ...ruijie,
        username: 'baru',
        modes: { ...ruijie?.modes, single: { ...ruijie?.modes.single, ip: '192.168.1.20' } },
      },
    ]);
  });

  test('profil baru tanpa NAT dicentang: nat tetap null untuk srcNat dan dstNat', async () => {
    server.state.text = JSON.stringify({ ...profileSettings(), profiles: [] });
    const { router } = await openAdd();
    await pickLink(screen, 'Merk', 'Mikrotik');
    await waitFor(() => expect(field('Username').value).toBe('admin'));
    expect(screen.getByRole('checkbox', { name: 'Profil ini perlu NAT' })).not.toBeChecked();
    expect(screen.queryByLabelText('Dst Address (src-nat)')).toBeNull();
    await save();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/countrylock/profiles/b-mikrotik'),
    );
    expect(server.savedSettings().profiles[0]?.nat).toEqual({ srcNat: null, dstNat: null });
  });

  test('mencentang "Profil ini perlu NAT" dan mengisi field src/dst-nat menambah nat ke payload', async () => {
    await openEdit('b-ruijie');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Profil ini perlu NAT' }));
    await userEvent.type(field('Dst Address (src-nat)'), '192.168.88.10');
    await userEvent.type(field('Out Interface (src-nat)'), 'bridge1');
    await userEvent.type(field('To Addresses (src-nat)'), '192.168.1.10');
    await userEvent.type(field('Dst Address (dst-nat)'), '192.168.88.11');
    await userEvent.type(field('To Addresses (dst-nat)'), '192.168.1.11');
    await save();
    await waitFor(() => expect(server.state.saves).toHaveLength(1));
    expect(server.savedSettings().profiles[1]?.nat).toEqual({
      srcNat: { dstAddress: '192.168.88.10', outInterface: 'bridge1', toAddresses: '192.168.1.10' },
      dstNat: { dstAddress: '192.168.88.11', toAddresses: '192.168.1.11' },
    });
  });

  test('menghapus centang NAT setelah mengisi field mengirim null kembali untuk srcNat dan dstNat', async () => {
    await openEdit('b-ruijie');
    const checkbox = screen.getByRole('checkbox', { name: 'Profil ini perlu NAT' });
    await userEvent.click(checkbox);
    await userEvent.type(field('Dst Address (src-nat)'), '192.168.88.10');
    await userEvent.type(field('Dst Address (dst-nat)'), '192.168.88.11');
    await userEvent.click(checkbox);
    expect(screen.queryByLabelText('Dst Address (src-nat)')).toBeNull();
    expect(screen.queryByLabelText('Dst Address (dst-nat)')).toBeNull();
    // Mengubah field lain agar form tetap "dirty" (centang saja kembali ke keadaan semula = sama dengan initial).
    await retype('Username', 'punyaku');
    await save();
    await waitFor(() => expect(server.state.saves).toHaveLength(1));
    expect(server.savedSettings().profiles[1]?.nat).toEqual({ srcNat: null, dstNat: null });
    expect(server.savedSettings().profiles[1]?.username).toBe('punyaku');
  });

  test('admin lain menyimpan lebih dulu: simpan ditolak, isian tetap, dan tidak ada simpan ulang otomatis', async () => {
    const { queryClient } = await openEdit('b-ruijie');
    await retype('Username', 'punyaku');
    // Orang lain menyimpan; daftar dan berkas sempat dimuat ulang selagi form terbuka.
    server.state.headRev = 7;
    server.state.updatedAt = '2026-11-29T01:00:00.000Z';
    await queryClient.invalidateQueries({ queryKey: clKeys.files });
    server.state.saveError = stale();
    await save();
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Pengaturan diubah orang lain');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tetap di sini' }));
    expect(field('Username').value).toBe('punyaku');
    expect(server.state.saves).toHaveLength(1);
    expect(server.state.saves[0]).toMatchObject({
      baseSeq: 2,
      expectedUpdatedAt: SETTINGS_UPDATED_AT,
    });
  });

  test('muat ulang sesudah data usang memakai versi terbaru', async () => {
    await openEdit('b-ruijie');
    await retype('Username', 'punyaku');
    server.state.headRev = 7;
    server.state.saveError = stale();
    await save();
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: /Muat ulang/ }));
    await waitFor(() => expect(field('Username').value).toBe('ruijie'));
    server.state.saveError = null;
    await retype('Username', 'lagi');
    await save();
    await waitFor(() => expect(server.state.saves).toHaveLength(2));
    expect(server.state.saves[1]?.baseSeq).toBe(7);
  });

  test('masih ada profil lain yang Merk-nya tidak ditemukan: penolakan server tampil beserta saran, isian tetap', async () => {
    const settings = profileSettings();
    server.state.text = JSON.stringify({
      ...settings,
      profiles: [...settings.profiles, defaultProfile('b-hilang', 'mikrotik')],
    });
    await openEdit('b-ruijie');
    await retype('Username', 'punyaku');
    server.state.saveError = new ApiError('VALIDATION', 'Merk pada profil tidak ditemukan', 'r1', {
      text: 'Merk pada profil tidak ditemukan',
    });
    await save();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Merk pada profil tidak ditemukan');
    expect(alert).toHaveTextContent('hapus profil itu dulu');
    expect(field('Username').value).toBe('punyaku');
  });

  test('profil yang Merk-nya tidak ditemukan tidak dapat diubah', async () => {
    const settings = profileSettings();
    server.state.text = JSON.stringify({
      ...settings,
      profiles: [...settings.profiles, defaultProfile('b-hilang', 'mikrotik')],
    });
    await openEdit('b-hilang');
    expect(await screen.findByText(/hanya bisa dihapus/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Simpan' })).toBeDisabled();
  });

  test('nama Merk gagal dimuat pada Ubah: form mengatakan gagal dan Coba lagi memulihkan', async () => {
    server.state.brandsError = new ApiError('UNAVAILABLE', 'Server tidak tersedia', 'r1');
    await openEdit('b-ruijie');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Nama Merk gagal dimuat');
    await retype('Username', 'baru');
    await save();
    expect(screen.queryByText(/belum dimuat/)).toBeNull();
    expect(server.state.saves).toHaveLength(0);
    server.state.brandsError = null;
    await userEvent.click(within(alert).getByRole('button', { name: 'Coba lagi' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(field('Username').value).toBe('baru');
    await save();
    await waitFor(() => expect(server.state.saves).toHaveLength(1));
    expect(server.state.saves[0]?.message).toBe('Profil Ruijie diperbarui');
  });

  test('settings.json belum ada: diarahkan ke Pengaturan', async () => {
    server.state.text = null;
    await renderInRouter(<ProfileFormPage />, { path: '/countrylock/profiles/new' });
    expect(await screen.findByRole('button', { name: 'Buka Pengaturan' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Simpan' })).toBeNull();
  });
});
