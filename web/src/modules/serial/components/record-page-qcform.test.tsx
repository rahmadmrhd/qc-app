import type { MeDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { expectLinkValue, pickLink } from '@/test/link-field';
import type { StagingRow } from '../lib/draft';
import { loadDraft } from '../lib/draft-store';

const apiMock = vi.hoisted(() => vi.fn());
const prepareImageMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  dismiss: vi.fn(),
  loading: vi.fn(),
  warning: vi.fn(),
}));
vi.mock('@/lib/api', () => ({ api: apiMock }));
vi.mock('@/modules/files/image', () => ({ prepareImage: prepareImageMock }));
vi.mock('sonner', () => ({ toast: toastMock }));

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));

import { RecordPage } from './record-page';

const FORM = {
  formId: 'f1',
  name: 'QC Router',
  versionId: 'v3',
  version: 3,
  fields: [
    {
      key: 'a',
      type: 'text',
      label: 'Kondisi fisik',
      help: '',
      required: true,
      unit: '',
      options: [],
    },
  ],
};

const ITEMS = [
  {
    id: 'i1',
    label: 'Cisco C9200',
    buIds: ['b1'],
    buOptions: [{ id: 'b1', code: 'BU1' }],
    proofRequired: false,
    proofMin: 1,
  },
  {
    id: 'i7',
    label: 'Zyra Berform',
    buIds: ['b1'],
    buOptions: [{ id: 'b1', code: 'BU1' }],
    proofRequired: false,
    proofMin: 1,
    qcForm: FORM,
  },
];

let saved: { rows: Record<string, unknown>[] }[] = [];
let reports: Record<string, unknown>[] = [];

beforeEach(() => {
  localStorage.clear();
  saved = [];
  reports = [];
  prepareImageMock.mockReset();
  prepareImageMock.mockResolvedValue({
    mime: 'image/webp',
    bytes: new Uint8Array(3),
    width: 10,
    height: 10,
  });
  Object.values(toastMock).forEach((fn) => {
    fn.mockReset();
  });
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serials.locationOptions') {
      return Promise.resolve({ locations: [{ id: 'l1', code: 'JKT', name: 'Jakarta' }] });
    }
    if (id === 'serials.itemOptions') {
      const ids = input.itemIds as string[] | undefined;
      return Promise.resolve({
        items: ids ? ITEMS.filter((item) => ids.includes(item.id)) : ITEMS,
        nextCursor: null,
      });
    }
    if (id === 'serials.stickerOptions') return Promise.resolve({ stickers: [] });
    if (id === 'serials.saveBatch') {
      const rows = input.rows as { clientId: string; serial: string }[];
      saved.push({ rows });
      return Promise.resolve({
        results: rows.map((row) => ({
          clientId: row.clientId,
          result: 'created',
          message: '',
          id: `sid-${row.serial}`,
          serial: row.serial,
        })),
      });
    }
    if (id === 'serialReports.create') {
      reports.push(input);
      return Promise.resolve({
        id: 'r1',
        number: 'LP-001',
        activeUnitCount: 1,
        units: [{ serialId: 'sid-S2' }],
      });
    }
    if (id === 'serials.lookupMany') return Promise.resolve({ found: [] });
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
  me = {
    email: 'a@gmail.com',
    name: 'Budi',
    isSuperAdmin: false,
    sharedAccount: false,
    canManageSerialSettings: false,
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
    businessUnits: [],
    locations: [],
  };
});

afterEach(() => {
  vi.restoreAllMocks();
  apiMock.mockReset();
});

function renderPage(mode: 'new' | 'recheck' = 'new') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <RecordPage />
    </QueryClientProvider>,
  );
  // Serial yang sudah tercatat hanya diizinkan di mode Cek Ulang; bawaan form tetap Catat Baru.
  if (mode === 'recheck') {
    fireEvent.click(screen.getByRole('radio', { name: /^Cek Ulang/ }));
  }
  return view;
}

const scanField = () => screen.getByLabelText('Scan atau tempel serial (satu per baris)');

async function typeSerial(text: string) {
  await userEvent.click(scanField());
  await userEvent.paste(text);
  await userEvent.keyboard('{Enter}');
}

async function pickFormDefaults() {
  await pickLink(screen, 'Tipe', 'Zyra Berform');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)');
  await waitFor(() => expect(scanField()).toBeEnabled());
}

const next = () => screen.getByRole('button', { name: /^(Lanjut|Tambahkan ke draft)$/ });

/** Mengisi dialog Form QC sampai ditambahkan ke draft (foto opsional dan stiker dilewati). */
async function completeForm(verdict: 'Lolos' | 'Tidak lolos', failNote = '') {
  const dialog = await screen.findByRole('dialog');
  await userEvent.type(within(dialog).getByLabelText(/Kondisi fisik/), 'baik');
  await userEvent.click(next()); // Verifikasi
  if (verdict === 'Tidak lolos') {
    await userEvent.click(screen.getByRole('button', { name: 'Tidak lolos' }));
    await userEvent.type(screen.getByLabelText(/Catatan tidak lolos/), failNote);
  }
  await userEvent.click(screen.getByRole('button', { name: 'Tambahkan ke draft' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

async function clickSave(namePattern: RegExp) {
  await userEvent.click(await screen.findByRole('button', { name: namePattern }));
  const dialog = await screen.findByRole('alertdialog');
  await userEvent.click(
    within(dialog).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
  );
}

test('Tipe berform: serial yang diketik membuka dialog Form QC (bukan dialog wajib foto); hasilnya masuk draft dan kolom Form QC', async () => {
  renderPage();
  await pickFormDefaults();
  await typeSerial('s1');
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('Catat Serial Number · S1');
  expect(dialog).toHaveTextContent('QC Router v3');
  // Baris belum ada sebelum "Tambahkan ke draft".
  expect(screen.queryByRole('textbox', { name: 'Serial S1' })).not.toBeInTheDocument();
  await completeForm('Lolos');
  expect(await screen.findByRole('textbox', { name: 'Serial S1' })).toBeInTheDocument();
  expect(screen.getByRole('columnheader', { name: 'Form QC' })).toBeInTheDocument();
  expect(screen.getByText('QC Router v3')).toBeInTheDocument();
  expect(screen.getAllByText('Lolos').length).toBeGreaterThan(0);
  await waitFor(() => expect(loadDraft('a@gmail.com')[0]?.qcForm?.verdict).toBe('pass'));
});

test('Simpan mengirim qcForm (tanpa keterangan tampilan) dan Lolos tidak memicu dialog laporan', async () => {
  renderPage();
  await pickFormDefaults();
  await typeSerial('s1');
  await completeForm('Lolos');
  await clickSave(/^Simpan 1 serial/);
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]?.rows[0]).toMatchObject({
    serial: 'S1',
    itemId: 'i7',
    qcForm: { versionId: 'v3', answers: { a: 'baik' }, verdict: 'pass', failNote: '' },
  });
  expect(saved[0]?.rows[0]?.qcForm).not.toHaveProperty('formName');
  await waitFor(() => expect(screen.getByText(/Dibuat 1/)).toBeInTheDocument());
  expect(screen.queryByText(/Buat laporan rusak/)).not.toBeInTheDocument();
});

test('Tidak lolos: dialog laporan wajib muncul SEBELUM kirim (tanpa Lewati); unit Tidak lolos dikirim via serialReports.create (kind=new + qcForm) dan unit Lolos via saveBatch', async () => {
  renderPage();
  await pickFormDefaults();
  await typeSerial('s1');
  await completeForm('Lolos');
  await typeSerial('s2');
  await completeForm('Tidak lolos', 'Port LAN 3 mati');
  expect(screen.getByRole('table').textContent).toContain('Tidak lolos');
  await clickSave(/^Simpan 2 serial/);
  const report = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
  // Dialog muncul SEBELUM ada panggilan simpan ke server.
  expect(saved).toHaveLength(0);
  expect(reports).toHaveLength(0);
  // Tanpa tombol Lewati; hanya Batal dan Buat laporan & simpan.
  expect(within(report).queryByRole('button', { name: /Lewati/i })).toBeNull();
  expect(within(report).getByRole('button', { name: 'Batal' })).toBeInTheDocument();
  // Hanya unit Tidak lolos yang tampil.
  expect(within(report).getByText('S2')).toBeInTheDocument();
  expect(within(report).queryByText('S1')).not.toBeInTheDocument();
  expect(within(report).getByText('Port LAN 3 mati')).toBeInTheDocument();
  const submit = within(report).getByRole('button', { name: 'Buat laporan & simpan' });
  expect(submit).toBeDisabled();
  await userEvent.type(within(report).getByLabelText(/Catatan laporan/), 'Unit dari batch 11 Des');
  expect(submit).toBeEnabled();
  await userEvent.click(submit);
  await waitFor(() => expect(reports).toHaveLength(1));
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(reports[0]).toMatchObject({
    buId: 'b1',
    note: 'Unit dari batch 11 Des',
    photoIds: [],
    units: [
      {
        kind: 'new',
        serial: 'S2',
        itemId: 'i7',
        locationId: 'l1',
        unitNote: 'Port LAN 3 mati',
        unitPhotoIds: [],
        qcForm: {
          versionId: 'v3',
          answers: { a: 'baik' },
          verdict: 'fail',
          failNote: 'Port LAN 3 mati',
        },
      },
    ],
  });
  const sentUnits = (reports[0]?.units ?? []) as { clientId?: string }[];
  expect(sentUnits[0]?.clientId).toBeTruthy();
  // `saveBatch` hanya mengirim baris Lolos (S1), bukan S2.
  expect(saved[0]?.rows).toHaveLength(1);
  expect(saved[0]?.rows[0]).toMatchObject({ serial: 'S1' });
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await waitFor(() => expect(screen.getByText(/Dibuat 2/)).toBeInTheDocument());
});

test('Batal dialog laporan wajib: tidak ada yang dikirim sama sekali dan seluruh draft tetap utuh dengan clientId stabil', async () => {
  renderPage();
  await pickFormDefaults();
  await typeSerial('s1');
  await completeForm('Lolos');
  await typeSerial('s2');
  await completeForm('Tidak lolos', 'Layar retak');
  await waitFor(() => expect(loadDraft('a@gmail.com')).toHaveLength(2));
  const beforeClientIds = loadDraft('a@gmail.com').map((r) => r.clientId);

  await clickSave(/^Simpan 2 serial/);
  const report = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
  await userEvent.click(within(report).getByRole('button', { name: 'Batal' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  // Tidak ada kiriman ke server dan tidak ada warning "belum dilaporkan".
  expect(saved).toHaveLength(0);
  expect(reports).toHaveLength(0);
  expect(toastMock.warning).not.toHaveBeenCalled();
  // Kedua baris masih utuh di tabel dan clientId tetap stabil.
  expect(screen.getByRole('textbox', { name: 'Serial S1' })).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'Serial S2' })).toBeInTheDocument();
  expect(loadDraft('a@gmail.com').map((r) => r.clientId)).toEqual(beforeClientIds);
});

test('Gagal kirim laporan rusak (penolakan server): batch dihentikan sebelum saveBatch, draft utuh, coba lagi membuka dialog dengan catatan lama dan clientId sama', async () => {
  let reportAttempt = 0;
  const baseImpl = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serialReports.create') {
      reports.push(input);
      reportAttempt += 1;
      if (reportAttempt === 1) {
        return Promise.reject(new ApiError('VALIDATION', 'Tanggal laporan tidak valid', '-'));
      }
      return Promise.resolve({
        id: 'r1',
        number: 'LP-001',
        activeUnitCount: 1,
        units: [{ serialId: 'sid-S2' }],
      });
    }
    return baseImpl ? baseImpl(id, input) : Promise.reject(new Error(`api tak dikenal: ${id}`));
  });

  renderPage();
  await pickFormDefaults();
  await typeSerial('s1');
  await completeForm('Lolos');
  await typeSerial('s2');
  await completeForm('Tidak lolos', 'Layar retak');

  // Percobaan pertama ditolak server -> saveBatch tidak dipanggil, draft tetap utuh.
  await clickSave(/^Simpan 2 serial/);
  const report1 = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
  await userEvent.type(within(report1).getByLabelText(/Catatan laporan/), 'Batch pagi');
  await userEvent.click(within(report1).getByRole('button', { name: 'Buat laporan & simpan' }));
  await waitFor(() => expect(screen.getByText(/Penyimpanan terhenti/)).toBeInTheDocument());
  expect(reports).toHaveLength(1);
  expect(saved).toHaveLength(0);

  // Coba lagi: catatan sebelumnya terbawa dan clientId laporan tetap sama (idempoten).
  await clickSave(/^Coba lagi$/);
  const report2 = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
  expect(within(report2).getByLabelText(/Catatan laporan/)).toHaveValue('Batch pagi');
  await userEvent.click(within(report2).getByRole('button', { name: 'Buat laporan & simpan' }));
  await waitFor(() => expect(reports).toHaveLength(2));
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(reports[1]?.clientId).toBe(reports[0]?.clientId);
});

test.each([
  ['', false, false],
  [' sesudah Detail → Terapkan tanpa perubahan', true, false],
  [' sesudah serial diganti lalu dikembalikan', false, true],
])(
  'W6: jaringan putus SETELAH server menulis laporan%s — Coba lagi mengirim ulang chunk dengan clientId sama sebelum lookupMany sehingga baris tidak menyangkut',
  async (_name, reopen, retype) => {
    let committedOnServer = false;
    let reportAttempt = 0;
    const baseImpl = apiMock.getMockImplementation();
    apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
      if (id === 'serials.lookupMany') {
        const serials = (input.serials as string[]) ?? [];
        // Begitu server sudah menulis laporan, lookupMany melaporkan S2 sudah punya laporan aktif!
        if (committedOnServer && serials.includes('S2')) {
          return Promise.resolve({
            found: [
              {
                serial: 'S2',
                id: 'sid-S2',
                itemId: 'i7',
                itemLabel: 'Zyra Berform',
                buId: 'b1',
                buCode: 'BU1',
                status: 'reported',
                hasOpenCase: true,
                proofRequired: false,
                proofMin: 1,
                recheckBuIds: ['b1'],
                qcForm: FORM,
              },
            ],
          });
        }
        return Promise.resolve({ found: [] });
      }
      if (id === 'serialReports.create') {
        reports.push(input);
        reportAttempt += 1;
        if (reportAttempt === 1) {
          // Server berhasil commit tetapi respons hilang (jaringan putus).
          committedOnServer = true;
          return Promise.reject(new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-'));
        }
        // Server idempoten: clientId sama mengembalikan laporan yang sudah dibuat.
        expect(input.clientId).toBe(reports[0]?.clientId);
        return Promise.resolve({
          id: 'r1',
          number: 'LP-001',
          activeUnitCount: 1,
          units: [{ serialId: 'sid-S2' }],
        });
      }
      return baseImpl ? baseImpl(id, input) : Promise.reject(new Error(`api tak dikenal: ${id}`));
    });

    renderPage();
    await pickFormDefaults();
    await typeSerial('s1');
    await completeForm('Lolos');
    await typeSerial('s2');
    await completeForm('Tidak lolos', 'Layar retak');

    await clickSave(/^Simpan 2 serial/);
    const report1 = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
    await userEvent.type(within(report1).getByLabelText(/Catatan laporan/), 'Batch pagi');
    await userEvent.click(within(report1).getByRole('button', { name: 'Buat laporan & simpan' }));
    await waitFor(() => expect(screen.getByText(/Penyimpanan terhenti/)).toBeInTheDocument());
    expect(reports).toHaveLength(1);
    expect(saved).toHaveLength(0);

    // Coba lagi: chunk S2 dikirim ulang dulu dengan clientId sama (tanpa terblokir lookupMany laporan aktif),
    // lalu S1 lanjut konfirmasi dan tersimpan lewat saveBatch.
    if (reopen) {
      await userEvent.click(screen.getByRole('button', { name: 'Detail S2' }));
      const detail = await screen.findByRole('dialog', { name: /S2/ });
      await userEvent.click(within(detail).getByRole('button', { name: 'Terapkan' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      // Terapkan tidak boleh MEMBUAT penanda: baris laporan menggantung hanya punya `sentKey`.
      window.dispatchEvent(new Event('pagehide'));
      expect(loadDraft('a@gmail.com')[1]?.sentKey).toBeDefined();
      expect(loadDraft('a@gmail.com')[1]).not.toHaveProperty('attempted');
    }
    if (retype) {
      for (const serial of ['S3', 'S2']) {
        const field = screen.getAllByRole('textbox', { name: /^Serial / })[1] as HTMLElement;
        await userEvent.clear(field);
        await userEvent.type(field, `${serial}{Enter}`);
      }
    }
    await userEvent.click(
      await screen.findByRole('button', { name: /^(Coba lagi|Simpan 2 serial)$/ }),
    );
    await waitFor(() => expect(reports).toHaveLength(2));
    expect(reports[1]?.clientId).toBe(reports[0]?.clientId);
    const confirmS1 = await screen.findByRole('alertdialog');
    await userEvent.click(
      within(confirmS1).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
    );
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]?.rows).toHaveLength(1);
    expect(saved[0]?.rows[0]).toMatchObject({ serial: 'S1' });
    await waitFor(() => expect(screen.getByText(/Dibuat 2/)).toBeInTheDocument());
    expect(screen.getByText(/Belum ada serial/)).toBeInTheDocument();
    await waitFor(() => expect(loadDraft('a@gmail.com')).toHaveLength(0));
  },
);

test('W1: baris Cek ulang (existing) ber-verdict Tidak lolos ikut dialog laporan wajib dan dikirim sebagai kind=existing bersama qcForm, bukan lewat saveBatch', async () => {
  const baseImpl = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serials.lookupMany') {
      const serials = (input.serials as string[]) ?? [];
      if (serials.includes('EX1')) {
        return Promise.resolve({
          found: [
            {
              serial: 'EX1',
              id: 'ser-ex1',
              itemId: 'i7',
              itemLabel: 'Zyra Berform',
              buId: 'b1',
              buCode: 'BU1',
              status: 'good',
              hasOpenCase: false,
              proofRequired: false,
              proofMin: 1,
              recheckBuIds: ['b1'],
              qcForm: FORM,
            },
          ],
        });
      }
      return Promise.resolve({ found: [] });
    }
    return baseImpl ? baseImpl(id, input) : Promise.reject(new Error(`api tak dikenal: ${id}`));
  });

  renderPage('recheck');
  await pickFormDefaults();
  await typeSerial('EX1');
  await completeForm('Tidak lolos', 'Wi-Fi mati saat cek ulang');
  expect(await screen.findByText('Cek ulang')).toBeInTheDocument();

  // Konfirmasi simpan menyebut hitungan Tidak lolos = 1.
  await userEvent.click(await screen.findByRole('button', { name: /^Simpan 1 serial/ }));
  const confirm = await screen.findByRole('alertdialog');
  expect(confirm).toHaveTextContent('1 (wajib dibuatkan laporan rusak sebelum disimpan)');
  await userEvent.click(
    within(confirm).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
  );

  // Dialog laporan wajib muncul untuk unit cek ulang tanpa tombol Lewati.
  const report = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
  expect(within(report).queryByRole('button', { name: /Lewati/i })).toBeNull();
  expect(within(report).getByText('EX1')).toBeInTheDocument();
  expect(within(report).getByText('Cek ulang')).toBeInTheDocument();
  await userEvent.type(within(report).getByLabelText(/Catatan laporan/), 'Gagal saat cek ulang');
  await userEvent.click(within(report).getByRole('button', { name: 'Buat laporan & simpan' }));

  await waitFor(() => expect(reports).toHaveLength(1));
  expect(saved).toHaveLength(0);
  expect(reports[0]).toMatchObject({
    buId: 'b1',
    note: 'Gagal saat cek ulang',
    units: [
      {
        kind: 'existing',
        serialId: 'ser-ex1',
        serial: 'EX1',
        unitNote: 'Wi-Fi mati saat cek ulang',
        unitPhotoIds: [],
        qcForm: {
          versionId: 'v3',
          answers: { a: 'baik' },
          verdict: 'fail',
          failNote: 'Wi-Fi mati saat cek ulang',
        },
      },
    ],
  });
  await waitFor(() => expect(screen.getByText(/1 dicek ulang/)).toBeInTheDocument());
  expect(screen.getByText(/Belum ada serial/)).toBeInTheDocument();
  await waitFor(() => expect(loadDraft('a@gmail.com')).toHaveLength(0));
});

test('Ubah baris: mengubah isian dan hasil form; Tipe tanpa form tidak punya bagian Form QC', async () => {
  renderPage();
  await pickFormDefaults();
  await typeSerial('s1');
  await completeForm('Lolos');
  await userEvent.click(await screen.findByRole('button', { name: 'Detail S1' }));
  const edit = await screen.findByRole('dialog', { name: /Ubah baris S1/ });
  expect(within(edit).getByText('Form QC: QC Router v3')).toBeInTheDocument();
  await userEvent.click(within(edit).getByRole('button', { name: 'Ubah isian' }));
  const qc = (await screen.findAllByRole('dialog')).find((el) =>
    el.textContent?.includes('Catat Serial Number'),
  ) as HTMLElement;
  const field = within(qc).getByLabelText(/Kondisi fisik/);
  await userEvent.clear(field);
  await userEvent.type(field, 'retak');
  await userEvent.click(within(qc).getByRole('button', { name: 'Lanjut' }));
  await userEvent.click(within(qc).getByRole('button', { name: 'Tidak lolos' }));
  await userEvent.type(within(qc).getByLabelText(/Catatan tidak lolos/), 'Casing retak');
  await userEvent.click(within(qc).getByRole('button', { name: 'Simpan isian' }));
  await userEvent.click(within(edit).getByRole('button', { name: 'Terapkan' }));
  await waitFor(() =>
    expect(loadDraft('a@gmail.com')[0]?.qcForm).toMatchObject({
      answers: { a: 'retak' },
      verdict: 'fail',
      failNote: 'Casing retak',
    }),
  );
});

test('G14(d): gangguan jaringan sesaat saat fetchProofMins tidak memblokir definisi form secara permanen; klik baris mencoba ulang', async () => {
  // Draft lama berisi baris pada Tipe berform (`i7`) sebelum `itemOptions` dimuat.
  localStorage.setItem(
    'qc.serial.draft:a@gmail.com',
    JSON.stringify([
      {
        clientId: 'cid-retry-1',
        serial: 'RETRY01',
        itemId: 'i7',
        itemLabel: 'Zyra Berform',
        buId: 'b1',
        buLabel: 'BU1',
        testDate: '2026-12-18',
        locationId: 'l1',
        locationLabel: 'Jakarta',
        sample: false,
        note: '',
        capturedAt: '2026-12-18T00:00:00.000Z',
        source: 'countrylock',
        stickers: [],
        proofPhotos: [],
        selected: false,
      },
    ]),
  );

  let failFirstItemLookup = true;
  let itemByIdCalls = 0;
  const baseImpl = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serials.itemOptions' && Array.isArray(input.itemIds)) {
      itemByIdCalls += 1;
      if (failFirstItemLookup) {
        failFirstItemLookup = false;
        return Promise.reject(new Error('Gangguan jaringan sesaat'));
      }
    }
    return baseImpl ? baseImpl(id, input) : Promise.reject(new Error(`api tak dikenal: ${id}`));
  });

  renderPage();
  const detailBtn = await screen.findByRole('button', { name: 'Detail RETRY01' });
  await waitFor(() => expect(itemByIdCalls).toBe(1));

  // Percobaan awal gagal -> klik baris harus mencoba memuat ulang definisi form ke itemQcForms halaman
  // sehingga badge "Form belum diisi" tampil dan tombol Simpan ditahan.
  await userEvent.click(detailBtn);
  await waitFor(() => expect(itemByIdCalls).toBeGreaterThanOrEqual(2));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('QC Router v3');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(await screen.findByText('Form belum diisi')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Simpan 1 serial/ })).toBeDisabled();
});

test('F3: baris Cek ulang Tidak lolos mengirim locationId, stickerIds, dan note ke serialReports.create serta tidak memindahkan BU', async () => {
  const baseImpl = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serials.locationOptions') {
      return Promise.resolve({
        locations: [
          { id: 'l1', code: 'JKT', name: 'Jakarta' },
          { id: 'l2', code: 'SBY', name: 'Surabaya' },
        ],
      });
    }
    if (id === 'serials.buOptions') {
      return Promise.resolve({
        businessUnits: [
          { id: 'b1', code: 'BU1', name: 'Alfa', status: 'active' },
          { id: 'b2', code: 'BU2', name: 'Beta', status: 'active' },
        ],
      });
    }
    if (id === 'serials.stickerOptions') {
      return Promise.resolve({
        stickers: [{ id: 'st1', name: 'Segel A', defaultQty: 1, stock: 5, status: 'active' }],
      });
    }
    if (id === 'serials.lookupMany') {
      const serials = (input.serials as string[]) ?? [];
      if (serials.includes('EX-F3')) {
        return Promise.resolve({
          found: [
            {
              serial: 'EX-F3',
              id: 'ser-f3',
              itemId: 'i7',
              itemLabel: 'Zyra Berform',
              buId: 'b1',
              buCode: 'BU1',
              buName: 'Alfa',
              status: 'good',
              hasOpenCase: false,
              proofRequired: false,
              proofMin: 1,
              recheckBuIds: ['b1', 'b2'],
              qcForm: FORM,
            },
          ],
        });
      }
      return Promise.resolve({ found: [] });
    }
    return baseImpl ? baseImpl(id, input) : Promise.reject(new Error(`api tak dikenal: ${id}`));
  });

  // Draf sudah memuat baris Cek ulang Tidak lolos dengan lokasi l2, stiker st1, catatan, dan BU pilihan b2 (harus diabaikan).
  localStorage.setItem(
    'qc.serial.draft:a@gmail.com',
    JSON.stringify([
      {
        clientId: 'cid-ex-f3',
        serial: 'EX-F3',
        itemId: 'i7',
        itemLabel: 'Zyra Berform',
        buId: 'b2',
        buLabel: 'BU2 - Beta',
        testDate: '2026-12-15',
        locationId: 'l2',
        locationLabel: 'Surabaya (SBY)',
        sample: false,
        note: 'Cek ulang di meja 2',
        capturedAt: '2026-12-18T00:00:00.000Z',
        source: 'manual',
        mode: 'recheck',
        stickers: [{ stickerId: 'st1', name: 'Segel A', qty: 1 }],
        proofPhotos: [],
        qcForm: {
          formId: 'f1',
          versionId: 'v3',
          version: 3,
          formName: 'QC Router',
          answers: { a: 'retak' },
          verdict: 'fail',
          failNote: 'Port rusak',
        },
        existing: {
          id: 'ser-f3',
          itemId: 'i7',
          itemLabel: 'Zyra Berform',
          buId: 'b1',
          buCode: 'BU1',
          buName: 'Alfa',
          status: 'good',
          hasOpenCase: false,
          recheckBuIds: ['b1', 'b2'],
          proofMin: 0,
        },
        selected: false,
      },
    ]),
  );

  renderPage('recheck');
  await screen.findByText('Cek ulang');

  // Buka Detail baris: BU terkunci di BU saat ini (BU1 - Alfa), tidak menawarkan pindah BU saat Tidak lolos.
  await userEvent.click(screen.getByRole('button', { name: 'Detail EX-F3' }));
  const edit = await screen.findByRole('dialog', { name: /Ubah baris EX-F3/ });
  expect(within(edit).getByLabelText('Business Unit baris')).toHaveValue('BU1 - Alfa');
  expect(within(edit).getByLabelText('Business Unit baris')).toHaveAttribute('readonly');
  expect(within(edit).getByText(/Pindah BU hanya berlaku untuk hasil Lolos/)).toBeInTheDocument();
  await userEvent.click(within(edit).getByRole('button', { name: 'Batal' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  // Simpan: konfirmasi menampilkan BU saat ini (bukan BU2 - Beta), dan dialog laporan menyebut pindah BU diabaikan.
  await userEvent.click(screen.getByRole('button', { name: /^Simpan 1 serial/ }));
  const confirm = await screen.findByRole('alertdialog');
  expect(confirm).toHaveTextContent('BU1 - Alfa');
  expect(confirm).not.toHaveTextContent('BU2 - Beta');
  await userEvent.click(
    within(confirm).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
  );

  const report = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
  expect(within(report).getByText(/Pindah BU ke BU2 - Beta diabaikan/)).toBeInTheDocument();
  await userEvent.type(within(report).getByLabelText(/Catatan laporan/), 'Gagal cek ulang');
  await userEvent.click(within(report).getByRole('button', { name: 'Buat laporan & simpan' }));

  await waitFor(() => expect(reports).toHaveLength(1));
  expect(reports[0]).toMatchObject({
    buId: 'b1',
    units: [
      {
        kind: 'existing',
        serialId: 'ser-f3',
        serial: 'EX-F3',
        testDate: '2026-12-15',
        locationId: 'l2',
        stickerIds: ['st1'],
        note: 'Cek ulang di meja 2',
      },
    ],
  });
});

test('F4: galat tak pasti lalu serial baris diganti -> Simpan memakai clientId laporan BARU dan baris tidak dibuang sebagai sukses palsu', async () => {
  let attempt = 0;
  const baseImpl = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serialReports.create') {
      reports.push(input);
      attempt += 1;
      if (attempt === 1) {
        return Promise.reject(new ApiError('UNAVAILABLE', 'Koneksi terputus', '-'));
      }
      // Server menolak jika clientId lama dipakai untuk serial berbeda.
      if (input.clientId === reports[0]?.clientId) {
        return Promise.reject(new ApiError('CONFLICT', 'Permintaan ini sudah dipakai', '-'));
      }
      return Promise.resolve({
        id: 'r2',
        number: 'LP-002',
        activeUnitCount: 1,
        units: [{ serialId: 'sid-S2-BARU' }],
      });
    }
    return baseImpl ? baseImpl(id, input) : Promise.reject(new Error(`api tak dikenal: ${id}`));
  });

  renderPage();
  await pickFormDefaults();
  await typeSerial('S2-LAMA');
  await completeForm('Tidak lolos', 'Layar retak');

  await clickSave(/^Simpan 1 serial/);
  const report1 = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
  await userEvent.type(within(report1).getByLabelText(/Catatan laporan/), 'Batch F4');
  await userEvent.click(within(report1).getByRole('button', { name: 'Buat laporan & simpan' }));
  await waitFor(() => expect(screen.getByText(/Penyimpanan terhenti/)).toBeInTheDocument());
  expect(reports).toHaveLength(1);

  // Ganti serial pada baris yang gagal tak pasti.
  const serialInput = screen.getByRole('textbox', { name: 'Serial S2-LAMA' });
  await userEvent.clear(serialInput);
  await userEvent.type(serialInput, 'S2-BARU');
  serialInput.blur();
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Serial S2-BARU' })).toBeInTheDocument(),
  );

  // Simpan lagi: harus lewat konfirmasi + dialog laporan (bukan replay payload lama) dan memakai clientId BARU.
  await clickSave(/^Simpan 1 serial/);
  const report2 = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
  await userEvent.click(within(report2).getByRole('button', { name: 'Buat laporan & simpan' }));
  await waitFor(() => expect(reports).toHaveLength(2));
  expect(reports[1]?.clientId).not.toBe(reports[0]?.clientId);
  expect((reports[1]?.units as { serial: string }[] | undefined)?.[0]?.serial).toBe('S2-BARU');
  await waitFor(() => expect(screen.getByText(/Dibuat 1/)).toBeInTheDocument());
});

test('F5: galat tak pasti lalu tambah foto ke baris lewat proofUploads.onAdd -> tidak me-replay payload usang dan mengirim foto baru dengan clientId baru', async () => {
  let attempt = 0;
  const baseImpl = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serialProofs.upload') {
      return Promise.resolve({
        id: 'pf-baru-1',
        state: 'draft',
        mime: 'image/webp',
        size: 100,
        width: 10,
        height: 10,
        filename: 'bukti.webp',
        error: null,
      });
    }
    if (id === 'serialReports.create') {
      reports.push(input);
      attempt += 1;
      if (attempt === 1) {
        return Promise.reject(new ApiError('UNAVAILABLE', 'Koneksi terputus', '-'));
      }
      return Promise.resolve({
        id: 'r-f5',
        number: 'LP-005',
        activeUnitCount: 1,
        units: [{ serialId: 'sid-S5' }],
      });
    }
    return baseImpl ? baseImpl(id, input) : Promise.reject(new Error(`api tak dikenal: ${id}`));
  });

  renderPage();
  await pickFormDefaults();
  await typeSerial('S5');
  await completeForm('Tidak lolos', 'Casing penyok');

  await clickSave(/^Simpan 1 serial/);
  const report1 = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
  await userEvent.type(within(report1).getByLabelText(/Catatan laporan/), 'Batch F5');
  await userEvent.click(within(report1).getByRole('button', { name: 'Buat laporan & simpan' }));
  await waitFor(() => expect(screen.getByText(/Penyimpanan terhenti/)).toBeInTheDocument());
  expect(reports).toHaveLength(1);
  expect(
    (reports[0]?.units as { proofPhotoIds?: string[] }[] | undefined)?.[0]?.proofPhotoIds,
  ).toBeUndefined();

  // Tambah foto bukti langsung pada baris di tabel (jalur proofUploads.onAdd).
  await userEvent.click(screen.getByRole('button', { name: 'Foto (0), S5' }));
  const photoDialog = await screen.findByRole('alertdialog', { name: 'Foto bukti' });
  const fileInput = photoDialog.querySelector('input[type="file"]') as HTMLInputElement;
  expect(fileInput).not.toBeNull();
  fireEvent.change(fileInput, {
    target: { files: [new File([new Uint8Array([1, 2, 3])], 'bukti.jpg', { type: 'image/jpeg' })] },
  });
  await userEvent.click(within(photoDialog).getByRole('button', { name: /Tambahkan \(1\)/ }));
  await waitFor(() => expect(loadDraft('a@gmail.com')[0]?.proofPhotos).toHaveLength(1));

  // Simpan ulang: tidak boleh me-replay payload usang tanpa foto; harus kirim payload segar berisi pf-baru-1 dan clientId baru.
  await clickSave(/^Simpan 1 serial/);
  const report2 = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
  await userEvent.click(within(report2).getByRole('button', { name: 'Buat laporan & simpan' }));
  await waitFor(() => expect(reports).toHaveLength(2));
  expect(reports[1]?.clientId).not.toBe(reports[0]?.clientId);
  expect(
    (reports[1]?.units as { proofPhotoIds?: string[] }[] | undefined)?.[0]?.proofPhotoIds,
  ).toEqual(['pf-baru-1']);
});

test('F6: cek ulang Tidak lolos pada BU yang tak bisa ditulis ditandai per baris tanpa menahan baris sah lain, dan galat FORBIDDEN satu chunk tidak menggagalkan baris sah lain', async () => {
  me = {
    ...me,
    businessUnits: [
      {
        id: 'b2',
        code: 'B',
        name: 'Beta',
        status: 'active',
        permissions: {
          item: 'none',
          serial: 'edit',
          serialservice: 'none',
          serialwh: 'none',
          arrival: 'none',
        },
      },
    ],
  };

  const baseImpl = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serials.lookupMany') {
      const serials = (input.serials as string[]) ?? [];
      if (serials.includes('EX-BU-A')) {
        return Promise.resolve({
          found: [
            {
              serial: 'EX-BU-A',
              id: 'ser-bu-a',
              itemId: 'i7',
              itemLabel: 'Zyra Berform',
              buId: 'b1',
              buCode: 'A',
              buName: 'Alfa',
              status: 'good',
              hasOpenCase: false,
              proofRequired: false,
              proofMin: 1,
              recheckBuIds: ['b2'],
              qcForm: FORM,
            },
          ],
        });
      }
      return Promise.resolve({ found: [] });
    }
    return baseImpl ? baseImpl(id, input) : Promise.reject(new Error(`api tak dikenal: ${id}`));
  });

  localStorage.setItem(
    'qc.serial.draft:a@gmail.com',
    JSON.stringify([
      {
        clientId: 'cid-unwritable',
        serial: 'EX-BU-A',
        itemId: 'i7',
        itemLabel: 'Zyra Berform',
        buId: 'b2',
        buLabel: 'B - Beta',
        testDate: '2026-12-18',
        locationId: 'l1',
        locationLabel: 'Jakarta (JKT)',
        sample: false,
        note: '',
        capturedAt: '2026-12-18T00:00:00.000Z',
        source: 'manual',
        mode: 'recheck',
        stickers: [],
        proofPhotos: [],
        qcForm: {
          formId: 'f1',
          versionId: 'v3',
          version: 3,
          formName: 'QC Router',
          answers: { a: 'rusak' },
          verdict: 'fail',
          failNote: 'Port rusak',
        },
        existing: {
          id: 'ser-bu-a',
          itemId: 'i7',
          itemLabel: 'Zyra Berform',
          buId: 'b1',
          buCode: 'A',
          buName: 'Alfa',
          status: 'good',
          hasOpenCase: false,
          recheckBuIds: ['b2'],
          proofMin: 0,
        },
        selected: false,
      },
      {
        clientId: 'cid-ok-b',
        serial: 'OK-BU-B',
        itemId: 'i7',
        itemLabel: 'Zyra Berform',
        buId: 'b2',
        buLabel: 'B - Beta',
        testDate: '2026-12-18',
        locationId: 'l1',
        locationLabel: 'Jakarta (JKT)',
        sample: false,
        note: '',
        capturedAt: '2026-12-18T00:00:00.000Z',
        source: 'manual',
        mode: 'recheck',
        stickers: [],
        proofPhotos: [],
        qcForm: {
          formId: 'f1',
          versionId: 'v3',
          version: 3,
          formName: 'QC Router',
          answers: { a: 'baik' },
          verdict: 'pass',
          failNote: '',
        },
        selected: false,
      },
    ]),
  );

  renderPage('recheck');
  // Pesan jelas langsung tampil di baris EX-BU-A sebelum Simpan.
  expect(
    await screen.findByText(
      /Unit ini di BU A - Alfa yang tak bisa kamu tulis, jadi hasil Tidak lolos tidak bisa dilaporkan dari sini/,
    ),
  ).toBeInTheDocument();

  // Simpan: baris EX-BU-A tidak dikirim & tetap di draft, sementara OK-BU-B berhasil disimpan!
  await clickSave(/^Simpan 2 serial/);
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(reports).toHaveLength(0);
  expect(saved[0]?.rows).toHaveLength(1);
  expect(saved[0]?.rows[0]).toMatchObject({ serial: 'OK-BU-B' });
  await waitFor(() =>
    expect(screen.getByText(/Dibuat 1, duplikat 0, gagal 1/)).toBeInTheDocument(),
  );
  expect(screen.getByRole('textbox', { name: 'Serial EX-BU-A' })).toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Serial OK-BU-B' })).not.toBeInTheDocument();
});

test('F6 (isolasi galat server): FORBIDDEN pada satu chunk laporan hanya menandai baris chunk itu dan tetap menyimpan baris Lolos', async () => {
  const baseImpl = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serialReports.create') {
      reports.push(input);
      return Promise.reject(
        new ApiError('FORBIDDEN', 'Kamu tidak punya hak Lapor Rusak pada BU ini', '-'),
      );
    }
    return baseImpl ? baseImpl(id, input) : Promise.reject(new Error(`api tak dikenal: ${id}`));
  });

  renderPage();
  await pickFormDefaults();
  await typeSerial('S-LOLOS');
  await completeForm('Lolos');
  await typeSerial('S-FORBID');
  await completeForm('Tidak lolos', 'Rusak');

  await clickSave(/^Simpan 2 serial/);
  const report = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
  await userEvent.type(within(report).getByLabelText(/Catatan laporan/), 'Coba kirim');
  await userEvent.click(within(report).getByRole('button', { name: 'Buat laporan & simpan' }));

  await waitFor(() => expect(reports).toHaveLength(1));
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]?.rows).toHaveLength(1);
  expect(saved[0]?.rows[0]).toMatchObject({ serial: 'S-LOLOS' });
  await waitFor(() =>
    expect(screen.getByText(/Dibuat 1, duplikat 0, gagal 1/)).toBeInTheDocument(),
  );
  expect(screen.getByText('Kamu tidak punya hak Lapor Rusak pada BU ini')).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'Serial S-FORBID' })).toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Serial S-LOLOS' })).not.toBeInTheDocument();
});

test('G8: kirim ulang chunk laporan tak pasti yang gagal chunk-scoped (FORBIDDEN/CONFLICT/VALIDATION units) hanya menandai baris chunk itu dan tetap menyimpan baris lain', async () => {
  let reportAttempt = 0;
  const baseImpl = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serialReports.create') {
      reports.push(input);
      reportAttempt += 1;
      if (reportAttempt === 1) {
        return Promise.reject(new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-'));
      }
      return Promise.reject(
        new ApiError('VALIDATION', 'Baris #1 (S-BAD): Foto sudah kedaluwarsa, unggah ulang', '-', {
          units: 'Baris #1 (S-BAD): Foto sudah kedaluwarsa, unggah ulang',
        }),
      );
    }
    return baseImpl ? baseImpl(id, input) : Promise.reject(new Error(`api tak dikenal: ${id}`));
  });

  renderPage();
  await pickFormDefaults();
  await typeSerial('S-GOOD');
  await completeForm('Lolos');
  await typeSerial('S-BAD');
  await completeForm('Tidak lolos', 'Rusak');

  // Percobaan 1: chunk S-BAD gagal tak pasti (UNAVAILABLE) -> masuk antrean replay, S-GOOD belum dikirim.
  await clickSave(/^Simpan 2 serial/);
  const report = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
  await userEvent.type(within(report).getByLabelText(/Catatan laporan/), 'Laporan G8');
  await userEvent.click(within(report).getByRole('button', { name: 'Buat laporan & simpan' }));
  await waitFor(() => expect(screen.getByText(/Penyimpanan terhenti/)).toBeInTheDocument());
  expect(reports).toHaveLength(1);
  expect(saved).toHaveLength(0);

  // Percobaan 2 (Coba lagi): replay S-BAD mendapat galat chunk-scoped (VALIDATION field `units`) -> hanya S-BAD ditandai gagal,
  // S-GOOD tetap lanjut konfirmasi dan tersimpan via `saveBatch` tanpa berhenti!
  await userEvent.click(await screen.findByRole('button', { name: /^Coba lagi$/ }));
  await waitFor(() => expect(reports).toHaveLength(2));
  expect(reports[1]?.clientId).toBe(reports[0]?.clientId);
  const confirmGood = await screen.findByRole('alertdialog');
  await userEvent.click(
    within(confirmGood).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
  );
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]?.rows).toHaveLength(1);
  expect(saved[0]?.rows[0]).toMatchObject({ serial: 'S-GOOD' });
  await waitFor(() =>
    expect(screen.getByText(/Dibuat 1, duplikat 0, gagal 1/)).toBeInTheDocument(),
  );
  expect(screen.getByText(/Foto sudah kedaluwarsa/)).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'Serial S-BAD' })).toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Serial S-GOOD' })).not.toBeInTheDocument();
});

test('Tipe tanpa form: Tidak lolos per baris menuntut catatan dan masuk laporan rusak (tanpa qcForm); Lolos tetap lewat saveBatch', async () => {
  renderPage();
  await pickLink(screen, 'Tipe', 'Cisco C9200');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)');
  await waitFor(() => expect(scanField()).toBeEnabled());
  await typeSerial('n1');
  await typeSerial('n2');
  const group = await screen.findByRole('group', { name: 'N2: Hasil' });
  await userEvent.click(within(group).getByRole('button', { name: 'Tidak lolos' }));
  const note = await screen.findByLabelText(/Catatan tidak lolos/);
  await userEvent.type(note, 'Layar retak');
  await userEvent.click(screen.getByRole('button', { name: 'Tandai Tidak lolos' }));
  await clickSave(/^Simpan 2 serial/);
  const report = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
  expect(saved).toHaveLength(0);
  await userEvent.type(within(report).getByLabelText(/Catatan laporan/), 'Batch uji');
  await userEvent.click(within(report).getByRole('button', { name: 'Buat laporan & simpan' }));
  await waitFor(() => expect(reports).toHaveLength(1));
  const unit = ((reports[0]?.units ?? []) as Record<string, unknown>[])[0] ?? {};
  expect(unit).toMatchObject({ kind: 'new', serial: 'N2', unitNote: 'Layar retak' });
  expect(unit.qcForm).toBeUndefined();
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]?.rows).toHaveLength(1);
  expect(saved[0]?.rows[0]).toMatchObject({ serial: 'N1' });
});

test('Catat Baru: serial yang sudah tercatat tidak membuka dialog Form QC dan tidak masuk draft', async () => {
  const baseImpl = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serials.lookupMany') {
      return Promise.resolve({
        found: [
          {
            serial: 'S9',
            id: 'sid-S9',
            itemId: 'i7',
            itemLabel: 'Zyra Berform',
            buId: 'b1',
            buCode: 'BU1',
            status: 'good',
            hasOpenCase: false,
            proofRequired: false,
            proofMin: 1,
            recheckBuIds: ['b1'],
            qcForm: FORM,
          },
        ],
      });
    }
    return baseImpl ? baseImpl(id, input) : Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
  renderPage();
  await pickFormDefaults();
  await typeSerial('s9');
  await waitFor(() =>
    expect(toastMock.error).toHaveBeenCalledWith(
      expect.stringContaining('sudah tercatat'),
      expect.anything(),
    ),
  );
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByText(/Belum ada serial/)).toBeInTheDocument();
});

function Retargetable() {
  const [rows, setRows] = useState<StagingRow[]>([]);
  const latest = useRef(rows);
  latest.current = rows;
  return (
    <>
      <button
        type="button"
        onClick={() =>
          setRows(
            latest.current.map(({ result: _r, message: _m, ...row }) => ({
              ...row,
              locationId: 'l2',
            })),
          )
        }
      >
        retarget
      </button>
      <button
        type="button"
        onClick={() =>
          setRows(
            // Jejak inject A → B → A: Item, BU, dan lokasi kembali sama, hasil Form QC tak lagi "Tidak lolos".
            latest.current.map(({ result: _r, message: _m, qcForm, ...row }) => ({
              ...row,
              ...(qcForm ? { qcForm: { ...qcForm, verdict: 'pass' as const, failNote: '' } } : {}),
            })),
          )
        }
      >
        jadi lolos
      </button>
      <RecordPage
        draft={{
          rows,
          replace: (change) => {
            latest.current = typeof change === 'function' ? change(latest.current) : change;
            setRows(latest.current);
          },
        }}
      />
    </>
  );
}

test.each([
  ['jadi lolos', 0],
  ['tanpa perubahan', 1],
])('galat tak pasti lalu %s -> laporan lama dikirim ulang %i kali', async (change, resent) => {
  let attempt = 0;
  const saved: { rows: { clientId: string }[] }[] = [];
  const baseImpl = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serialReports.create' && attempt++ === 0) {
      reports.push(input);
      return Promise.reject(new ApiError('UNAVAILABLE', 'Koneksi terputus', '-'));
    }
    if (id === 'serials.saveBatch') saved.push(input as never);
    return baseImpl ? baseImpl(id, input) : Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Retargetable />
    </QueryClientProvider>,
  );
  await pickFormDefaults();
  await typeSerial('S2-LAMA');
  await completeForm('Tidak lolos', 'Layar retak');
  await clickSave(/^Simpan 1 serial/);
  const first = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
  await userEvent.type(within(first).getByLabelText(/Catatan laporan/), 'Batch');
  await userEvent.click(within(first).getByRole('button', { name: 'Buat laporan & simpan' }));
  await waitFor(() => expect(screen.getByText(/Penyimpanan terhenti/)).toBeInTheDocument());

  if (resent === 0) {
    await userEvent.click(screen.getByRole('button', { name: change }));
    await clickSave(/^Simpan 1 serial/);
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(reports).toHaveLength(1);
    const unit = (reports[0] as { units: { clientId: string }[] }).units[0];
    expect(unit?.clientId).toBeDefined();
    expect(saved[0]?.rows[0]?.clientId).not.toBe(unit?.clientId);
  } else {
    await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
    await waitFor(() => expect(reports).toHaveLength(2));
    expect(reports[1]).toEqual(reports[0]);
  }
});

test.each([
  ['kiriman pertama', false],
  ['kiriman ulang', true],
])(
  'baris berganti selagi laporan dikirim lalu ditolak (%s): alasan ditandai milik isi lama',
  async (_name, replay) => {
    let reject: ((error: unknown) => void) | undefined;
    let attempt = 0;
    const baseImpl = apiMock.getMockImplementation();
    apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
      if (id !== 'serialReports.create') {
        return baseImpl ? baseImpl(id, input) : Promise.reject(new Error(`api tak dikenal: ${id}`));
      }
      if (replay && attempt++ === 0) {
        return Promise.reject(new ApiError('UNAVAILABLE', 'Koneksi terputus', '-'));
      }
      return new Promise((_ok, fail) => {
        reject = fail;
      });
    });
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <Retargetable />
      </QueryClientProvider>,
    );
    await pickFormDefaults();
    await typeSerial('S2-LAMA');
    await completeForm('Tidak lolos', 'Layar retak');
    await clickSave(/^Simpan 1 serial/);
    const first = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
    await userEvent.type(within(first).getByLabelText(/Catatan laporan/), 'Batch');
    await userEvent.click(within(first).getByRole('button', { name: 'Buat laporan & simpan' }));
    if (replay) {
      await waitFor(() => expect(screen.getByText(/Penyimpanan terhenti/)).toBeInTheDocument());
      await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
    }
    await waitFor(() => expect(reject).toBeDefined());
    fireEvent.click(screen.getByText('retarget'));
    await act(async () => reject?.(new ApiError('CONFLICT', 'Sudah ada laporan aktif', '-')));
    expect(
      await screen.findAllByText(
        'Baris berubah selagi dikirim. Isi lama ditolak: Sudah ada laporan aktif',
      ),
    ).not.toHaveLength(0);
  },
);

test('galat tak pasti lalu target baris diganti inject ulang -> laporan lama tidak dikirim ulang', async () => {
  let attempt = 0;
  const baseImpl = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serialReports.create' && attempt++ === 0) {
      reports.push(input);
      return Promise.reject(new ApiError('UNAVAILABLE', 'Koneksi terputus', '-'));
    }
    return baseImpl ? baseImpl(id, input) : Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Retargetable />
    </QueryClientProvider>,
  );
  await pickFormDefaults();
  await typeSerial('S2-LAMA');
  await completeForm('Tidak lolos', 'Layar retak');
  await clickSave(/^Simpan 1 serial/);
  const first = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
  await userEvent.type(within(first).getByLabelText(/Catatan laporan/), 'Batch');
  await userEvent.click(within(first).getByRole('button', { name: 'Buat laporan & simpan' }));
  await waitFor(() => expect(screen.getByText(/Penyimpanan terhenti/)).toBeInTheDocument());

  await userEvent.click(screen.getByRole('button', { name: 'retarget' }));
  await clickSave(/^Simpan 1 serial/);
  const second = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
  expect(reports).toHaveLength(1);
  await userEvent.click(within(second).getByRole('button', { name: 'Buat laporan & simpan' }));
  await waitFor(() => expect(reports).toHaveLength(2));
  expect(reports[1]?.clientId).not.toBe(reports[0]?.clientId);
});

test.each([
  ['saat kirim ulang chunk', false, 'FORBIDDEN', 'invalid'],
  ['sesudah halaman dimuat ulang', true, 'FORBIDDEN', 'invalid'],
  ['VALIDATION saat kirim ulang chunk', false, 'VALIDATION', 'error'],
  ['VALIDATION sesudah halaman dimuat ulang', true, 'VALIDATION', 'error'],
] as const)(
  'laporan ditolak pasti %s: penanda kiriman lama dibuang',
  async (_name, reload, code, result) => {
    let attempt = 0;
    const baseImpl = apiMock.getMockImplementation();
    apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
      if (id !== 'serialReports.create') return baseImpl?.(id, input);
      reports.push(input);
      attempt += 1;
      return Promise.reject(
        attempt === 1
          ? new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-')
          : new ApiError(code, 'Ditolak', '-'),
      );
    });
    const page = renderPage();
    await pickFormDefaults();
    await typeSerial('s2');
    await completeForm('Tidak lolos', 'Layar retak');
    const send = async () => {
      const report = await screen.findByRole('dialog', {
        name: 'Laporan rusak wajib untuk 1 unit',
      });
      await userEvent.type(within(report).getByLabelText(/Catatan laporan/), 'x');
      await userEvent.click(within(report).getByRole('button', { name: 'Buat laporan & simpan' }));
    };
    await clickSave(/^Simpan 1 serial/);
    await send();
    await waitFor(() => expect(loadDraft('a@gmail.com')[0]?.sentKey).toBeDefined());
    if (reload) {
      page.unmount();
      renderPage();
      await clickSave(/^(Simpan 1 serial|Coba lagi)/);
      await send();
    } else {
      await userEvent.click(await screen.findByRole('button', { name: /^Coba lagi$/ }));
    }
    await waitFor(() => expect(reports).toHaveLength(2));
    await waitFor(() => expect(loadDraft('a@gmail.com')[0]?.result).toBe(result));
    window.dispatchEvent(new Event('pagehide'));
    expect(loadDraft('a@gmail.com')[0]).not.toHaveProperty('sentKey');
    expect(loadDraft('a@gmail.com')[0]).not.toHaveProperty('attempted');
  },
);

test.each([
  ['galat tak pasti lalu isian Form QC diubah', []],
  ['galat tak pasti lalu kirim ulang ditolak FORBIDDEN', ['FORBIDDEN']],
  ['galat tak pasti lalu kirim ulang ditolak VALIDATION', ['VALIDATION']],
] as const)('%s: Simpan berikutnya mengirim isi baru', async (_name, refusals) => {
  const baseImpl = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id !== 'serialReports.create') return baseImpl?.(id, input);
    reports.push(input);
    if (reports.length === 1) {
      return Promise.reject(new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-'));
    }
    const refusal = refusals[reports.length - 2];
    if (refusal) return Promise.reject(new ApiError(refusal, 'Ditolak', '-'));
    return Promise.resolve({ id: 'r1', number: 'LP-1', activeUnitCount: 1, units: [] });
  });
  renderPage();
  await pickFormDefaults();
  await typeSerial('s2');
  await completeForm('Tidak lolos', 'Layar retak');
  const send = async (button: RegExp) => {
    await clickSave(button);
    const report = await screen.findByRole('dialog', { name: 'Laporan rusak wajib untuk 1 unit' });
    await userEvent.type(within(report).getByLabelText(/Catatan laporan/), 'x');
    await userEvent.click(within(report).getByRole('button', { name: 'Buat laporan & simpan' }));
  };
  await send(/^Simpan 1 serial/);
  await screen.findByText(/Penyimpanan terhenti/);
  if (refusals.length > 0) {
    await userEvent.click(await screen.findByRole('button', { name: /^Coba lagi$/ }));
    await waitFor(() => expect(reports).toHaveLength(2));
  }

  await userEvent.click(screen.getByRole('button', { name: 'Detail S2' }));
  const edit = await screen.findByRole('dialog', { name: /Ubah baris S2/ });
  await userEvent.click(within(edit).getByRole('button', { name: 'Ubah isian' }));
  const qc = (await screen.findAllByRole('dialog')).find((el) =>
    el.textContent?.includes('Catat Serial Number'),
  ) as HTMLElement;
  await userEvent.click(within(qc).getByRole('button', { name: 'Lanjut' }));
  const failNote = within(qc).getByLabelText(/Catatan tidak lolos/);
  await userEvent.clear(failNote);
  await userEvent.type(failNote, 'Casing penyok');
  await userEvent.click(within(qc).getByRole('button', { name: 'Simpan isian' }));
  await userEvent.click(within(edit).getByRole('button', { name: 'Terapkan' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  const before = reports.length;
  await send(/^(Simpan 1 serial|Coba lagi)/);
  await waitFor(() => expect(reports).toHaveLength(before + 1));
  expect(JSON.stringify(reports.at(-1)?.units)).toContain('Casing penyok');
  // Sesudah penolakan pasti tak ada yang tersimpan, jadi `clientId` laporan boleh dipakai ulang.
  if (refusals.length === 0) expect(reports.at(-1)?.clientId).not.toBe(reports[0]?.clientId);
});
