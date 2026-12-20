import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, expect, test, vi } from 'vitest';
import { makeRow, optionsApi, testMe } from '../test-support';
import { ProofSessionHost } from '../test-support-proof';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), dismiss: vi.fn(), loading: vi.fn() },
}));
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => testMe() }));

import { RowEditDialog } from './row-edit-dialog';
import { ScanStep } from './strict-scan-dialog';

const MESSAGE = 'Serial ini seharusnya Tipe X (entri BM/ABC/2612-0001, Carton C1)';
let reject = true;

beforeEach(() => {
  reject = true;
  vi.mocked(toast.error).mockClear();
  apiMock.mockReset();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'arrivals.checkSerials') {
      const items = (input as { items: Array<{ serial: string; itemId: string }> }).items;
      return Promise.resolve(
        items.map((item) =>
          reject ? { ...item, ok: false, message: MESSAGE } : { ...item, ok: true },
        ),
      );
    }
    return optionsApi(id, input);
  });
});

function wrap(children: React.ReactNode) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {children}
    </QueryClientProvider>
  );
}

test('Ubah baris: pesan gerbang Barang Masuk tampil dan menahan Terapkan', async () => {
  render(
    wrap(
      <ProofSessionHost>
        {(proof) => (
          <RowEditDialog
            proof={proof}
            row={makeRow('AAA111')}
            commitSerial={() => null}
            onClose={() => undefined}
            onApply={() => undefined}
          />
        )}
      </ProofSessionHost>,
    ),
  );
  const dialog = await screen.findByRole('dialog', { name: /^Ubah baris/ });
  await waitFor(
    () =>
      expect(toast.error).toHaveBeenCalledWith(
        MESSAGE,
        expect.objectContaining({ id: 'arrival-gate-edit' }),
      ),
    { timeout: 3000 },
  );
  expect(within(dialog).getByRole('button', { name: 'Terapkan' })).toBeDisabled();
});

test('Scanner langkah 1: serial yang diketik ditolak gerbang menampilkan pesan dan menahan Lanjut', async () => {
  const onScanned = vi.fn();
  render(
    wrap(
      <ScanStep
        pair={false}
        itemId="i1"
        isKnownRef={{ current: () => false }}
        onScanned={onScanned}
        onCancel={() => undefined}
      />,
    ),
  );
  await userEvent.type(screen.getByTestId('pair-slot-1'), 'SN-1');
  await waitFor(
    () =>
      expect(toast.error).toHaveBeenCalledWith(
        MESSAGE,
        expect.objectContaining({ id: 'arrival-gate-scan' }),
      ),
    { timeout: 3000 },
  );
  expect(screen.getByRole('button', { name: 'Lanjut' })).toBeDisabled();
  await userEvent.type(screen.getByTestId('pair-slot-1'), '{Enter}');
  expect(onScanned).not.toHaveBeenCalled();
});

test('Scanner langkah 1: serial lolos gerbang boleh Lanjut', async () => {
  reject = false;
  const onScanned = vi.fn();
  render(
    wrap(
      <ScanStep
        pair={false}
        itemId="i1"
        isKnownRef={{ current: () => false }}
        onScanned={onScanned}
        onCancel={() => undefined}
      />,
    ),
  );
  await userEvent.type(screen.getByTestId('pair-slot-1'), 'SN-2');
  await waitFor(
    () => expect(apiMock).toHaveBeenCalledWith('arrivals.checkSerials', expect.anything()),
    {
      timeout: 3000,
    },
  );
  await waitFor(() => expect(screen.getByRole('button', { name: 'Lanjut' })).toBeEnabled());
});
