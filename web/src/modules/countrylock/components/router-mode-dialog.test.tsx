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

test('mode Tunggal: kandidat boleh banyak, port aktif = kandidat teratas yang ada perangkatnya', async () => {
  const { onApply, onApplied, onClose } = open({
    ports: [
      { name: 'ether2', running: false, active: false },
      { name: 'ether3', running: true, active: false },
      { name: 'ether4', running: true, active: false },
    ],
    suggested: ['ether4'],
  });
  await userEvent.click(screen.getByRole('checkbox', { name: 'ether3' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'ether2' }));
  await userEvent.click(screen.getByRole('button', { name: 'Terapkan' }));
  expect(onApply).toHaveBeenCalledWith(['ether3']);
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(onApplied).toHaveBeenCalled();
});

test('DHCP Server yang menyala disebut', () => {
  open({ dhcp: 'dhcp-mikrotik' });
  expect(screen.getByText('dhcp-mikrotik')).toBeInTheDocument();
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

test('kandidat disimpan hanya sesudah apply berhasil, menurut status segar', async () => {
  for (const ok of [false, true]) {
    const order: string[] = [];
    const onApply = vi.fn(async (): Promise<RouterModeResult> => {
      order.push('apply');
      return ok ? { ok: true } : { ok: false, outcome: 'busy' };
    });
    const onSave = vi.fn(async () => {
      order.push('save');
      return true;
    });
    const view = render(
      <RouterModeDialog
        status={status()}
        candidates={['ether2', 'ether3']}
        read={async () => status({ ports: [{ name: 'ether3', running: true, active: false }] })}
        onSaveCandidates={onSave}
        onApply={onApply}
        onApplied={() => order.push('applied')}
        onClose={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Terapkan' }));
    await waitFor(() => expect(onApply).toHaveBeenCalledWith(['ether3']));
    if (ok) {
      await waitFor(() => expect(order).toEqual(['apply', 'save', 'applied']));
      expect(onSave).toHaveBeenCalledWith(['ether3']);
    } else {
      await screen.findByRole('alert');
      expect(onSave).not.toHaveBeenCalled();
    }
    view.unmount();
  }
});
