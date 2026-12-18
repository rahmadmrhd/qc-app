import type { MeDto, SerialReportUnitDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { ReportQcBatchDialog } from './report-qc-batch-dialog';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));
let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));
vi.mock('@/modules/markdown/wysiwyg-editor', () => ({
  WysiwygEditor: (props: {
    id: string;
    value: string;
    onChange: (value: string) => void;
    labelledBy?: string;
  }) => (
    <textarea
      id={props.id}
      aria-labelledby={props.labelledBy}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ),
}));

const u = (id: string, sn: string): SerialReportUnitDto => ({
  caseId: `c-${id}`,
  caseNumber: `LP/SBY/2611-0001#${id}`,
  serialId: id,
  serial: sn,
  itemId: 'i1',
  itemLabel: 'Cisco C9200',
  status: 'reported',
  custody: 'qc',
  locationId: 'l1',
  locationName: 'Surabaya',
  transitToLocationId: null,
  transitToLocationName: null,
  transitOn: null,
  daysInStatus: 1,
  openedOn: '2026-11-12',
  closedOn: null,
  outcome: null,
  unitNote: '',
  unitPhotoIds: [],
  removedAt: null,
  removedBy: '',
  removedReason: '',
  canRemove: true,
  bornFromReport: false,
  updatedAt: '2026-11-12T03:00:00.000Z',
});

beforeEach(() => {
  apiMock.mockReset();
  me = {
    email: 'a@gmail.com',
    name: 'A',
    isSuperAdmin: false,
    canManageSerialSettings: false,
    sharedAccount: false,
    permissions: {
      access: 'none',
      item: 'none',
      qrcode: 'none',
      handover: 'none',
      qc: 'none',
      stock: 'none',
      sticker: 'none',
      stickerstock: 'none',
      serial: 'edit',
      serialservice: 'none',
      serialwh: 'none',
      arrival: 'none',
      countrylock: 'none',
      dashboard: 'none',
    },
    businessUnits: [],
    locations: [],
  };
  apiMock.mockImplementation((id: string) => {
    if (id === 'serials.serviceLocations') {
      return Promise.resolve({ locations: [{ id: 'l-svc', code: 'SVC', name: 'Servis Pusat' }] });
    }
    if (id === 'serials.locationOptions') {
      return Promise.resolve({ locations: [{ id: 'l1', code: 'SBY', name: 'Surabaya' }] });
    }
    if (id === 'serialReports.actBatch') return Promise.resolve({ id: 'rep1' });
    return Promise.resolve({});
  });
});

test('ReportQcBatchDialog menampilkan chip Tipe · Serial dengan tombol × lepas dan mengirim unit tersisa', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ReportQcBatchDialog
        open
        onOpenChange={() => undefined}
        reportId="rep1"
        buId="b1"
        buCode="SBY"
        buName="Surabaya"
        action="send"
        units={[u('s1', 'SN-1'), u('s2', 'SN-2')]}
      />
    </QueryClientProvider>,
  );

  expect(await screen.findByText('Servis Pusat')).toBeInTheDocument();
  expect(screen.getByText('SN-1')).toBeInTheDocument();
  expect(screen.getByText('SN-2')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Lepas SN-2' }));
  expect(screen.queryByText('SN-2')).toBeNull();
  expect(screen.getByRole('button', { name: 'Lepas SN-1' })).toBeInTheDocument();

  await userEvent.type(
    screen.getByRole('textbox', { name: /Catatan \(opsional\)/ }),
    'Kirim unit 1',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Kirim ke servis' }));
  await waitFor(() =>
    expect(apiMock.mock.calls.filter((c) => c[0] === 'serialReports.actBatch')).toHaveLength(1),
  );
  const actCall = apiMock.mock.calls.find((c) => c[0] === 'serialReports.actBatch');
  expect(actCall).toBeDefined();
  const payload = actCall?.[1] as {
    action: string;
    rows: { serialId: string }[];
  };
  expect(payload.action).toBe('send');
  expect(payload.rows).toEqual([{ serialId: 's1' }]);
});

test('ReportQcBatchDialog menampilkan peringatan kosong dan menonaktifkan kirim saat semua chip dilepas', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ReportQcBatchDialog
        open
        onOpenChange={() => undefined}
        reportId="rep1"
        buId="b1"
        buCode="SBY"
        buName="Surabaya"
        action="send"
        units={[u('s1', 'SN-1')]}
      />
    </QueryClientProvider>,
  );

  await screen.findByText('Servis Pusat');
  await userEvent.click(screen.getByRole('button', { name: 'Lepas SN-1' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Pilih minimal satu unit untuk melanjutkan.');
  expect(screen.getByRole('button', { name: 'Kirim ke servis' })).toBeDisabled();
});
