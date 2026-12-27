import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { createFakeBridge } from '../fake-bridge';
import { RouterPortDialog } from './router-port-dialog';

describe('RouterPortDialog', () => {
  test('tidak menulis sebelum dikonfirmasi; bridge asal disebut di peringatan', async () => {
    const add = vi.fn(async () => ({ ok: true as const }));
    const onClose = vi.fn();
    const bridge = createFakeBridge({
      routerPort: {
        inspect: async () => ({
          ok: true,
          serial: 'S',
          port: 'ether3',
          toBridge: 'bridge',
          fromBridge: 'lan2',
        }),
        add,
      },
    });
    render(<RouterPortDialog bridge={bridge} onClose={onClose} />);
    expect(await screen.findByText(/anggota bridge lan2/)).toBeInTheDocument();
    expect(add).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Masukkan ether3' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(add).toHaveBeenCalledWith({
      serial: 'S',
      port: 'ether3',
      toBridge: 'bridge',
      fromBridge: 'lan2',
    });
  });

  test('port berkonfigurasi: alasan tampil tanpa tombol tulis', async () => {
    const bridge = createFakeBridge({
      routerPort: {
        inspect: async () => ({
          ok: false,
          reason: 'port-configured',
          port: 'ether3',
          conflicts: ['address'],
        }),
      },
    });
    render(<RouterPortDialog bridge={bridge} onClose={() => undefined} />);
    expect(await screen.findByText(/ether3 punya alamat IP/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Masukkan/ })).not.toBeInTheDocument();
  });
});
