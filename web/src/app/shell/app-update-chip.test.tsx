import type { AppUpdateState } from '@countrylock/bridge-contract';
import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { resetAppUpdateStore } from '@/app/app-update-store';
import { createFakeBridge } from '@/modules/countrylock/fake-bridge';
import { AppUpdateChip } from './app-update-chip';

afterEach(() => {
  resetAppUpdateStore();
  vi.unstubAllGlobals();
});

test('indikator header: tersembunyi saat diam, persen saat mengunduh, lalu siap atau gagal', () => {
  const bridge = createFakeBridge();
  let emit: (state: AppUpdateState) => void = () => {};
  bridge.app.onState = (cb) => {
    emit = cb;
    return () => {};
  };
  vi.stubGlobal('qcBridge', bridge);
  render(<AppUpdateChip />);
  expect(screen.queryByRole('button')).toBeNull();
  act(() => emit({ status: 'downloading', version: '9.9.9', transferred: 1, total: 4 }));
  expect(screen.getByRole('button', { name: /25%/ })).toHaveTextContent('25%');
  act(() => emit({ status: 'ready', version: '9.9.9' }));
  expect(screen.getByRole('button', { name: /siap dipasang/i })).toBeInTheDocument();
  act(() => emit({ status: 'idle', error: 'Pembaruan gagal diunduh' }));
  expect(screen.getByRole('button', { name: /gagal/i })).toBeInTheDocument();
});
