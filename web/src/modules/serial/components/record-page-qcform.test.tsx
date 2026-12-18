import type { MeDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { expectLinkValue, pickLink } from '@/test/link-field';
import { loadDraft } from '../lib/draft-store';

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  dismiss: vi.fn(),
  warning: vi.fn(),
}));
vi.mock('@/lib/api', () => ({ api: apiMock }));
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
    },
    businessUnits: [],
    locations: [],
  };
});

afterEach(() => {
  vi.restoreAllMocks();
  apiMock.mockReset();
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <RecordPage />
    </QueryClientProvider>,
  );
}

const scanField = () => screen.getByLabelText('Scan atau tempel serial (satu per baris)');

async function typeSerial(text: string) {
  await userEvent.click(scanField());
  await userEvent.paste(text);
  await userEvent.keyboard('{Enter}');
}

async function pickFormDefaults() {
  await pickLink(screen, 'Item', 'Zyra Berform');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)');
  await waitFor(() => expect(scanField()).toBeEnabled());
}

const next = () => screen.getByRole('button', { name: /^(Lanjut|Tambahkan ke draft)$/ });

/** Mengisi dialog Form QC sampai ditambahkan ke draft (foto opsional dan stiker dilewati). */
async function completeForm(verdict: 'Lolos' | 'Tidak lolos', failNote = '') {
  const dialog = await screen.findByRole('dialog');
  await userEvent.type(within(dialog).getByLabelText(/Kondisi fisik/), 'baik');
  await userEvent.click(next()); // Foto bukti (opsional)
  await userEvent.click(next()); // Stiker
  await userEvent.click(next()); // Hasil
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
  expect(screen.getByText('Lolos')).toBeInTheDocument();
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

test('W6: jaringan putus SETELAH server menulis laporan — Coba lagi mengirim ulang chunk dengan clientId sama sebelum lookupMany sehingga baris tidak menyangkut', async () => {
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
  await userEvent.click(await screen.findByRole('button', { name: /^Coba lagi$/ }));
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
});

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

  renderPage();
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
