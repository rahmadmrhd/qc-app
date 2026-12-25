import type { RouterModeResult, RouterModeStatus } from '@countrylock/bridge-contract';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { RouterModeAlert, RouterModeDialog } from './router-mode-dialog';

const status = (patch: Partial<RouterModeStatus> = {}): RouterModeStatus => ({
  mode: 'single',
  bridge: 'UBNTSingle',
  mismatches: ['no-port'],
  ports: [
    { name: 'ether2', running: true, active: false },
    { name: 'ether3', running: false, active: false },
  ],
  suggested: ['ether2'],
  dhcp: null,
  interrupted: false,
  ...patch,
});

function open(patch: Partial<RouterModeStatus>, result: RouterModeResult = { ok: true }) {
  const onApply = vi.fn(async () => result);
  const onApplied = vi.fn();
  const onClose = vi.fn();
  render(
    <RouterModeDialog
      status={status(patch)}
      onApply={onApply}
      onApplied={onApplied}
      onClose={onClose}
    />,
  );
  return { onApply, onApplied, onClose };
}

test('mode Tunggal: memilih port lain mengganti pilihan, bukan menambah', async () => {
  const { onApply, onApplied, onClose } = open({});
  await userEvent.click(screen.getByRole('checkbox', { name: 'ether3' }));
  expect(screen.getByRole('checkbox', { name: 'ether2' })).not.toBeChecked();
  await userEvent.click(screen.getByRole('button', { name: 'Terapkan' }));
  expect(onApply).toHaveBeenCalledWith(['ether3']);
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(onApplied).toHaveBeenCalled();
});

test('mode Multi: banyak port, dan DHCP Server yang menyala disebut', async () => {
  const { onApply } = open({ mode: 'multi', dhcp: 'dhcp-all' });
  expect(screen.getByText('dhcp-all')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('checkbox', { name: 'ether3' }));
  await userEvent.click(screen.getByRole('button', { name: 'Terapkan' }));
  expect(onApply).toHaveBeenCalledWith(['ether2', 'ether3']);
});

test('tanpa pilihan tombol Terapkan nonaktif; gagal = dialog tetap terbuka dengan alasannya', async () => {
  const { onClose } = open({}, { ok: false, outcome: 'busy' });
  await userEvent.click(screen.getByRole('checkbox', { name: 'ether2' }));
  expect(screen.getByRole('button', { name: 'Terapkan' })).toBeDisabled();
  await userEvent.click(screen.getByRole('checkbox', { name: 'ether2' }));
  await userEvent.click(screen.getByRole('button', { name: 'Terapkan' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('dipakai proses lain');
  expect(onClose).not.toHaveBeenCalled();
});

test('peringatan hanya tampil bila tidak sesuai, dan menyebut perubahan yang terputus', () => {
  const { container, rerender } = render(
    <RouterModeAlert status={status({ mismatches: [] })} disabled={false} onApply={vi.fn()} />,
  );
  expect(container).toBeEmptyDOMElement();
  rerender(
    <RouterModeAlert status={status({ interrupted: true })} disabled={false} onApply={vi.fn()} />,
  );
  expect(screen.getByText(/terputus di tengah jalan/)).toBeInTheDocument();
});
