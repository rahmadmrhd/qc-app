import type { QcBridge, RouterSetupInspection } from '@countrylock/bridge-contract';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { createFakeBridge } from '../fake-bridge';
import { RouterSetupDialog, supportsRouterSetup } from './router-setup-dialog';

afterEach(() => vi.useRealTimers());

const inspected = (over: Partial<Extract<RouterSetupInspection, { ok: true }>> = {}) => ({
  ok: true as const,
  board: 'RB850Gx2',
  version: '7.22.2',
  serial: 'SN1',
  deviceMode: 'ready' as const,
  ...over,
});

function open(routerSetup: Partial<QcBridge['routerSetup']>) {
  const onClose = vi.fn();
  const onContinue = vi.fn();
  const bridge = createFakeBridge({ routerSetup });
  render(<RouterSetupDialog bridge={bridge} onClose={onClose} onContinue={onContinue} />);
  return { onClose, onContinue };
}

const button = (name: string) => screen.getByRole('button', { name });

test('periksa, cocokkan nomor seri, siapkan, lalu lanjut ke sinkron', async () => {
  const inspect = vi.fn(async () => inspected());
  const run = vi.fn(async () => ({ ok: true as const }));
  const { onContinue } = open({ inspect, run });
  await userEvent.type(screen.getByLabelText('Sandi admin di label router'), 'label');
  await userEvent.click(button('Periksa router'));
  expect(await screen.findByText('SN1')).toBeInTheDocument();
  expect(inspect).toHaveBeenCalledWith('label');
  expect(run).not.toHaveBeenCalled();
  await userEvent.click(button('Siapkan router'));
  expect(run).toHaveBeenCalledWith('label', 'SN1');
  await userEvent.click(await screen.findByRole('button', { name: 'Terapkan konfigurasi…' }));
  expect(onContinue).toHaveBeenCalledOnce();
});

test('gagal = alasan tampil dan dapat diulang; router berganti = kembali ke awal', async () => {
  const run = vi
    .fn<QcBridge['routerSetup']['run']>()
    .mockResolvedValueOnce({ ok: false, reason: 'write-failed' })
    .mockResolvedValueOnce({ ok: false, reason: 'other-router' });
  open({ inspect: async () => inspected(), run });
  await userEvent.click(button('Periksa router'));
  await userEvent.click(await screen.findByRole('button', { name: 'Siapkan router' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Terputus di tengah jalan');
  await userEvent.click(button('Siapkan router'));
  expect(await screen.findByRole('button', { name: 'Periksa router' })).toBeEnabled();
  expect(screen.getByRole('alert')).toHaveTextContent('sudah berganti');
});

test('device-mode: diminta sekali, menunggu router hidup lagi, baru boleh disiapkan', async () => {
  vi.useFakeTimers();
  const inspect = vi
    .fn<QcBridge['routerSetup']['inspect']>()
    .mockResolvedValueOnce(inspected({ deviceMode: 'needs-advanced' }))
    .mockResolvedValueOnce({ ok: false, reason: 'unreachable' })
    .mockResolvedValue(inspected());
  const enableAdvanced = vi.fn(async () => ({ ok: true as const }));
  open({ inspect, enableAdvanced });
  const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
  fireEvent.click(button('Periksa router'));
  await tick();
  expect(screen.queryByRole('button', { name: 'Siapkan router' })).toBeNull();
  fireEvent.click(button('Minta device-mode advanced'));
  await tick();
  expect(screen.getByText('Tekan tombol di router sekarang')).toBeInTheDocument();
  expect(button('Menunggu router…')).toBeDisabled();
  await tick(5000);
  expect(screen.queryByRole('button', { name: 'Siapkan router' })).toBeNull();
  expect(screen.queryByText(/tidak menjawab/)).toBeNull();
  await tick(5000);
  expect(button('Siapkan router')).toBeEnabled();
  expect(enableAdvanced).toHaveBeenCalledOnce();
});

test('device-mode: lewat 5 menit tanpa tombol = boleh meminta lagi', async () => {
  vi.useFakeTimers();
  open({ inspect: async () => inspected({ deviceMode: 'needs-advanced' }) });
  const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
  fireEvent.click(button('Periksa router'));
  await tick();
  fireEvent.click(button('Minta device-mode advanced'));
  await tick();
  await tick(5 * 60_000 + 5000);
  expect(button('Minta device-mode advanced')).toBeEnabled();
});

test('jembatan lama tidak menawarkan setup', () => {
  const bridge = createFakeBridge();
  expect(supportsRouterSetup(bridge)).toBe(true);
  expect(supportsRouterSetup({ ...bridge, version: 22 })).toBe(false);
});
