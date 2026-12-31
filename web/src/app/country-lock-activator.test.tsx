import { render, screen, waitFor } from '@testing-library/react';
import { Toaster, toast } from 'sonner';
import { expect, test, vi } from 'vitest';
import { createFakeBridge } from '@/modules/countrylock/fake-bridge';
import { noteSavedInject } from '@/modules/countrylock/lib/inject-queue';
import {
  resetCountryLockRuntimeForTests,
  wantCountryLock,
} from '@/modules/countrylock/lib/runtime-store';
import { CountryLockActivator } from './country-lock-activator';

vi.mock('@/lib/platform', async (original) => ({
  ...(await original<typeof import('@/lib/platform')>()),
  getBridge: () => bridge,
}));
// Sama seperti potongan runtime yang gagal dimuat: galatnya muncul saat dirender.
vi.mock('@/modules/countrylock/components/country-lock-runtime', () => ({
  default: () => {
    throw new Error('gagal dimuat');
  },
}));

const bridge = createFakeBridge();

test('runtime yang gagal tidak menjatuhkan halaman lain, dan operator diberi tahu', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const error = vi.spyOn(toast, 'error');
  wantCountryLock();
  render(
    <>
      <p>halaman lain</p>
      <CountryLockActivator />
    </>,
  );
  await waitFor(() =>
    expect(error).toHaveBeenCalledWith('Country Lock gagal dimuat', expect.anything()),
  );
  expect(screen.getByText('halaman lain')).toBeInTheDocument();
});

test('toast Auto Inject mati muncul sesudah muat ulang di halaman mana pun, sekali saja', async () => {
  sessionStorage.setItem('qc.countrylock.autoOff', 'reload');
  // Urutan sama dengan `__root.tsx`: aktivator sebelum Toaster.
  const page = () => (
    <>
      <p>halaman lain</p>
      <CountryLockActivator />
      <Toaster />
    </>
  );
  const first = render(page());
  expect(
    await screen.findByText('Auto Inject dimatikan karena tampilan dimuat ulang'),
  ).toBeInTheDocument();
  first.unmount();
  toast.dismiss();
  const info = vi.spyOn(toast, 'info');
  render(page());
  await new Promise((done) => setTimeout(done, 20));
  expect(info).not.toHaveBeenCalled();
});

test('antrean hasil inject yang belum terkirim menghidupkan runtime saat aplikasi dibuka', async () => {
  resetCountryLockRuntimeForTests();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const error = vi.spyOn(toast, 'error');
  noteSavedInject(
    'SN1',
    {
      outcome: 'success',
      at: new Date().toISOString(),
      model: '',
      country: 'Indonesia',
      firmware: '',
      interface: '',
    },
    true,
  );
  render(<CountryLockActivator />);
  // Runtime tiruan selalu gagal: toastnya membuktikan ia diminta hidup.
  await waitFor(() =>
    expect(error).toHaveBeenCalledWith('Country Lock gagal dimuat', expect.anything()),
  );
  localStorage.clear();
});
