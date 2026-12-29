import { render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { expect, test, vi } from 'vitest';
import { createFakeBridge } from '@/modules/countrylock/fake-bridge';
import { wantCountryLock } from '@/modules/countrylock/lib/runtime-store';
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
