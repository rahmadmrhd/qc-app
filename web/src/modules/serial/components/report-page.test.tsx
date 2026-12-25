import type { MeDto, SerialExistingDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { hasUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { pickLink } from '@/test/link-field';
import { ReportPage } from './report-page';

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
    maxImages?: number;
  }) => (
    <textarea
      id={props.id}
      aria-labelledby={props.labelledBy}
      data-max-images={props.maxImages}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ),
}));

function makeMe(multiBu = false): MeDto {
  const bus = [
    {
      id: 'b1',
      code: 'BU1',
      name: 'Satu',
      status: 'active' as const,
      permissions: {
        item: 'none' as const,
        serial: 'edit' as const,
        serialservice: 'none' as const,
        serialwh: 'none' as const,
        arrival: 'none' as const,
      },
    },
    ...(multiBu
      ? [
          {
            id: 'b2',
            code: 'BU2',
            name: 'Dua',
            status: 'active' as const,
            permissions: {
              item: 'none' as const,
              serial: 'edit' as const,
              serialservice: 'none' as const,
              serialwh: 'none' as const,
              arrival: 'none' as const,
            },
          },
        ]
      : []),
  ];
  return {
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
      qcform: 'none',
    },
    businessUnits: bus,
    locations: [
      {
        id: 'l1',
        code: 'JKT',
        name: 'Jakarta',
        permissions: { handover: 'none', qc: 'none', stickerstock: 'none', stock: 'none' },
      },
    ],
  };
}

const EXISTING_GOOD: SerialExistingDto = {
  id: 's1',
  serial: 'ABC123',
  itemId: 'i1',
  itemLabel: 'Cisco C9200',
  buId: 'b1',
  buCode: 'BU1',
  buName: 'Satu',
  status: 'good',
  custody: 'qc',
  unitLocationId: 'l1',
  unitLocationLabel: 'Jakarta (JKT)',
  hasOpenCase: false,
  proofRequired: false,
  proofMin: 1,
  recheckBuIds: ['b1'],
};

let foundMatches: SerialExistingDto[];
const onOpenReport = vi.fn();
const onOpenSerial = vi.fn();

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ReportPage
        onOpenReport={onOpenReport}
        onOpenSerial={onOpenSerial}
        onCancel={() => undefined}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  apiMock.mockReset();
  onOpenReport.mockReset();
  onOpenSerial.mockReset();
  me = makeMe(true);
  foundMatches = [];
  apiMock.mockImplementation((id: string) => {
    if (id === 'serials.buOptions') {
      return Promise.resolve({
        businessUnits: me.businessUnits.map((b) => ({ id: b.id, code: b.code, name: b.name })),
      });
    }
    if (id === 'serials.locationOptions') {
      return Promise.resolve({
        locations: [
          { id: 'l1', code: 'JKT', name: 'Jakarta' },
          { id: 'l2', code: 'SBY', name: 'Surabaya' },
        ],
      });
    }
    if (id === 'serials.itemOptions') {
      return Promise.resolve({
        items: [
          {
            id: 'i1',
            label: 'Cisco C9200',
            buIds: ['b1'],
            buOptions: [{ id: 'b1', code: 'BU1' }],
            proofRequired: false,
            proofMin: 1,
          },
          {
            id: 'i2',
            label: 'Radio Pair',
            buIds: ['b1'],
            buOptions: [{ id: 'b1', code: 'BU1' }],
            proofRequired: false,
            proofMin: 1,
            serialCount: 2,
          },
        ],
        nextCursor: null,
      });
    }
    if (id === 'serials.lookupMany') {
      return Promise.resolve({ found: foundMatches });
    }
    if (id === 'serialReports.create') {
      return Promise.resolve({
        id: 'rep-99',
        number: 'LP/BU1/2611-0001',
        activeUnitCount: 2,
        units: [{ serialId: 's1' }],
      });
    }
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
});

test('header hanya berisi Business Unit dan Tanggal (tanpa Lokasi); BU terkunci sesudah unit ditambahkan', async () => {
  foundMatches = [EXISTING_GOOD];
  renderPage();
  expect(hasUnsavedChanges()).toBe(false);
  const header = screen
    .getByText('Tanggal laporan')
    .closest('[data-tour="report-header"]') as HTMLElement;
  expect(within(header).getByLabelText(/Business Unit/)).toBeInTheDocument();
  expect(within(header).queryByLabelText(/Lokasi/)).toBeNull();

  await userEvent.type(screen.getByLabelText('Serial Number'), 'abc123{Enter}');
  expect(await screen.findByText('ABC123')).toBeInTheDocument();
  expect(hasUnsavedChanges()).toBe(true);
  expect(
    screen.getByText('BU terkunci setelah Serial Number ditambahkan ke daftar.'),
  ).toBeInTheDocument();
});

test('campuran unit terdaftar + unit baru (pilih Item & Lokasi per baris) + catatan @mention lalu create', async () => {
  foundMatches = [EXISTING_GOOD];
  renderPage();

  await userEvent.type(screen.getByLabelText('Serial Number'), 'ABC123\nNEW-001{Enter}');
  expect(await screen.findByText('ABC123')).toBeInTheDocument();
  expect(await screen.findByText('NEW-001')).toBeInTheDocument();

  // Unit baru memilih Item dan Lokasi di barisnya.
  await pickLink(screen, 'Item baris 2', 'Cisco C9200');
  await pickLink(screen, 'Lokasi baris 2', 'Surabaya (SBY)');

  // Catatan global editor disallow gambar inline (`maxImages=0`) & memblokir submit saat ada mention tak dikenal.
  const editor = screen.getByRole('textbox', { name: 'Catatan laporan' });
  expect(editor).toHaveAttribute('data-max-images', '0');
  await userEvent.type(editor, 'Cek @ABC123 dan @HANTU');
  expect(
    screen.getByText('Sebutan serial tidak ada di daftar Serial Number: @HANTU'),
  ).toBeInTheDocument();
  const submitBtn = screen.getByRole('button', { name: 'Lapor rusak' });
  expect(submitBtn).toBeDisabled();

  await userEvent.clear(editor);
  await userEvent.type(editor, 'Cek @ABC123 dan @NEW-001');
  expect(submitBtn).toBeEnabled();
  await userEvent.click(submitBtn);
  await waitFor(() =>
    expect(apiMock.mock.calls.filter((c) => c[0] === 'serialReports.create')).toHaveLength(1),
  );
  const createCall = apiMock.mock.calls.find((c) => c[0] === 'serialReports.create');
  expect(createCall).toBeDefined();
  const payload = createCall?.[1] as Record<string, unknown>;
  expect(payload).toMatchObject({
    buId: 'b1',
    note: 'Cek @ABC123 dan @NEW-001',
    units: [
      { kind: 'existing', serialId: 's1', serial: 'ABC123' },
      { kind: 'new', serial: 'NEW-001', itemId: 'i1', locationId: 'l2' },
    ],
  });
  await waitFor(() => expect(onOpenReport).toHaveBeenCalledWith('rep-99'));
});

test('unit yang sudah punya laporan aktif ditolak dengan tombol Buka laporan', async () => {
  foundMatches = [
    {
      ...EXISTING_GOOD,
      status: 'reported',
      hasOpenCase: true,
      openCaseId: 'c1',
      openReportId: 'rep-open',
      openReportNumber: 'LP/BU1/2611-0055',
    },
  ];
  renderPage();
  await userEvent.type(screen.getByLabelText('Serial Number'), 'ABC123{Enter}');
  expect(
    await screen.findByText(/Masih memiliki laporan aktif \(LP\/BU1\/2611-0055\)/),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Buka LP/BU1/2611-0055' }));
  expect(onOpenReport).toHaveBeenCalledWith('rep-open');
});

test('Item berpasangan: field SN 2 muncul, wajib diisi, dan terkirim sebagai serial2', async () => {
  me = makeMe(false);
  renderPage();
  await userEvent.type(screen.getByLabelText('Serial Number'), 'PAIR-1{Enter}');
  expect(await screen.findByText('PAIR-1')).toBeInTheDocument();
  await pickLink(screen, 'Item baris 1', 'Radio Pair');
  await pickLink(screen, 'Lokasi baris 1', 'Jakarta (JKT)');
  const sn2 = await screen.findByLabelText(/SN 2/);
  await userEvent.type(sn2, 'pair-2{Enter}');
  await userEvent.type(screen.getByRole('textbox', { name: 'Catatan laporan' }), 'Radio mati');
  await userEvent.click(screen.getByRole('button', { name: 'Lapor rusak' }));
  await waitFor(() =>
    expect(apiMock.mock.calls.filter((c) => c[0] === 'serialReports.create')).toHaveLength(1),
  );
  const payload = apiMock.mock.calls.find((c) => c[0] === 'serialReports.create')?.[1] as {
    units: Record<string, unknown>[];
  };
  expect(payload.units[0]).toMatchObject({
    kind: 'new',
    serial: 'PAIR-1',
    serial2: 'PAIR-2',
    itemId: 'i2',
  });
});
