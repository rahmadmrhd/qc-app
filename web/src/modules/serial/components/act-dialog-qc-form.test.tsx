import type { MeDto, SerialDto, SerialExistingDto, SerialItemQcFormDto } from '@shared/contract';
import type { QcFormField } from '@shared/qc-form';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { pickLink } from '@/test/link-field';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));
vi.mock('@/modules/files/image', () => ({
  prepareImage: vi.fn(async () => ({
    mime: 'image/webp',
    bytes: new Uint8Array(3),
    width: 10,
    height: 10,
  })),
}));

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

import { ActDialog } from './act-dialog';

// Cek ulang Tipe berform QC lewat ActDialog (detail Serial & detail Laporan):
// definisi terbaru via serials.lookupMany (termasuk Tipe nonaktif/di luar BU), carryAnswers dari serial.qcResult,
// verdict bawaan Lolos menggantikan dropdown Hasil cek ulang, wajib foto bila Tipe wajib foto, catatan wajib saat
// Tidak lolos, dan pindah BU saat Lolos.

function makeMe(): MeDto {
  const bu = (id: string, code: string, name: string) => ({
    id,
    code,
    name,
    status: 'active' as const,
    permissions: {
      item: 'none' as const,
      serial: 'edit' as const,
      serialservice: 'none' as const,
      serialwh: 'none' as const,
      arrival: 'none' as const,
    },
  });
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
      countrylock: 'none',
      dashboard: 'none',
      qcform: 'none',
      arrival: 'none',
    },
    businessUnits: [bu('b1', 'BU1', 'Satu'), bu('b2', 'BU2', 'Dua')],
    locations: [],
  };
}

function field(key: string, extra: Partial<QcFormField> = {}): QcFormField {
  return {
    key,
    type: 'text',
    label: key,
    help: '',
    required: false,
    unit: '',
    options: [],
    ...extra,
  };
}

const V1_FIELDS: QcFormField[] = [
  field('visual', { required: true, label: 'Kondisi fisik' }),
  field('old', { label: 'Isian lama' }),
];

const V2_DEF: SerialItemQcFormDto = {
  formId: 'f1',
  name: 'Form Router',
  versionId: 'v2',
  version: 2,
  fields: [
    field('visual', { required: true, label: 'Kondisi fisik' }),
    field('speed', { type: 'number', required: true, label: 'Kecepatan', unit: 'Mbps' }),
  ],
};

const SERIAL: SerialDto = {
  buHistory: [
    { buId: 'b1', buCode: 'BU1', buName: 'Satu', firstAt: '2026-11-01T00:00:00.000Z', leftAt: '' },
  ],
  id: 's1',
  buId: 'b1',
  buCode: 'BU1',
  buName: 'Satu',
  serial: 'ABC123',
  itemId: 'i1',
  itemLabel: 'Cisco C9200',
  testDate: '2026-11-10',
  sample: false,
  locationId: 'l1',
  locationName: 'Jakarta',
  status: 'good',
  custody: 'qc',
  transitToLocationId: null,
  transitToLocationName: null,
  transitOn: null,
  openCaseNumber: null,
  createdAt: '2026-11-10T03:00:00.000Z',
  note: '',
  recordedLocationId: 'l1',
  stickers: [],
  hasProofPhotos: false,
  proofProblemCount: 0,
  openCaseId: null,
  transitFromLocationId: null,
  transitFromLocationName: null,
  openCase: null,
  cases: [],
  createdBy: 'budi@x.com',
  updatedAt: '2026-11-11T03:00:00.000Z',
  updatedBy: 'budi@x.com',
  qcResult: {
    id: 'res1',
    versionId: 'v1',
    formName: 'Form Router',
    version: 1,
    verdict: 'pass',
    failNote: '',
    answers: { visual: 'Mulus', old: 'Nilai lama' },
    fields: V1_FIELDS,
    pdfState: 'ready',
    pdfAvailable: true,
    createdAt: '2026-11-10T03:00:00.000Z',
    createdBy: 'budi@x.com',
  },
};

const REPORTED: SerialDto = {
  ...SERIAL,
  status: 'reported',
  openCaseId: 'c1',
  openCaseNumber: 'LP/BU1/2611-0001',
  openCase: {
    id: 'c1',
    number: 'LP/BU1/2611-0001',
    openedOn: '2026-11-11',
    closedOn: null,
    outcome: null,
  },
  cases: [
    {
      id: 'c1',
      number: 'LP/BU1/2611-0001',
      openedOn: '2026-11-11',
      closedOn: null,
      outcome: null,
    },
  ],
};

let existingEntry: SerialExistingDto;
let uploaded = 0;
const onClose = vi.fn();

function renderDialog(serial: SerialDto) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ActDialog serial={serial} kind="recheck" onClose={onClose} />
    </QueryClientProvider>,
  );
}

const lastAct = () =>
  apiMock.mock.calls.filter((call) => call[0] === 'serials.act').at(-1)?.[1] as Record<
    string,
    unknown
  >;

async function attachPhotos(count: number) {
  await userEvent.click(screen.getByRole('button', { name: /^Foto \(/ }));
  const files = Array.from(
    { length: count },
    (_, index) => new File([new Uint8Array(4)], `f${index}.png`, { type: 'image/png' }),
  );
  const input = document.body.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files } });
  await userEvent.click(await screen.findByRole('button', { name: `Tambahkan (${count})` }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: `Foto (${count})` })).toBeInTheDocument(),
  );
}

beforeEach(() => {
  uploaded = 0;
  apiMock.mockReset();
  onClose.mockReset();
  me = makeMe();
  existingEntry = {
    serial: 'ABC123',
    id: 's1',
    itemId: 'i1',
    itemLabel: 'Cisco C9200',
    buId: 'b1',
    buCode: 'BU1',
    buName: 'Satu',
    status: 'good',
    hasOpenCase: false,
    proofRequired: false,
    proofMin: 1,
    recheckBuIds: ['b1', 'b2'],
    qcForm: V2_DEF,
  };
  apiMock.mockImplementation((id: string) => {
    if (id === 'serials.act') return Promise.resolve({ ...SERIAL, updatedAt: 'baru' });
    if (id === 'serials.lookupMany') return Promise.resolve({ found: [existingEntry] });
    if (id === 'serials.buOptions') {
      return Promise.resolve({
        businessUnits: [
          { id: 'b1', code: 'BU1', name: 'Satu' },
          { id: 'b2', code: 'BU2', name: 'Dua' },
        ],
      });
    }
    if (id === 'serials.stickerOptions') return Promise.resolve({ stickers: [] });
    if (id === 'serials.locationOptions') return Promise.resolve({ locations: [] });
    if (id === 'serialProofs.upload') {
      uploaded += 1;
      return Promise.resolve({
        id: `p${uploaded}`,
        state: 'draft',
        mime: 'image/webp',
        size: 10,
        width: 10,
        height: 10,
        filename: `bukti-p${uploaded}.webp`,
        error: null,
      });
    }
    if (id === 'serialProofs.remove') return Promise.resolve({ id: 'x' });
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
});

test('item berform: memuat form terbaru via lookupMany, membawa nilai cocok-key bertanda carried, verdict bawaan Lolos', async () => {
  renderDialog(SERIAL);
  expect(await screen.findByRole('region', { name: 'Form QC' })).toBeInTheDocument();
  expect(apiMock).toHaveBeenCalledWith('serials.lookupMany', { serials: ['ABC123'] });
  expect(apiMock).not.toHaveBeenCalledWith('serials.itemOptions', expect.anything());
  // Dropdown Hasil cek ulang lama TIDAK muncul: satu sumber kebenaran lewat verdict form.
  expect(screen.queryByRole('combobox', { name: 'Hasil cek ulang' })).toBeNull();
  // Nilai bawaan verdict adalah "Lolos" (W5), jadi field pindah BU sudah langsung tampil.
  expect(screen.getByRole('button', { name: 'Lolos' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Tidak lolos' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  expect(screen.getByRole('combobox', { name: 'Business Unit' })).toBeInTheDocument();

  // Jawaban cocok-key terbawa dan diberi tanda "dari cek terakhir"; isian terhapus diumumkan.
  const visual = screen.getByLabelText(/Kondisi fisik/);
  expect(visual).toHaveValue('Mulus');
  expect(screen.getByText('dari cek terakhir')).toBeInTheDocument();
  expect(screen.getByText(/Isian lama/)).toBeInTheDocument();

  // Mengubah nilai menghapus tanda carried.
  await userEvent.clear(visual);
  await userEvent.type(visual, 'Sangat mulus');
  expect(screen.queryByText('dari cek terakhir')).toBeNull();

  // Simpan masih tertahan selama isian wajib baru kosong; begitu diisi, langsung aktif karena verdict bawaan Lolos.
  const submit = screen.getByRole('button', { name: 'Simpan cek ulang' });
  expect(submit).toBeDisabled();

  await userEvent.type(screen.getByLabelText(/Kecepatan/), '940');
  expect(submit).toBeEnabled();
  await pickLink(screen, 'Business Unit', 'BU2 - Dua');

  await userEvent.click(submit);
  await waitFor(() => expect(lastAct()).toBeDefined());
  expect(lastAct()).toMatchObject({
    id: 's1',
    action: 'recheck',
    result: 'pass',
    buId: 'b2',
    qcForm: {
      versionId: 'v2',
      answers: { visual: 'Sangat mulus', speed: '940' },
      verdict: 'pass',
      failNote: '',
    },
  });
  expect(onClose).toHaveBeenCalled();
});

test('item berform pada serial Dilaporkan: Tidak lolos wajib catatan dan mengirim recheck_fail dengan failNote & message', async () => {
  renderDialog(REPORTED);
  await screen.findByRole('region', { name: 'Form QC' });
  await userEvent.type(screen.getByLabelText(/Kecepatan/), '120');
  await userEvent.click(screen.getByRole('button', { name: 'Tidak lolos' }));

  // BU tidak ditawarkan saat Tidak lolos; kolom catatan tunggal adalah "Catatan tidak lolos".
  expect(screen.queryByRole('combobox', { name: 'Business Unit' })).toBeNull();
  const submit = screen.getByRole('button', { name: 'Simpan cek ulang' });
  expect(submit).toBeDisabled();

  await userEvent.type(screen.getByLabelText(/Catatan tidak lolos/), 'Sinyal drop');
  expect(submit).toBeEnabled();
  await userEvent.click(submit);

  await waitFor(() => expect(lastAct()).toBeDefined());
  expect(lastAct()).toMatchObject({
    action: 'recheck_fail',
    message: 'Sinyal drop',
    qcForm: {
      versionId: 'v2',
      answers: { visual: 'Mulus', speed: '120' },
      verdict: 'fail',
      failNote: 'Sinyal drop',
    },
  });
  expect(lastAct()).not.toHaveProperty('buId');
});

test('item berform + wajib foto: menahan Simpan sampai foto mencapai minimum', async () => {
  existingEntry = { ...existingEntry, proofRequired: true, proofMin: 2 };
  renderDialog(SERIAL);
  await screen.findByRole('region', { name: 'Form QC' });
  expect(screen.getByText('Bukti foto (minimal 2)')).toBeInTheDocument();

  await userEvent.type(screen.getByLabelText(/Kecepatan/), '500');
  const submit = screen.getByRole('button', { name: 'Simpan cek ulang' });
  expect(submit).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('Butuh 2 foto lagi');

  await attachPhotos(2);
  expect(submit).toBeEnabled();
  await userEvent.click(submit);
  await waitFor(() => expect(lastAct()).toBeDefined());
  expect(lastAct()).toMatchObject({
    action: 'recheck',
    result: 'pass',
    proofPhotoIds: ['p1', 'p2'],
    qcForm: { versionId: 'v2', verdict: 'pass', failNote: '' },
  });
});

test('W2: Tipe nonaktif (tidak dikembalikan serials.itemOptions) tetap memuat Form QC via serials.lookupMany', async () => {
  const base = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input?: unknown) => {
    if (id === 'serials.itemOptions') return Promise.resolve({ items: [], nextCursor: null });
    return base?.(id, input);
  });
  const serialInactiveItem: SerialDto = { ...SERIAL, itemId: 'i-nonaktif', qcResult: undefined };
  existingEntry = {
    ...existingEntry,
    itemId: 'i-nonaktif',
    itemLabel: 'Router Lama (Nonaktif)',
    qcForm: V2_DEF,
    qcResult: {
      versionId: 'v1',
      version: 1,
      answers: { visual: 'Utuh' },
      fields: V1_FIELDS,
      verdict: 'pass',
    },
  };
  renderDialog(serialInactiveItem);
  expect(await screen.findByRole('region', { name: 'Form QC' })).toBeInTheDocument();
  expect(screen.getByLabelText(/Kondisi fisik/)).toHaveValue('Utuh');
  await userEvent.type(screen.getByLabelText(/Kecepatan/), '880');
  await userEvent.click(screen.getByRole('button', { name: 'Simpan cek ulang' }));
  await waitFor(() => expect(lastAct()).toBeDefined());
  expect(lastAct()).toMatchObject({
    action: 'recheck',
    result: 'pass',
    qcForm: {
      versionId: 'v2',
      answers: { visual: 'Utuh', speed: '880' },
      verdict: 'pass',
      failNote: '',
    },
  });
});

test('item berform pada serial Dilaporkan: Lolos mengirim recheck_pass dan mendukung pindah BU', async () => {
  renderDialog(REPORTED);
  await screen.findByRole('region', { name: 'Form QC' });
  await userEvent.type(screen.getByLabelText(/Kecepatan/), '900');
  await pickLink(screen, 'Business Unit', 'BU2 - Dua');
  await userEvent.click(screen.getByRole('button', { name: 'Simpan cek ulang' }));
  await waitFor(() => expect(lastAct()).toBeDefined());
  expect(lastAct()).toMatchObject({
    action: 'recheck_pass',
    buId: 'b2',
    qcForm: {
      versionId: 'v2',
      answers: { visual: 'Mulus', speed: '900' },
      verdict: 'pass',
      failNote: '',
    },
  });
});

test('item berform gagal memuat definisi tipe: tampil pesan galat dengan tombol Coba lagi dan Simpan tertahan', async () => {
  let fail = true;
  const base = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input?: unknown) =>
    id === 'serials.lookupMany' && fail
      ? Promise.reject(new ApiError('UNAVAILABLE', 'Server tidak terjangkau', '-'))
      : base?.(id, input),
  );
  renderDialog(SERIAL);
  expect(await screen.findByText(/Server tidak terjangkau/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Simpan cek ulang' })).toBeDisabled();
  fail = false;
  await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
  expect(await screen.findByRole('region', { name: 'Form QC' })).toBeInTheDocument();
});
