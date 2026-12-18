import type {
  MeDto,
  SerialExistingDto,
  SerialItemQcFormDto,
  SerialReportUnitDto,
} from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { ReportQcBatchDialog } from './report-qc-batch-dialog';

const apiMock = vi.hoisted(() => vi.fn());
const prepareImageMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));
vi.mock('@/modules/files/image', () => ({ prepareImage: prepareImageMock }));
let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));
vi.mock('@/modules/markdown/wysiwyg-editor', () => ({
  WysiwygEditor: (props: {
    id: string;
    value: string;
    onChange: (value: string) => void;
    labelledBy?: string;
    disabled?: boolean;
  }) => (
    <textarea
      id={props.id}
      aria-labelledby={props.labelledBy}
      value={props.value}
      disabled={props.disabled}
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

let proofUploadCount = 0;

beforeEach(() => {
  proofUploadCount = 0;
  prepareImageMock.mockReset();
  prepareImageMock.mockResolvedValue({
    mime: 'image/webp',
    bytes: new Uint8Array(3),
    width: 10,
    height: 10,
  });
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
    if (id === 'serialProofs.upload') {
      proofUploadCount += 1;
      return Promise.resolve({
        id: `p${proofUploadCount}`,
        state: 'draft',
        mime: 'image/webp',
        size: 100,
        width: 10,
        height: 10,
        filename: `bukti-p${proofUploadCount}.webp`,
        error: null,
      });
    }
    if (id === 'serialProofs.remove') return Promise.resolve({ id: 'ok' });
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
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' })); // ke Foto bukti (opsional)
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' })); // ke Hasil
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
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' })); // ke Foto bukti (opsional)
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' })); // ke Hasil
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

async function uploadPhotoInActiveDialog(count: number) {
  await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
  const files = Array.from(
    { length: count },
    (_, i) => new File([new Uint8Array(4)], `bukti-${i + 1}.jpg`, { type: 'image/jpeg' }),
  );
  fireEvent.change(screen.getByTestId('proof-upload-input'), { target: { files } });
  const fileDialog = await screen.findByRole('alertdialog', { name: 'Foto bukti' });
  await userEvent.click(within(fileDialog).getByRole('button', { name: `Tambahkan (${count})` }));
  await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Foto bukti' })).toBeNull());
}

test('F2: unit berform wajib foto (proofMin=2) menahan Lanjut dan kirim sampai unggahan selesai, lalu mengirim rows[].proofPhotoIds', async () => {
  const upload2: { resolve: ((val: unknown) => void) | null } = { resolve: null };
  let uploadCalls = 0;
  const base = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input?: unknown) => {
    if (id === 'serials.lookupMany') {
      return Promise.resolve({
        found: [
          existingFound('s1', 'SN-1', {
            itemId: 'i-form',
            itemLabel: 'Router Foto',
            proofRequired: true,
            proofMin: 2,
            qcForm: FORM_DEF,
          }),
        ],
      });
    }
    if (id === 'serials.stickerOptions') return Promise.resolve({ stickers: [] });
    if (id === 'serials.buOptions') {
      return Promise.resolve({ businessUnits: [{ id: 'b1', code: 'SBY', name: 'Surabaya' }] });
    }
    if (id === 'serialProofs.upload') {
      uploadCalls += 1;
      const num = uploadCalls;
      if (num === 2) {
        return new Promise((resolve) => {
          upload2.resolve = resolve;
        });
      }
      return Promise.resolve({
        id: `p${num}`,
        state: 'draft',
        mime: 'image/webp',
        size: 100,
        width: 10,
        height: 10,
        filename: `bukti-p${num}.webp`,
        error: null,
      });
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
          { ...u('s1', 'SN-1'), status: 'recheck', itemId: 'i-form', itemLabel: 'Router Foto' },
        ]}
      />
    </QueryClientProvider>,
  );

  const section = await screen.findByRole('region', { name: 'Form QC per unit' });
  expect(within(section).getByText('Foto 0/2')).toBeInTheDocument();
  const submit = screen.getByRole('button', { name: 'Cek ulang — Lolos' });
  expect(submit).toBeDisabled();

  await userEvent.click(within(section).getByRole('button', { name: 'Isi form SN-1' }));
  const qcDialog = (await screen.findAllByRole('dialog')).find((el) =>
    el.textContent?.includes('Cek ulang lolos · SN-1'),
  ) as HTMLElement;
  await userEvent.type(within(qcDialog).getByLabelText(/Kondisi fisik/), 'Oke');
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' }));

  // Di langkah Foto bukti: wajib minimal 2 -> Lanjut nonaktif saat 0 foto.
  const nextBtn = within(qcDialog).getByRole('button', { name: 'Lanjut' });
  expect(nextBtn).toBeDisabled();
  await uploadPhotoInActiveDialog(2);
  await waitFor(() => expect(uploadCalls).toBe(2));
  // 1 selesai + 1 masih berjalan -> langkah Lanjut boleh maju (unggahan latar lanjut), tetapi Simpan batch tertahan!
  expect(nextBtn).toBeEnabled();
  await userEvent.click(nextBtn);
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Simpan isian' }));

  // Unggahan foto ke-2 masih berjalan: tombol kirim dialog induk TETAP nonaktif!
  await waitFor(() => expect(within(section).getByText('1/1 sudah diisi')).toBeInTheDocument());
  expect(submit).toBeDisabled();

  // Selesaikan unggahan foto ke-2 -> tombol kirim aktif dan mengirim proofPhotoIds.
  upload2.resolve?.({
    id: 'p2',
    state: 'draft',
    mime: 'image/webp',
    size: 100,
    width: 10,
    height: 10,
    filename: 'bukti-p2.webp',
    error: null,
  });
  await waitFor(() => expect(within(section).getByText('Foto 2/2')).toBeInTheDocument());
  await waitFor(() => expect(submit).toBeEnabled());

  await userEvent.click(submit);
  await waitFor(() =>
    expect(apiMock.mock.calls.filter((c) => c[0] === 'serialReports.actBatch')).toHaveLength(1),
  );
  const payload = apiMock.mock.calls.find((c) => c[0] === 'serialReports.actBatch')?.[1] as {
    rows: { serialId: string; proofPhotoIds?: string[] }[];
  };
  expect(payload.rows[0]?.proofPhotoIds).toEqual(['p1', 'p2']);
});

test('F7(a,b): definisi form dibekukan dari refetch versi baru, tetapi jika form dilepas isian dibuang dan tidak dikirim', async () => {
  let mode: 'v2' | 'v3' | 'detached' = 'v2';
  const base = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input?: unknown) => {
    if (id === 'serials.lookupMany') {
      const def =
        mode === 'v2'
          ? FORM_DEF
          : mode === 'v3'
            ? { ...FORM_DEF, versionId: 'v3', version: 3 }
            : undefined;
      return Promise.resolve({
        found: [existingFound('s1', 'SN-1', def ? { qcForm: def } : {})],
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
        units={[{ ...u('s1', 'SN-1'), status: 'recheck' }]}
      />
    </QueryClientProvider>,
  );

  const section = await screen.findByRole('region', { name: 'Form QC per unit' });
  await userEvent.click(within(section).getByRole('button', { name: 'Isi form SN-1' }));
  const qcDialog = (await screen.findAllByRole('dialog')).find((el) =>
    el.textContent?.includes('Cek ulang lolos · SN-1'),
  ) as HTMLElement;
  await userEvent.type(within(qcDialog).getByLabelText(/Kondisi fisik/), 'Isian v2');
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' }));
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' }));
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Simpan isian' }));
  await waitFor(() => expect(within(section).getByText('1/1 sudah diisi')).toBeInTheDocument());

  // F7(a): refetch mengembalikan versi v3 -> definisi beku v2 bertahan, isian v2 utuh.
  mode = 'v3';
  await client.invalidateQueries();
  await waitFor(() =>
    expect(
      apiMock.mock.calls.filter((c) => c[0] === 'serials.lookupMany').length,
    ).toBeGreaterThanOrEqual(2),
  );
  expect(within(section).getByText('1/1 sudah diisi')).toBeInTheDocument();
  expect(within(section).getByText(/QC Router v2/)).toBeInTheDocument();

  // F7(b): refetch mengembalikan tanpa form (form dilepas) -> isian dibuang dan submit tidak mengirim qcForm.
  mode = 'detached';
  await client.invalidateQueries();
  await waitFor(() =>
    expect(screen.queryByRole('region', { name: 'Form QC per unit' })).toBeNull(),
  );
  const submit = screen.getByRole('button', { name: 'Cek ulang — Lolos' });
  expect(submit).toBeEnabled();
  await userEvent.click(submit);
  await waitFor(() =>
    expect(apiMock.mock.calls.filter((c) => c[0] === 'serialReports.actBatch')).toHaveLength(1),
  );
  const payload = apiMock.mock.calls.find((c) => c[0] === 'serialReports.actBatch')?.[1] as {
    rows: { serialId: string; qcForm?: unknown }[];
  };
  expect(payload.rows).toEqual([{ serialId: 's1' }]);
});

test('F7(c,d): ganti action saat open tetap true mereset state+clientId; setelah galat pasti retry tak berubah memakai clientId sama, ubah jawaban memakai clientId baru', async () => {
  let attempt = 0;
  const sentPayloads: { clientId: string; action: string; rows: unknown[] }[] = [];
  const base = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input?: unknown) => {
    if (id === 'serials.lookupMany') {
      return Promise.resolve({ found: [existingFound('s1', 'SN-1', { qcForm: FORM_DEF })] });
    }
    if (id === 'serials.stickerOptions') return Promise.resolve({ stickers: [] });
    if (id === 'serials.buOptions') {
      return Promise.resolve({ businessUnits: [{ id: 'b1', code: 'SBY', name: 'Surabaya' }] });
    }
    if (id === 'serialReports.actBatch') {
      attempt += 1;
      sentPayloads.push(input as { clientId: string; action: string; rows: unknown[] });
      if (attempt <= 2) {
        return Promise.reject(new ApiError('VALIDATION', 'Isian ditolak sementara', '-'));
      }
      return Promise.resolve({ id: 'rep1' });
    }
    return base?.(id, input);
  });

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const unitList = [{ ...u('s1', 'SN-1'), status: 'recheck' as const }];
  const { rerender } = render(
    <QueryClientProvider client={client}>
      <ReportQcBatchDialog
        open
        onOpenChange={() => undefined}
        reportId="rep1"
        buId="b1"
        buCode="SBY"
        buName="Surabaya"
        action="recheck_pass"
        units={unitList}
      />
    </QueryClientProvider>,
  );

  // Isi form pada recheck_pass
  const section = await screen.findByRole('region', { name: 'Form QC per unit' });
  await userEvent.click(within(section).getByRole('button', { name: 'Isi form SN-1' }));
  let qcDialog = (await screen.findAllByRole('dialog')).find((el) =>
    el.textContent?.includes('Cek ulang lolos · SN-1'),
  ) as HTMLElement;
  await userEvent.type(within(qcDialog).getByLabelText(/Kondisi fisik/), 'Awal');
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' }));
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' }));
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Simpan isian' }));
  await waitFor(() => expect(within(section).getByText('1/1 sudah diisi')).toBeInTheDocument());

  // F7(d): kirim 1 gagal VALIDATION (galat pasti) -> retry tanpa perubahan memakai clientId SAMA.
  const submit = screen.getByRole('button', { name: 'Cek ulang — Lolos' });
  await userEvent.click(submit);
  await waitFor(() => expect(sentPayloads).toHaveLength(1));
  await userEvent.click(submit);
  await waitFor(() => expect(sentPayloads).toHaveLength(2));
  expect(sentPayloads[1]?.clientId).toBe(sentPayloads[0]?.clientId);

  // Ubah jawaban form sesudah galat pasti -> kirim ulang memakai clientId BARU!
  await userEvent.click(within(section).getByRole('button', { name: 'Ubah form SN-1' }));
  qcDialog = (await screen.findAllByRole('dialog')).find((el) =>
    el.textContent?.includes('Cek ulang lolos · SN-1'),
  ) as HTMLElement;
  const field = within(qcDialog).getByLabelText(/Kondisi fisik/);
  await userEvent.clear(field);
  await userEvent.type(field, 'Diubah');
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' }));
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' }));
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Simpan isian' }));
  await userEvent.click(submit);
  await waitFor(() => expect(sentPayloads).toHaveLength(3));
  expect(sentPayloads[2]?.clientId).not.toBe(sentPayloads[1]?.clientId);

  // F7(c): ganti prop action ke recheck_fail sementara open TETAP true -> isian form di-reset ke 0/1!
  rerender(
    <QueryClientProvider client={client}>
      <ReportQcBatchDialog
        open
        onOpenChange={() => undefined}
        reportId="rep1"
        buId="b1"
        buCode="SBY"
        buName="Surabaya"
        action="recheck_fail"
        units={unitList}
      />
    </QueryClientProvider>,
  );
  const failSection = await screen.findByRole('region', { name: 'Form QC per unit' });
  expect(within(failSection).getByText('0/1 sudah diisi')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Cek ulang — Tidak lolos' })).toBeDisabled();
});

async function uploadOptionalProofForPlainUnit(serial: string, count = 1) {
  await userEvent.click(
    screen.getByRole('button', { name: new RegExp(`^Foto \\(\\d+\\), ${serial}$`) }),
  );
  const files = Array.from(
    { length: count },
    (_, i) => new File([new Uint8Array(4)], `opt-${i + 1}.jpg`, { type: 'image/jpeg' }),
  );
  const input = document.body.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files } });
  const fileDialog = await screen.findByRole('alertdialog', { name: 'Foto bukti' });
  await userEvent.click(within(fileDialog).getByRole('button', { name: `Tambahkan (${count})` }));
  await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Foto bukti' })).toBeNull());
}

test('G1/G10: unit wajib foto TANPA Form QC tetap foto opsional (tidak menahan kirim, tetap bisa melampirkan foto)', async () => {
  const base = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input?: unknown) => {
    if (id === 'serials.lookupMany') {
      return Promise.resolve({
        found: [
          existingFound('s1', 'SN-1', {
            itemId: 'i-plain-foto',
            itemLabel: 'Switch Wajib Foto Polos',
            proofRequired: true,
            proofMin: 2,
          }),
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
  const unit = {
    ...u('s1', 'SN-1'),
    status: 'recheck' as const,
    itemId: 'i-plain-foto',
    itemLabel: 'Switch Wajib Foto Polos',
  };
  const first = render(
    <QueryClientProvider client={client}>
      <ReportQcBatchDialog
        open
        onOpenChange={() => undefined}
        reportId="rep1"
        buId="b1"
        buCode="SBY"
        buName="Surabaya"
        action="recheck_pass"
        units={[unit]}
      />
    </QueryClientProvider>,
  );

  const section = await screen.findByRole('region', { name: 'Foto bukti per unit' });
  expect(within(section).getByText('Foto bukti per unit (opsional)')).toBeInTheDocument();
  expect(within(section).queryByText(/wajib foto min\./i)).toBeNull();
  expect(within(section).queryByText(/Foto 0\/2/)).toBeNull();

  // Kirim tanpa foto langsung aktif dan berhasil.
  const submit = screen.getByRole('button', { name: 'Cek ulang — Lolos' });
  expect(submit).toBeEnabled();
  await userEvent.click(submit);
  await waitFor(() =>
    expect(apiMock.mock.calls.filter((c) => c[0] === 'serialReports.actBatch')).toHaveLength(1),
  );
  const firstPayload = apiMock.mock.calls.find((c) => c[0] === 'serialReports.actBatch')?.[1] as {
    rows: { serialId: string; proofPhotoIds?: string[] }[];
  };
  expect(firstPayload.rows).toEqual([{ serialId: 's1' }]);
  first.unmount();

  // Sesi baru: tetap boleh melampirkan 1 foto opsional (< proofMin=2) dan mengirimkannya.
  apiMock.mockClear();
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
        units={[unit]}
      />
    </QueryClientProvider>,
  );
  await screen.findByRole('region', { name: 'Foto bukti per unit' });
  await uploadOptionalProofForPlainUnit('SN-1', 1);
  await waitFor(() => expect(screen.getByText('Foto 1')).toBeInTheDocument());
  await userEvent.click(screen.getByRole('button', { name: 'Cek ulang — Lolos' }));
  await waitFor(() =>
    expect(apiMock.mock.calls.filter((c) => c[0] === 'serialReports.actBatch')).toHaveLength(1),
  );
  const secondPayload = apiMock.mock.calls.find((c) => c[0] === 'serialReports.actBatch')?.[1] as {
    rows: { serialId: string; proofPhotoIds?: string[] }[];
  };
  expect(secondPayload.rows).toEqual([{ serialId: 's1', proofPhotoIds: ['p1'] }]);
});

test('G10: foto draft dibuang saat unit dilepas lewat chip dan saat dialog dibatalkan', async () => {
  const base = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input?: unknown) => {
    if (id === 'serials.lookupMany') {
      return Promise.resolve({
        found: [existingFound('s1', 'SN-1'), existingFound('s2', 'SN-2')],
      });
    }
    if (id === 'serials.stickerOptions') return Promise.resolve({ stickers: [] });
    if (id === 'serials.buOptions') {
      return Promise.resolve({ businessUnits: [{ id: 'b1', code: 'SBY', name: 'Surabaya' }] });
    }
    return base?.(id, input);
  });

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const units = [
    { ...u('s1', 'SN-1'), status: 'recheck' as const },
    { ...u('s2', 'SN-2'), status: 'recheck' as const },
  ];
  const { rerender } = render(
    <QueryClientProvider client={client}>
      <ReportQcBatchDialog
        open
        onOpenChange={() => undefined}
        reportId="rep1"
        buId="b1"
        buCode="SBY"
        buName="Surabaya"
        action="recheck_pass"
        units={units}
      />
    </QueryClientProvider>,
  );

  await screen.findByRole('region', { name: 'Foto bukti per unit' });
  await uploadOptionalProofForPlainUnit('SN-1', 1);
  await uploadOptionalProofForPlainUnit('SN-2', 1);
  await waitFor(() => expect(screen.getAllByText('Foto 1')).toHaveLength(2));

  // Lepas SN-1 -> foto p1 dibuang.
  await userEvent.click(screen.getByRole('button', { name: 'Lepas SN-1' }));
  await waitFor(() => expect(apiMock).toHaveBeenCalledWith('serialProofs.remove', { id: 'p1' }));

  // Tutup/batal dialog -> foto p2 yang belum terkirim ikut dibuang.
  rerender(
    <QueryClientProvider client={client}>
      <ReportQcBatchDialog
        open={false}
        onOpenChange={() => undefined}
        reportId="rep1"
        buId="b1"
        buCode="SBY"
        buName="Surabaya"
        action="recheck_pass"
        units={units}
      />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(apiMock).toHaveBeenCalledWith('serialProofs.remove', { id: 'p2' }));
});

test('G7/G10: setelah galat tak pasti (UNAVAILABLE), isian dikunci, retry mengirim payload+clientId sama, dan Tutup mereset kunci', async () => {
  let attempt = 0;
  const sentPayloads: {
    clientId: string;
    action: string;
    message: string;
    rows: unknown[];
  }[] = [];
  const onOpenChange = vi.fn();
  const base = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input?: unknown) => {
    if (id === 'serials.lookupMany') {
      return Promise.resolve({ found: [existingFound('s1', 'SN-1', { qcForm: FORM_DEF })] });
    }
    if (id === 'serials.stickerOptions') {
      return Promise.resolve({
        stickers: [{ id: 'st1', name: 'Stiker QC', defaultQty: 1 }],
      });
    }
    if (id === 'serialReports.actBatch') {
      attempt += 1;
      sentPayloads.push(
        input as { clientId: string; action: string; message: string; rows: unknown[] },
      );
      if (attempt <= 2) {
        return Promise.reject(new ApiError('UNAVAILABLE', 'Koneksi terputus', '-'));
      }
      return Promise.resolve({ id: 'rep1' });
    }
    return base?.(id, input);
  });

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ReportQcBatchDialog
        open
        onOpenChange={onOpenChange}
        reportId="rep1"
        buId="b1"
        buCode="SBY"
        buName="Surabaya"
        action="recheck_fail"
        units={[{ ...u('s1', 'SN-1'), status: 'recheck' }]}
      />
    </QueryClientProvider>,
  );

  const section = await screen.findByRole('region', { name: 'Form QC per unit' });
  await userEvent.click(within(section).getByRole('button', { name: 'Isi form SN-1' }));
  const qcDialog = (await screen.findAllByRole('dialog')).find((el) =>
    el.textContent?.includes('Cek ulang tidak lolos · SN-1'),
  ) as HTMLElement;
  await userEvent.type(within(qcDialog).getByLabelText(/Kondisi fisik/), 'Port rusak');
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' }));
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' }));
  await userEvent.type(within(qcDialog).getByLabelText(/Catatan tidak lolos/), 'Mati total');
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Simpan isian' }));

  const stickerBox = await screen.findByRole('checkbox', { name: /Stiker QC/ });
  await userEvent.click(stickerBox);
  const noteInput = screen.getByRole('textbox', { name: /Catatan/ });
  await userEvent.type(noteInput, 'Masih rusak');

  // Kiriman pertama gagal UNAVAILABLE -> isian dikunci & pesan peringatan muncul.
  const submit = screen.getByRole('button', { name: 'Cek ulang — Tidak lolos' });
  await userEvent.click(submit);
  await waitFor(() => expect(sentPayloads).toHaveLength(1));

  expect(
    await screen.findByText(
      'Belum diketahui apakah terkirim. Kirim ulang dengan isian yang sama, atau tutup dan buka lagi setelah memuat ulang laporan',
    ),
  ).toBeInTheDocument();
  expect(within(section).getByRole('button', { name: 'Ubah form SN-1' })).toBeDisabled();
  expect(screen.getByLabelText(/Tanggal/)).toBeDisabled();
  expect(noteInput).toBeDisabled();
  expect(stickerBox).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Lepas SN-1' })).toBeNull();
  expect(submit).toBeEnabled();

  // Kirim ulang -> payload dan clientId IDENTIK!
  await userEvent.click(submit);
  await waitFor(() => expect(sentPayloads).toHaveLength(2));
  expect(sentPayloads[1]).toEqual(sentPayloads[0]);

  // Klik tombol Tutup di footer -> memanggil onOpenChange(false), melepas kunci, dan mereset state.
  const closeBtn = screen
    .getAllByRole('button', { name: 'Tutup' })
    .find((btn) => btn.textContent?.includes('Tutup')) as HTMLElement;
  expect(closeBtn).toBeDefined();
  await userEvent.click(closeBtn);
  expect(onOpenChange).toHaveBeenCalledWith(false);
  await waitFor(() =>
    expect(
      screen.queryByText(
        'Belum diketahui apakah terkirim. Kirim ulang dengan isian yang sama, atau tutup dan buka lagi setelah memuat ulang laporan',
      ),
    ).toBeNull(),
  );
  expect(screen.getByRole('textbox', { name: /Catatan/ })).toBeEnabled();
  expect(screen.getByRole('textbox', { name: /Catatan/ })).toHaveValue('');
});

test('G9(c): membatalkan lalu mencentang ulang stiker dalam urutan berbeda tidak merotasi clientId', async () => {
  const sentPayloads: { clientId: string; rows: { stickerIds?: string[] }[] }[] = [];
  let attempt = 0;
  const base = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input?: unknown) => {
    if (id === 'serials.lookupMany') {
      return Promise.resolve({ found: [existingFound('s1', 'SN-1')] });
    }
    if (id === 'serials.stickerOptions') {
      return Promise.resolve({
        stickers: [
          { id: 'st-b', name: 'Stiker Beta', defaultQty: 1 },
          { id: 'st-a', name: 'Stiker Alfa', defaultQty: 1 },
        ],
      });
    }
    if (id === 'serials.buOptions') {
      return Promise.resolve({ businessUnits: [{ id: 'b1', code: 'SBY', name: 'Surabaya' }] });
    }
    if (id === 'serialReports.actBatch') {
      attempt += 1;
      sentPayloads.push(input as { clientId: string; rows: { stickerIds?: string[] }[] });
      if (attempt === 1) {
        return Promise.reject(new ApiError('VALIDATION', 'Stiker ditolak sementara', '-'));
      }
      return Promise.resolve({ id: 'rep1' });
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

  const stB = await screen.findByRole('checkbox', { name: /Stiker Beta/ });
  const stA = screen.getByRole('checkbox', { name: /Stiker Alfa/ });
  await userEvent.click(stB);
  await userEvent.click(stA);

  const submit = screen.getByRole('button', { name: 'Cek ulang — Lolos' });
  await userEvent.click(submit);
  await waitFor(() => expect(sentPayloads).toHaveLength(1));
  expect(sentPayloads[0]?.rows[0]?.stickerIds).toEqual(['st-a', 'st-b']);

  // Lepas keduanya lalu centang balik dengan urutan terbalik (Alfa dulu, lalu Beta).
  await userEvent.click(stB);
  await userEvent.click(stA);
  await userEvent.click(stA);
  await userEvent.click(stB);

  await userEvent.click(submit);
  await waitFor(() => expect(sentPayloads).toHaveLength(2));
  expect(sentPayloads[1]?.rows[0]?.stickerIds).toEqual(['st-a', 'st-b']);
  expect(sentPayloads[1]?.clientId).toBe(sentPayloads[0]?.clientId);
});

test('G9(d): micro-race unggahan latar saat Simpan isian QcFormDialog digabung (union) tanpa menimpa foto selesai', async () => {
  const upload1: { resolve: ((val: unknown) => void) | null } = { resolve: null };
  let uploadCalls = 0;
  const base = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input?: unknown) => {
    if (id === 'serials.lookupMany') {
      return Promise.resolve({
        found: [existingFound('s1', 'SN-1', { qcForm: FORM_DEF })],
      });
    }
    if (id === 'serials.stickerOptions') return Promise.resolve({ stickers: [] });
    if (id === 'serials.buOptions') {
      return Promise.resolve({ businessUnits: [{ id: 'b1', code: 'SBY', name: 'Surabaya' }] });
    }
    if (id === 'serialProofs.upload') {
      uploadCalls += 1;
      const num = uploadCalls;
      if (num === 1) {
        return new Promise((resolve) => {
          upload1.resolve = resolve;
        });
      }
      return Promise.resolve({
        id: `p${num}`,
        state: 'draft',
        mime: 'image/webp',
        size: 100,
        width: 10,
        height: 10,
        filename: `bukti-p${num}.webp`,
        error: null,
      });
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

  const section = await screen.findByRole('region', { name: 'Form QC per unit' });
  await userEvent.click(within(section).getByRole('button', { name: 'Isi form SN-1' }));
  let qcDialog = (await screen.findAllByRole('dialog')).find((el) =>
    el.textContent?.includes('Cek ulang lolos · SN-1'),
  ) as HTMLElement;
  await userEvent.type(within(qcDialog).getByLabelText(/Kondisi fisik/), 'Bagus');
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' }));
  // Unggah 1 foto yang masih pending di latar, lalu simpan isian.
  await uploadPhotoInActiveDialog(1);
  await waitFor(() => expect(uploadCalls).toBe(1));
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' }));
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Simpan isian' }));

  // Buka lagi Ubah form sementara foto #1 MASIH pending, tambah foto #2 (langsung selesai).
  await userEvent.click(within(section).getByRole('button', { name: 'Ubah form SN-1' }));
  qcDialog = (await screen.findAllByRole('dialog')).find((el) =>
    el.textContent?.includes('Cek ulang lolos · SN-1'),
  ) as HTMLElement;
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' }));
  await uploadPhotoInActiveDialog(1);
  await waitFor(() => expect(uploadCalls).toBe(2));

  // Foto #1 (owner sesi pertama) selesai di latar SEBELUM tombol Simpan isian sesi kedua ditekan!
  upload1.resolve?.({
    id: 'p1',
    state: 'draft',
    mime: 'image/webp',
    size: 100,
    width: 10,
    height: 10,
    filename: 'bukti-p1.webp',
    error: null,
  });
  await waitFor(() => expect(within(section).getByText('Foto 1')).toBeInTheDocument());

  // Simpan isian sesi kedua (yang hanya memegang p2 di state lokalnya) -> union menjaga p1 DAN p2!
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Lanjut' }));
  await userEvent.click(within(qcDialog).getByRole('button', { name: 'Simpan isian' }));
  await waitFor(() => expect(within(section).getByText('Foto 2')).toBeInTheDocument());

  await userEvent.click(screen.getByRole('button', { name: 'Cek ulang — Lolos' }));
  await waitFor(() =>
    expect(apiMock.mock.calls.filter((c) => c[0] === 'serialReports.actBatch')).toHaveLength(1),
  );
  const payload = apiMock.mock.calls.find((c) => c[0] === 'serialReports.actBatch')?.[1] as {
    rows: { serialId: string; proofPhotoIds?: string[] }[];
  };
  expect(payload.rows[0]?.proofPhotoIds).toEqual(['p1', 'p2']);
});
