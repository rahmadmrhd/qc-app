import type {
  MeDto,
  SerialExistingDto,
  SerialItemQcFormDto,
  SerialReportUnitDto,
} from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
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
      countrylock: 'none',
      dashboard: 'none',
      qcform: 'none',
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

const FORM_DEF: SerialItemQcFormDto = {
  formId: 'f1',
  name: 'QC Router',
  versionId: 'v2',
  version: 2,
  fields: [
    {
      key: 'fisik',
      type: 'text',
      label: 'Kondisi fisik',
      help: '',
      required: true,
      unit: '',
      options: [],
    },
  ],
};

function existingFound(
  id: string,
  serial: string,
  extra: Partial<SerialExistingDto> = {},
): SerialExistingDto {
  return {
    serial,
    id,
    itemId: 'i1',
    itemLabel: 'Cisco C9200',
    buId: 'b1',
    buCode: 'SBY',
    buName: 'Surabaya',
    status: 'recheck',
    hasOpenCase: true,
    proofRequired: false,
    proofMin: 1,
    recheckBuIds: ['b1'],
    ...extra,
  };
}

test('W3 recheck_pass: unit berform wajib diisi dengan verdict terkunci Lolos, unit tanpa form tidak berubah, rows[].qcForm dikirim', async () => {
  const base = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input?: unknown) => {
    if (id === 'serials.lookupMany') {
      return Promise.resolve({
        found: [
          existingFound('s1', 'SN-1', {
            itemId: 'i-form',
            itemLabel: 'Router Form',
            qcForm: FORM_DEF,
            qcResult: {
              versionId: 'v1',
              version: 1,
              answers: { fisik: 'Mulus lama' },
              fields: FORM_DEF.fields,
              verdict: 'fail',
            },
          }),
          existingFound('s2', 'SN-2', { itemId: 'i-plain', itemLabel: 'Switch Polos' }),
        ],
      });
    }
    if (id === 'serials.stickerOptions') return Promise.resolve({ stickers: [] });
    if (id === 'serials.buOptions') {
      return Promise.resolve({ businessUnits: [{ id: 'b1', code: 'SBY', name: 'Surabaya' }] });
    }
    return base?.(id, input);
  });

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
        action="recheck_pass"
        units={[
          { ...u('s1', 'SN-1'), status: 'recheck', itemId: 'i-form', itemLabel: 'Router Form' },
          { ...u('s2', 'SN-2'), status: 'recheck', itemId: 'i-plain', itemLabel: 'Switch Polos' },
        ]}
      />
    </QueryClientProvider>,
  );

  const section = await screen.findByRole('region', { name: 'Form QC per unit' });
  expect(within(section).getByText('0/1 sudah diisi')).toBeInTheDocument();
  expect(within(section).getByText('Belum diisi')).toBeInTheDocument();
  expect(within(section).getByText('Tanpa Form QC')).toBeInTheDocument();

  const submit = screen.getByRole('button', { name: 'Cek ulang — Lolos' });
  expect(submit).toBeDisabled();

  // Buka dialog Form QC untuk SN-1: nilai lama terbawa, verdict terkunci ke Lolos.
  await userEvent.click(within(section).getByRole('button', { name: 'Isi form SN-1' }));
  const qcDialog = (await screen.findAllByRole('dialog')).find((el) =>
    el.textContent?.includes('Cek ulang lolos · SN-1'),
  ) as HTMLElement;
  const fisik = within(qcDialog).getByLabelText(/Kondisi fisik/);
  expect(fisik).toHaveValue('Mulus lama');
  await userEvent.clear(fisik);
  await userEvent.type(fisik, 'Sudah normal');
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' }));
  expect(within(qcDialog).getByRole('button', { name: 'Lolos' })).toBeDisabled();
  expect(within(qcDialog).getByRole('button', { name: 'Lolos' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(within(qcDialog).getByRole('button', { name: 'Tidak lolos' })).toBeDisabled();
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Simpan isian' }));

  await waitFor(() => expect(within(section).getByText('1/1 sudah diisi')).toBeInTheDocument());
  expect(within(section).getByText('Sudah diisi')).toBeInTheDocument();
  expect(submit).toBeEnabled();

  await userEvent.click(submit);
  await waitFor(() =>
    expect(apiMock.mock.calls.filter((c) => c[0] === 'serialReports.actBatch')).toHaveLength(1),
  );
  const payload = apiMock.mock.calls.find((c) => c[0] === 'serialReports.actBatch')?.[1] as {
    action: string;
    rows: { serialId: string; qcForm?: unknown }[];
  };
  expect(payload.action).toBe('recheck_pass');
  expect(payload.rows).toEqual([
    {
      serialId: 's1',
      qcForm: {
        versionId: 'v2',
        answers: { fisik: 'Sudah normal' },
        verdict: 'pass',
        failNote: '',
      },
    },
    { serialId: 's2' },
  ]);
});

test('W3 recheck_fail: verdict terkunci Tidak lolos (catatan wajib), tombol bantu menyalin ke unit lain berform sama', async () => {
  const base = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input?: unknown) => {
    if (id === 'serials.lookupMany') {
      return Promise.resolve({
        found: [
          existingFound('s1', 'SN-1', { qcForm: FORM_DEF }),
          existingFound('s2', 'SN-2', { qcForm: FORM_DEF }),
        ],
      });
    }
    if (id === 'serials.stickerOptions') return Promise.resolve({ stickers: [] });
    return base?.(id, input);
  });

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
        action="recheck_fail"
        units={[
          { ...u('s1', 'SN-1'), status: 'recheck' },
          { ...u('s2', 'SN-2'), status: 'recheck' },
        ]}
      />
    </QueryClientProvider>,
  );

  const section = await screen.findByRole('region', { name: 'Form QC per unit' });
  expect(within(section).getByText('0/2 sudah diisi')).toBeInTheDocument();
  const submit = screen.getByRole('button', { name: 'Cek ulang — Tidak lolos' });
  expect(submit).toBeDisabled();

  // Isi SN-1 dengan verdict terkunci Tidak lolos + catatan tidak lolos wajib.
  await userEvent.click(within(section).getByRole('button', { name: 'Isi form SN-1' }));
  const qcDialog = (await screen.findAllByRole('dialog')).find((el) =>
    el.textContent?.includes('Cek ulang tidak lolos · SN-1'),
  ) as HTMLElement;
  await userEvent.type(within(qcDialog).getByLabelText(/Kondisi fisik/), 'Port rusak');
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' }));
  expect(within(qcDialog).getByRole('button', { name: 'Tidak lolos' })).toBeDisabled();
  expect(within(qcDialog).getByRole('button', { name: 'Tidak lolos' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const saveFormBtn = within(qcDialog).getByRole('button', { name: 'Simpan isian' });
  expect(saveFormBtn).toBeDisabled();
  await userEvent.type(
    within(qcDialog).getByLabelText(/Catatan tidak lolos/),
    'Port LAN masih mati',
  );
  expect(saveFormBtn).toBeEnabled();
  await userEvent.click(saveFormBtn);

  // Salin jawaban SN-1 ke SN-2 lewat tombol bantu.
  await waitFor(() => expect(within(section).getByText('1/2 sudah diisi')).toBeInTheDocument());
  await userEvent.click(within(section).getByRole('button', { name: 'Pakai untuk 1 unit lain' }));
  expect(within(section).getByText('2/2 sudah diisi')).toBeInTheDocument();

  // Catatan batch wajib untuk recheck_fail.
  expect(submit).toBeDisabled();
  await userEvent.type(screen.getByRole('textbox', { name: /Catatan/ }), 'Kedua unit gagal ulang');
  expect(submit).toBeEnabled();

  await userEvent.click(submit);
  await waitFor(() =>
    expect(apiMock.mock.calls.filter((c) => c[0] === 'serialReports.actBatch')).toHaveLength(1),
  );
  const payload = apiMock.mock.calls.find((c) => c[0] === 'serialReports.actBatch')?.[1] as {
    action: string;
    message: string;
    rows: { serialId: string; qcForm?: unknown }[];
  };
  expect(payload.action).toBe('recheck_fail');
  expect(payload.message).toBe('Kedua unit gagal ulang');
  expect(payload.rows).toEqual([
    {
      serialId: 's1',
      qcForm: {
        versionId: 'v2',
        answers: { fisik: 'Port rusak' },
        verdict: 'fail',
        failNote: 'Port LAN masih mati',
      },
    },
    {
      serialId: 's2',
      qcForm: {
        versionId: 'v2',
        answers: { fisik: 'Port rusak' },
        verdict: 'fail',
        failNote: 'Port LAN masih mati',
      },
    },
  ]);
});

test('W3: gagal memuat lookupMany menahan tombol kirim dan menampilkan Coba lagi', async () => {
  let fail = true;
  const base = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input?: unknown) => {
    if (id === 'serials.lookupMany') {
      if (fail) return Promise.reject(new ApiError('UNAVAILABLE', 'Server tidak terjangkau', '-'));
      return Promise.resolve({ found: [existingFound('s1', 'SN-1')] });
    }
    if (id === 'serials.stickerOptions') return Promise.resolve({ stickers: [] });
    if (id === 'serials.buOptions') {
      return Promise.resolve({ businessUnits: [{ id: 'b1', code: 'SBY', name: 'Surabaya' }] });
    }
    return base?.(id, input);
  });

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
        action="recheck_pass"
        units={[{ ...u('s1', 'SN-1'), status: 'recheck' }]}
      />
    </QueryClientProvider>,
  );

  expect(await screen.findByText(/Server tidak terjangkau/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Cek ulang — Lolos' })).toBeDisabled();

  fail = false;
  await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Cek ulang — Lolos' })).toBeEnabled(),
  );
  // Unit tanpa form: bagian Form QC per unit tidak tampil.
  expect(screen.queryByRole('region', { name: 'Form QC per unit' })).toBeNull();
});
