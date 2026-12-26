import type { MeDto, SerialExistingDto, SerialItemQcFormDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { expectLinkValue, pickLink } from '@/test/link-field';
import type { StagingRow } from '../lib/draft';
import { exportQcsn } from '../lib/qcsn';
import { makeRow, testMe } from '../test-support';

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  dismiss: vi.fn(),
  loading: vi.fn(),
  warning: vi.fn(),
}));
vi.mock('@/lib/api', () => ({ api: apiMock }));
vi.mock('sonner', () => ({ toast: toastMock }));

configure({ asyncUtilTimeout: 5000 });

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));

import { RecordPage } from './record-page';
import { StagingCards } from './staging-cards';

const FORM_V2: SerialItemQcFormDto = {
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
    {
      key: 'baru',
      type: 'text',
      label: 'Versi firmware',
      help: '',
      required: false,
      unit: '',
      options: [],
    },
  ],
};

let currentForm: SerialItemQcFormDto | undefined = FORM_V2;
let found: SerialExistingDto[] = [];
let saved: { rows: Record<string, unknown>[] }[] = [];

beforeEach(() => {
  localStorage.clear();
  currentForm = FORM_V2;
  found = [];
  saved = [];
  me = testMe();
  Object.values(toastMock).forEach((fn) => {
    fn.mockReset();
  });
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serials.locationOptions') {
      return Promise.resolve({ locations: [{ id: 'l1', code: 'JKT', name: 'Jakarta' }] });
    }
    if (id === 'serials.buOptions') {
      return Promise.resolve({
        businessUnits: [{ id: 'b1', code: 'BU1', name: 'Business Unit 1' }],
      });
    }
    if (id === 'serials.itemOptions') {
      const items = [
        {
          id: 'i1',
          label: 'Cisco Polos',
          buIds: ['b1'],
          buOptions: [{ id: 'b1', code: 'BU1', name: 'Business Unit 1' }],
          proofRequired: false,
          proofMin: 1,
        },
        {
          id: 'i7',
          label: 'Zyra Berform',
          buIds: ['b1'],
          buOptions: [{ id: 'b1', code: 'BU1', name: 'Business Unit 1' }],
          proofRequired: false,
          proofMin: 1,
          ...(currentForm ? { qcForm: currentForm } : {}),
        },
      ];
      const ids = input.itemIds as string[] | undefined;
      return Promise.resolve({
        items: ids ? items.filter((item) => ids.includes(item.id)) : items,
        nextCursor: null,
      });
    }
    if (id === 'serials.stickerOptions') return Promise.resolve({ stickers: [] });
    if (id === 'serials.lookupMany') {
      const asked = new Set(input.serials as string[]);
      return Promise.resolve({ found: found.filter((entry) => asked.has(entry.serial)) });
    }
    if (id === 'serials.saveBatch') {
      const rows = input.rows as { clientId: string; serial: string }[];
      saved.push({ rows });
      return Promise.resolve({
        results: rows.map((row) => ({
          clientId: row.clientId,
          result: found.some((f) => f.serial === row.serial) ? 'rechecked' : 'created',
          message: '',
          id: `sid-${row.serial}`,
          serial: row.serial,
        })),
      });
    }
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  apiMock.mockReset();
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <RecordPage />
    </QueryClientProvider>,
  );
  // Serial yang sudah tercatat hanya diizinkan di mode Cek Ulang; selain itu bawaan Catat Baru.
  if (found.length > 0) {
    fireEvent.click(screen.getByRole('radio', { name: /^Cek Ulang/ }));
  }
  return view;
}

function renderControlled(initialRows: StagingRow[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Host() {
    const [rows, setRows] = useState(initialRows);
    return <RecordPage draft={{ rows, replace: setRows }} />;
  }
  const view = render(
    <QueryClientProvider client={client}>
      <Host />
    </QueryClientProvider>,
  );
  // Serial yang sudah tercatat hanya diizinkan di mode Cek Ulang; selain itu bawaan Catat Baru.
  if (found.length > 0) {
    fireEvent.click(screen.getByRole('radio', { name: /^Cek Ulang/ }));
  }
  return view;
}

async function clickSave(pattern: RegExp) {
  await userEvent.click(await screen.findByRole('button', { name: pattern }));
  const confirm = await screen.findByRole('alertdialog');
  await userEvent.click(
    within(confirm).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
  );
}

const existingBerform = (): SerialExistingDto => ({
  serial: 'OLD001',
  id: 'sn-old',
  itemId: 'i7',
  itemLabel: 'Zyra Berform',
  buId: 'b1',
  buCode: 'BU1',
  buName: 'Business Unit 1',
  status: 'good',
  hasOpenCase: false,
  proofRequired: false,
  proofMin: 0,
  recheckBuIds: ['b1'],
  qcResult: {
    versionId: 'v1',
    version: 1,
    answers: { fisik: 'mulus', dihapus: 'ya' },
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
      {
        key: 'dihapus',
        type: 'text',
        label: 'Cek port lama',
        help: '',
        required: false,
        unit: '',
        options: [],
      },
    ],
    verdict: 'fail',
  },
});

test('A1: baris Cek ulang pada Tipe berform menahan Simpan, membuka QcFormDialog versi terbaru dengan nilai awal terbawa, penanda "dari cek terakhir", Alert isian gugur, dan verdict bawaan Lolos', async () => {
  found = [existingBerform()];
  renderPage();
  await pickLink(screen, 'Item', 'Cisco Polos');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)');
  await userEvent.click(screen.getByLabelText('Scan atau tempel serial (satu per baris)'));
  await userEvent.paste('OLD001');
  await userEvent.keyboard('{Enter}');

  // Setelah lookup: baris menjadi Cek ulang pada Zyra Berform, ditandai "Form belum diisi", Simpan ditahan.
  expect(await screen.findByText('Cek ulang')).toBeInTheDocument();
  expect(await screen.findByText('Form belum diisi')).toBeInTheDocument();
  const saveBtn = screen.getByRole('button', { name: /^Simpan 1 serial/ });
  expect(saveBtn).toBeDisabled();
  expect(screen.getByText(/1 baris Form QC belum diisi/)).toBeInTheDocument();

  // Membuka baris langsung memanggil QcFormDialog versi terbaru (v2) dengan carryAnswers.
  await userEvent.click(screen.getByRole('button', { name: 'Detail OLD001' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('QC Router v2');
  expect(within(dialog).getByLabelText(/Kondisi fisik/)).toHaveValue('mulus');
  expect(within(dialog).getByText('dari cek terakhir')).toBeInTheDocument();
  expect(within(dialog).getByRole('alert')).toHaveTextContent('Cek port lama');
  expect(within(dialog).getByLabelText(/Versi firmware/)).toHaveValue('');

  await userEvent.click(within(dialog).getByRole('button', { name: 'Lanjut' }));
  // Verdict bawaan adalah Lolos (tidak membawa 'fail' dari hasil lama); langsung bisa disimpan.
  const finishBtn = within(dialog).getByRole('button', { name: 'Simpan isian' });
  expect(within(dialog).getByRole('button', { name: 'Lolos' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(finishBtn).toBeEnabled();
  await userEvent.click(finishBtn);
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  // Simpan kini terbuka dan mengirim versi terbaru (v2).
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Simpan 1 serial/ })).toBeEnabled(),
  );
  await clickSave(/^Simpan 1 serial/);
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]?.rows[0]).toMatchObject({
    serial: 'OLD001',
    itemId: 'i7',
    qcForm: { versionId: 'v2', answers: { fisik: 'mulus' }, verdict: 'pass', failNote: '' },
  });
});

test('A2: scan langsung serial lama pada Default Tipe berform membuka QcFormDialog membawa nilai cek terakhir', async () => {
  found = [existingBerform()];
  renderPage();
  await pickLink(screen, 'Item', 'Zyra Berform');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)');
  await userEvent.click(screen.getByLabelText('Scan atau tempel serial (satu per baris)'));
  await userEvent.paste('OLD001');
  await userEvent.keyboard('{Enter}');

  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByLabelText(/Kondisi fisik/)).toHaveValue('mulus');
  expect(within(dialog).getByText('dari cek terakhir')).toBeInTheDocument();
  expect(within(dialog).getByRole('alert')).toHaveTextContent('Cek port lama');
});

test('B1: impor .qcsn dengan versi form sama masuk apa adanya dan langsung bisa disimpan', async () => {
  const exported = makeRow('IMP001', {
    clientId: 'imp-same-0001',
    itemId: 'i7',
    itemLabel: 'Zyra Berform',
    qcForm: {
      formId: 'f1',
      versionId: 'v2',
      version: 2,
      formName: 'QC Router',
      answers: { fisik: 'bagus' },
      verdict: 'pass',
      failNote: '',
    },
  });
  const text = await exportQcsn([exported], { name: 'qc-web', version: '1' }, new Date());
  renderPage();
  await userEvent.upload(
    screen.getByLabelText('Impor berkas .qcsn'),
    new File([text], 'same.qcsn', { type: 'application/json' }),
  );
  expect(await screen.findByText('QC Router v2')).toBeInTheDocument();
  expect(screen.queryByText('Form berubah, isi ulang')).toBeNull();
  const saveBtn = screen.getByRole('button', { name: /^Simpan 1 serial/ });
  expect(saveBtn).toBeEnabled();
  await clickSave(/^Simpan 1 serial/);
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]?.rows[0]?.qcForm).toEqual({
    versionId: 'v2',
    answers: { fisik: 'bagus' },
    verdict: 'pass',
    failNote: '',
  });
});

test('B2: impor .qcsn versi berbeda memberi peringatan jumlah baris, badge "Form berubah, isi ulang", menahan Simpan, dan konfirmasi QcFormDialog menghapus penanda', async () => {
  const exported = makeRow('IMP002', {
    clientId: 'imp-diff-0001',
    itemId: 'i7',
    itemLabel: 'Zyra Berform',
    qcForm: {
      formId: 'f1',
      versionId: 'v1',
      version: 1,
      formName: 'QC Router',
      answers: { fisik: 'dari-v1', hilang: 'buang' },
      verdict: 'pass',
      failNote: '',
    },
  });
  const text = await exportQcsn([exported], { name: 'qc-web', version: '1' }, new Date());
  renderPage();
  await userEvent.upload(
    screen.getByLabelText('Impor berkas .qcsn'),
    new File([text], 'old-ver.qcsn', { type: 'application/json' }),
  );

  expect(await screen.findByText('Form berubah, isi ulang')).toBeInTheDocument();
  expect(screen.getByText(/1 baris formnya berubah dan perlu diisi ulang/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Simpan 1 serial/ })).toBeDisabled();
  expect(
    screen.getByText(/1 baris Form QC berubah; buka baris untuk mengisi ulang/),
  ).toBeInTheDocument();

  // Buka baris -> langsung QcFormDialog mode edit membawa jawaban cocok-key + peringatan.
  await userEvent.click(screen.getByRole('button', { name: 'Detail IMP002' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByLabelText(/Kondisi fisik/)).toHaveValue('dari-v1');
  expect(within(dialog).getByRole('alert')).toHaveTextContent(/Form QC berubah/);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Lanjut' }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan isian' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  // Penanda hilang dan tombol Simpan terbuka.
  expect(screen.queryByText('Form berubah, isi ulang')).toBeNull();
  expect(screen.getByText('QC Router v2')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Simpan 1 serial/ })).toBeEnabled();
});

test('C1: baris inject Country Lock pada Tipe berform tanpa qcForm ditandai "Form belum diisi", menahan Simpan, dan membukanya memanggil QcFormDialog', async () => {
  const injected = makeRow('CL001', {
    clientId: 'cl-row-0001',
    itemId: 'i7',
    itemLabel: 'Zyra Berform',
    source: 'countrylock',
  });
  renderControlled([injected]);

  expect(await screen.findByText('Form belum diisi')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Simpan 1 serial/ })).toBeDisabled();
  expect(screen.getByText(/1 baris Form QC belum diisi/)).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Detail CL001' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('QC Router v2');
  await userEvent.type(within(dialog).getByLabelText(/Kondisi fisik/), 'oke');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Lanjut' }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan isian' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  expect(screen.queryByText('Form belum diisi')).toBeNull();
  expect(screen.getByRole('button', { name: /^Simpan 1 serial/ })).toBeEnabled();
});

test('C2: impor .qcsn lama tanpa qcForm pada Tipe berform ditandai "Form belum diisi" dan menahan Simpan', async () => {
  const legacy = makeRow('LEG001', {
    clientId: 'imp-leg-0001',
    itemId: 'i7',
    itemLabel: 'Zyra Berform',
  });
  const text = await exportQcsn([legacy], { name: 'qc-web', version: '1' }, new Date());
  renderPage();
  await userEvent.upload(
    screen.getByLabelText('Impor berkas .qcsn'),
    new File([text], 'legacy.qcsn', { type: 'application/json' }),
  );
  expect(await screen.findByText('Form belum diisi')).toBeInTheDocument();
  expect(screen.getByText(/1 baris belum memiliki isian Form QC/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Simpan 1 serial/ })).toBeDisabled();
});

test('C3: Ubah massal ke Tipe berform menandai "Form belum diisi", menahan Simpan, dan membuka baris memanggil QcFormDialog', async () => {
  renderPage();
  await pickLink(screen, 'Item', 'Cisco Polos');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)');
  await userEvent.click(screen.getByLabelText('Scan atau tempel serial (satu per baris)'));
  await userEvent.paste('BLK001');
  await userEvent.keyboard('{Enter}');

  await userEvent.click(await screen.findByLabelText('Pilih baris BLK001'));
  await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
  const bulk = await screen.findByRole('dialog', { name: 'Ubah 1 baris' });
  await pickLink(within(bulk), 'Item (ubah massal)', 'Zyra Berform');
  await userEvent.click(within(bulk).getByRole('button', { name: 'Terapkan ke 1 baris' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  expect(await screen.findByText('Form belum diisi')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Simpan 1 serial/ })).toBeDisabled();

  await userEvent.click(screen.getByRole('button', { name: 'Detail BLK001' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('QC Router v2');
});

test('StagingCards menampilkan badge "Form berubah, isi ulang" dan "Form belum diisi"', () => {
  const refillRow = makeRow('CARD1', { itemId: 'i7', needsFormRefill: true });
  const missingRow = makeRow('CARD2', { itemId: 'i7', qcFormRequired: true });
  render(
    <StagingCards
      rows={[refillRow, missingRow]}
      onSelect={vi.fn()}
      onSelectAll={vi.fn()}
      onSelectMany={vi.fn()}
      onOpenDetail={vi.fn()}
      qcFormByItem={new Map([['i7', FORM_V2]])}
    />,
  );
  expect(screen.getByText('Form berubah, isi ulang')).toBeInTheDocument();
  expect(screen.getByText('Form belum diisi')).toBeInTheDocument();
});

test('O5: cek ulang item nonaktif/di luar BU tetap bisa mengisi form dari definisi lookupMany', async () => {
  const hiddenForm: SerialItemQcFormDto = {
    formId: 'f-hidden',
    name: 'Form Item Tersembunyi',
    versionId: 'vh-4',
    version: 4,
    fields: [
      {
        key: 'cek',
        type: 'text',
        label: 'Pemeriksaan khusus',
        help: '',
        required: true,
        unit: '',
        options: [],
      },
    ],
  };
  // Item `i-hidden` tidak ada di `serials.itemOptions`, hanya di `serials.lookupMany` beserta `qcForm`.
  found = [
    {
      serial: 'HID001',
      id: 'sn-hid',
      itemId: 'i-hidden',
      itemLabel: 'Item Nonaktif Lama',
      buId: 'b1',
      buCode: 'BU1',
      buName: 'Business Unit 1',
      status: 'good',
      hasOpenCase: false,
      proofRequired: false,
      proofMin: 0,
      recheckBuIds: ['b1'],
      qcForm: hiddenForm,
      qcResult: {
        versionId: 'vh-3',
        version: 3,
        answers: { cek: 'nilai lama' },
        fields: hiddenForm.fields,
        verdict: 'pass',
      },
    },
  ];

  renderPage();
  await pickLink(screen, 'Item', 'Cisco Polos');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)');
  await userEvent.click(screen.getByLabelText('Scan atau tempel serial (satu per baris)'));
  await userEvent.paste('HID001');
  await userEvent.keyboard('{Enter}');

  expect(await screen.findByText('Cek ulang')).toBeInTheDocument();
  expect(await screen.findByText('Form belum diisi')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Simpan 1 serial/ })).toBeDisabled();

  // Membuka baris memakai definisi cadangan dari lookupMany beserta nilai awal cek terakhir.
  await userEvent.click(screen.getByRole('button', { name: 'Detail HID001' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('Form Item Tersembunyi v4');
  expect(within(dialog).getByLabelText(/Pemeriksaan khusus/)).toHaveValue('nilai lama');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Lanjut' }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Lolos' }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan isian' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Simpan 1 serial/ })).toBeEnabled(),
  );
  await clickSave(/^Simpan 1 serial/);
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]?.rows[0]).toMatchObject({
    serial: 'HID001',
    itemId: 'i-hidden',
    qcForm: { versionId: 'vh-4', answers: { cek: 'nilai lama' }, verdict: 'pass', failNote: '' },
  });
});

test('O5: definisi form dari serials.itemOptions tetap menang atas cadangan dari lookupMany', async () => {
  const olderLookupForm: SerialItemQcFormDto = {
    ...FORM_V2,
    versionId: 'v1-lookup',
    version: 1,
  };
  found = [{ ...existingBerform(), qcForm: olderLookupForm }];
  renderPage();
  await pickLink(screen, 'Item', 'Cisco Polos');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)');
  await userEvent.click(screen.getByLabelText('Scan atau tempel serial (satu per baris)'));
  await userEvent.paste('OLD001');
  await userEvent.keyboard('{Enter}');

  expect(await screen.findByText('Cek ulang')).toBeInTheDocument();
  expect(await screen.findByText('Form belum diisi')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Detail OLD001' }));
  const dialog = await screen.findByRole('dialog');
  // Item i7 ada di `serials.itemOptions` dengan v2 -> tetap memakai v2, bukan v1-lookup.
  expect(dialog).toHaveTextContent('QC Router v2');
});
