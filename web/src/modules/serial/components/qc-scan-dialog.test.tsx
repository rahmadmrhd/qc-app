import type { SerialItemQcFormDto } from '@shared/contract';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { ProofSessionHost } from '../test-support-proof';
import { QcScanDialog } from './qc-scan-dialog';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));

const DEFINITION: SerialItemQcFormDto = {
  formId: 'f1',
  name: 'Form Offline',
  versionId: 'v1',
  version: 1,
  fields: [
    {
      key: 'k1',
      type: 'text',
      label: 'Cek fisik',
      help: '',
      required: true,
      unit: '',
      options: [],
    },
  ],
};

const INFO = {
  itemLabel: 'Ubiquiti AF-5XHD',
  buLabel: 'DEF - BU Bawaan',
  locationLabel: 'QC A',
  locationId: 'l1',
  testDate: '2026-12-18',
  proofMin: 0,
  stamp: {
    itemLabel: 'Ubiquiti AF-5XHD',
    buLabel: 'DEF - BU Bawaan',
    locationLabel: 'QC A',
    actorName: 'Budi',
    actorTeam: 'QC' as const,
  },
};

beforeEach(() => {
  apiMock.mockReset();
});

afterEach(() => {
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
});

test('G3: saat onlineManager offline, dialog Form QC tetap terbuka tanpa nilai awal alih-alih merender null', async () => {
  onlineManager.setOnline(false);
  apiMock.mockImplementation(() =>
    Promise.reject(new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-')),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ProofSessionHost>
        {(proof) => (
          <QcScanDialog
            initialSerial="SN-OFF-1"
            info={INFO}
            qc={{ definition: DEFINITION, itemId: 'i1', buId: 'b1' }}
            ownerId="cid-1"
            proof={proof}
            isKnown={() => false}
            onConfirm={vi.fn()}
            onClose={vi.fn()}
          />
        )}
      </ProofSessionHost>
    </QueryClientProvider>,
  );

  const dialog = await screen.findByRole('dialog', { name: /Catat Serial Number · SN-OFF-1/ });
  expect(within(dialog).getByText('Form Offline v1')).toBeInTheDocument();
  expect(within(dialog).getByLabelText(/Cek fisik/)).toHaveValue('');
});

test('O5: QcScanDialog memakai qc.definition (dari itemOptions) lebih dulu dan jatuh ke match.qcForm dari lookupMany sebagai cadangan', async () => {
  const lookupDef: SerialItemQcFormDto = {
    formId: 'f-lu',
    name: 'Form Lookup',
    versionId: 'v-lu',
    version: 7,
    fields: DEFINITION.fields,
  };
  apiMock.mockImplementation((id: string) => {
    if (id === 'serials.lookupMany') {
      return Promise.resolve({
        found: [
          {
            serial: 'SN-LU-1',
            id: 's-1',
            itemId: 'i1',
            itemLabel: 'Ubiquiti AF-5XHD',
            buId: 'b1',
            buCode: 'DEF',
            status: 'good',
            hasOpenCase: false,
            proofRequired: false,
            proofMin: 0,
            recheckBuIds: ['b1'],
            qcForm: lookupDef,
          },
        ],
      });
    }
    if (id === 'serials.stickerOptions') return Promise.resolve({ stickers: [] });
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { unmount } = render(
    <QueryClientProvider client={client}>
      <ProofSessionHost>
        {(proof) => (
          <QcScanDialog
            initialSerial="SN-LU-1"
            info={INFO}
            qc={{ definition: DEFINITION, itemId: 'i1', buId: 'b1' }}
            ownerId="cid-1"
            proof={proof}
            isKnown={() => false}
            onConfirm={vi.fn()}
            onClose={vi.fn()}
          />
        )}
      </ProofSessionHost>
    </QueryClientProvider>,
  );
  // Definisi dari itemOptions (`DEFINITION` v1) tetap menang atas `match.qcForm` (v7).
  const firstDialog = await screen.findByRole('dialog', { name: /Catat Serial Number · SN-LU-1/ });
  expect(within(firstDialog).getByText('Form Offline v1')).toBeInTheDocument();
  unmount();

  // Bila `qc.definition` tidak tersedia, pakai cadangan `match.qcForm` dari lookupMany.
  const client2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client2}>
      <ProofSessionHost>
        {(proof) => (
          <QcScanDialog
            initialSerial="SN-LU-1"
            info={INFO}
            qc={{ definition: undefined, itemId: 'i1', buId: 'b1' }}
            ownerId="cid-2"
            proof={proof}
            isKnown={() => false}
            onConfirm={vi.fn()}
            onClose={vi.fn()}
          />
        )}
      </ProofSessionHost>
    </QueryClientProvider>,
  );
  const secondDialog = await screen.findByRole('dialog', { name: /Catat Serial Number · SN-LU-1/ });
  expect(within(secondDialog).getByText('Form Lookup v7')).toBeInTheDocument();
});
