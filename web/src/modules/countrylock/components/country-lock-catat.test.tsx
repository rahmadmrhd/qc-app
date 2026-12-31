import type { CatalogStatus } from '@countrylock/bridge-contract';
import type { MeDto } from '@shared/contract';
import type { DesktopCatalogDto } from '@shared/desktop-catalog';
import { SERIAL_LIMITS } from '@shared/serials';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { optionsApi, testMe } from '@/modules/serial/test-support';
import { linkOptionNames, pickLink, pickSelect } from '@/test/link-field';
import { mockMatchMedia } from '@/test/match-media';
import { createFakeBridge } from '../fake-bridge';
import { waitingInject } from '../lib/inject-queue';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));
vi.mock('sonner', () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), dismiss: vi.fn(), loading: vi.fn() },
}));

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));

import { pageWithRuntime } from './test-page';

// Catat Serial Number bersama di halaman Country Lock desktop (draft SQLite, serial hasil inject terkunci).

let media: ReturnType<typeof mockMatchMedia>;

beforeEach(() => {
  localStorage.clear();
  media = mockMatchMedia(true);
  apiMock.mockImplementation(optionsApi);
  me = testMe();
});

afterEach(() => {
  media.restore();
  vi.useRealTimers();
  vi.restoreAllMocks();
  apiMock.mockReset();
});

const savedRow = (serial: string) => ({
  clientId: `cid-${serial}-00000000`,
  serial,
  itemId: 'i1',
  itemLabel: 'Cisco C9200',
  buId: 'b1',
  buLabel: 'BU1',
  testDate: '2026-11-18',
  locationId: 'l1',
  locationLabel: 'Jakarta (JKT)',
  sample: false,
  note: '',
  capturedAt: '2026-11-18T08:00:00.000Z',
  source: 'countrylock',
  stickers: null,
  proofPhotos: [],
});

// Gerbang inject G4 (Task 4, langkah 4): `createFakeRouterStatus()` BAWAAN punya `marker: 'none'` (disengaja
// oleh `router-card.test.tsx`), yang kini MEMBLOKIR Inject lewat G4. Tes di berkas ini tidak menguji perilaku
// router sama sekali, jadi marker yang masih bawaan dinaikkan ke `'in-sync'` sebelum merender (pola yang sama
// dengan `country-lock-page.test.tsx`).
function renderPage(
  bridge = createFakeBridge(),
  props: { canRecord?: boolean; signedIn?: boolean } = {},
) {
  if (bridge.routerState.router !== null && bridge.routerState.router.marker === 'none') {
    bridge.emitRouter({ router: { ...bridge.routerState.router, marker: 'in-sync' } });
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>{pageWithRuntime(bridge, props)}</QueryClientProvider>,
  );
  return bridge;
}

async function selectBrandAndFirmware() {
  await screen.findByRole('combobox', { name: 'Merk' });
  await pickSelect(screen, 'Merk', 'Mikrotik');
  await pickSelect(screen, 'Firmware', 'AC 6.x');
}

const LOCK_HINT = 'Serial dari perangkat, tidak dapat diubah';

/**
 * Ringkasan draft ("Draft Serial Number" di `DraftSummary` lama) kini isi tab "Draft Serial" panel bawah ruang
 * kerja (Task 9, `BottomPanel`/`DraftTable`) dan `hidden` secara bawaan: harus dibuka dulu sebelum tombol "Catat
 * Serial Number" atau baris draft dapat dicari lewat `getByRole`/`getByText`. Nama aksesibel tab memuat hitungan
 * TANPA spasi (mis. "Draft Serial3"), jadi dicocokkan lewat awalan.
 */
async function openDraftTab() {
  await userEvent.click(await screen.findByRole('tab', { name: /^Draft Serial/ }));
}

async function openRecordDialog() {
  await openDraftTab();
  await userEvent.click(await screen.findByRole('button', { name: 'Catat Serial Number' }));
  return screen.findByRole('dialog', { name: 'Catat Serial Number' });
}

describe('canRecord (masuk dan berizin serial: edit)', () => {
  test('halaman hanya memuat ringkasan draft; form Catat Serial Number baru terbuka di dialog dengan serial terkunci', async () => {
    const bridge = createFakeBridge();
    bridge.draftRows.push(savedRow('AB12'));
    renderPage(bridge, { canRecord: true });
    await openDraftTab();
    const summary = await screen.findByRole('region', { name: 'Draft Serial' });
    expect(within(summary).getByText('AB12')).toBeInTheDocument();
    expect(within(summary).getByText(/Belum diunggah ke Daftar Serial Number/)).toBeInTheDocument();
    // Form pencatatan tidak ada di halaman sebelum dialog dibuka.
    expect(screen.queryByRole('region', { name: 'Default' })).toBeNull();
    expect(screen.queryByLabelText('Scan atau tempel serial (satu per baris)')).toBeNull();
    const dialog = await openRecordDialog();
    expect(within(dialog).getByRole('region', { name: 'Default' })).toBeInTheDocument();
    expect(
      within(dialog).getByLabelText('Scan atau tempel serial (satu per baris)'),
    ).toBeInTheDocument();
    // Judul komponen bersama disembunyikan; hanya judul dialog yang tampil (tidak ganda).
    expect(within(dialog).getAllByRole('heading', { name: 'Catat Serial Number' })).toHaveLength(1);
    expect(
      await within(dialog).findByRole('checkbox', { name: 'Pilih baris AB12' }),
    ).toBeInTheDocument();
    expect(within(dialog).getByTitle(LOCK_HINT)).toHaveTextContent('AB12');
    expect(within(dialog).queryByRole('textbox', { name: 'Serial AB12' })).toBeNull();
  });

  test('Ubah dari ringkasan langsung membuka form baris itu; Batal menutup semuanya', async () => {
    const bridge = createFakeBridge();
    bridge.draftRows.push(savedRow('AB12'));
    renderPage(bridge, { canRecord: true });
    await openDraftTab();
    await userEvent.click(await screen.findByRole('button', { name: 'Detail AB12' }));
    const form = await screen.findByRole('dialog', { name: /Ubah baris/ });
    expect(form).toHaveTextContent('AB12');
    // Satu dialog saja: dialog Catat tidak ikut terbuka di bawahnya.
    expect(screen.getAllByRole('dialog', { hidden: true })).toHaveLength(1);
    expect(screen.queryByRole('dialog', { name: 'Catat Serial Number', hidden: true })).toBeNull();
    await userEvent.click(within(form).getByRole('button', { name: 'Batal' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  test('Hapus dari ringkasan membuang barisnya dari draft tersimpan', async () => {
    const bridge = createFakeBridge();
    bridge.draftRows.push(savedRow('AB12'), savedRow('CD34'));
    renderPage(bridge, { canRecord: true });
    await openDraftTab();
    await userEvent.click(await screen.findByRole('button', { name: 'Hapus AB12' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Hapus 1 baris' }));
    await waitFor(() =>
      expect(bridge.draftRows.map((row) => (row as { serial: string }).serial)).toEqual(['CD34']),
    );
  });

  test('inject sukses menambah baris ke ringkasan, menyimpannya ke draft, dan terkunci di dialog', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = renderPage(createFakeBridge(), { canRecord: true });
    await selectBrandAndFirmware();
    const inject = screen.getByRole('button', { name: 'Inject' });
    await waitFor(() => expect(inject).toBeEnabled());
    await userEvent.click(inject);
    await openDraftTab();
    const summary = await screen.findByRole('region', { name: 'Draft Serial' });
    expect(await within(summary).findByText('ABC123')).toBeInTheDocument();
    await waitFor(() =>
      expect(bridge.draftRows[0]).toMatchObject({ serial: 'ABC123', source: 'countrylock' }),
    );
    const dialog = await openRecordDialog();
    expect(within(dialog).getByTitle(LOCK_HINT)).toHaveTextContent('ABC123');
  });

  test('serial manual tetap bisa ditambah di dialog lewat Default + scan, dan tersimpan ke draft', async () => {
    const bridge = renderPage(createFakeBridge(), { canRecord: true });
    const dialog = await openRecordDialog();
    await within(dialog).findByRole('region', { name: 'Default' });
    await pickLink(screen, 'Tipe', 'Cisco C9200');
    await pickLink(screen, 'Lokasi', 'Jakarta (JKT)');
    const scan = within(dialog).getByLabelText('Scan atau tempel serial (satu per baris)');
    await waitFor(() => expect(scan).toBeEnabled());
    await userEvent.type(scan, 'manual1{Enter}');
    // Baris manual: kolom serialnya masih dapat diubah (bukan teks terkunci).
    expect(
      await within(dialog).findByRole('textbox', { name: 'Serial MANUAL1' }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(bridge.draftRows[0]).toMatchObject({ serial: 'MANUAL1', source: 'manual' }),
    );
  });
});

test('Simpan dari dialog: hasil inject yang belum terverifikasi terus ditunggu', async () => {
  const bridge = createFakeBridge();
  const inject = {
    outcome: 'success',
    at: new Date().toISOString(),
    model: 'RB941',
    country: '',
    firmware: 'AC',
    interface: '',
  };
  bridge.draftRows.push({ ...savedRow('AB12'), stickers: [], inject });
  apiMock.mockImplementation(async (id: string, input: unknown) => {
    if (id !== 'serials.saveBatch') return optionsApi(id as never, input as never);
    const { rows } = input as { rows: { clientId: string }[] };
    return { results: rows.map((row) => ({ clientId: row.clientId, result: 'created' })) };
  });
  renderPage(bridge, { canRecord: true });
  const dialog = await openRecordDialog();
  await userEvent.click(await within(dialog).findByRole('button', { name: /^Simpan 1 serial/ }));
  await userEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: /^(Simpan|Lanjut menyimpan)$/,
    }),
  );
  await waitFor(() => expect(waitingInject('AB12')).toEqual(inject));
});

describe('tanpa hak mencatat', () => {
  test('belum masuk: ringkasan hanya-baca dengan alasan masuk; tanpa kolom scan', async () => {
    const bridge = createFakeBridge();
    bridge.draftRows.push(savedRow('AB12'));
    renderPage(bridge, { canRecord: false, signedIn: false });
    await openDraftTab();
    const summary = await screen.findByRole('region', { name: 'Draft Serial' });
    expect(within(summary).getByText('AB12')).toBeInTheDocument();
    expect(within(summary).getByText(/Masuk dulu untuk mencatat/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Scan atau tempel serial (satu per baris)')).toBeNull();
  });

  test('sudah masuk tetapi tanpa izin: alasan menyebut izin', async () => {
    renderPage(createFakeBridge(), { canRecord: false, signedIn: true });
    await openDraftTab();
    expect(await screen.findByText(/tidak punya izin mencatat Serial Number/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Catat Serial Number' })).toBeNull();
  });
});

describe('draft yang menahan inject', () => {
  test('draft.load gagal (berkas rusak): galat tampil, Inject nonaktif, tak pernah menyimpan', async () => {
    const save = vi.fn(async () => undefined);
    const bridge = createFakeBridge({
      draft: {
        load: async () => {
          throw new Error('Draft tersimpan rusak: isinya tidak terbaca.');
        },
        save,
      },
    });
    renderPage(bridge, { canRecord: true });
    await selectBrandAndFirmware();
    expect(await screen.findByText(/Draft tersimpan rusak: isinya tidak terbaca/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Inject' })).toBeDisabled();
    expect(screen.queryByRole('region', { name: 'Default' })).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  test('draft penuh: Inject nonaktif dengan alasan yang terlihat', async () => {
    const bridge = createFakeBridge();
    for (let i = 0; i < SERIAL_LIMITS.tableRows; i++) bridge.draftRows.push(savedRow(`S${i}`));
    renderPage(bridge, { canRecord: false });
    await selectBrandAndFirmware();
    expect(await screen.findByText(/Draft penuh \(maks\. 1000 baris\)/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Inject' })).toBeDisabled();
  });
});

describe('Form QC offline di Country Lock', () => {
  const CATALOG_OK: CatalogStatus = {
    state: 'ok',
    itemCount: 1,
    syncedAt: '2026-12-18T10:00:00.000Z',
    error: null,
  };
  const CATALOG_WITH_FORM: DesktopCatalogDto = {
    version: 1,
    items: [
      {
        id: 'i-rb-form',
        brand: 'Mikrotik',
        model: 'RB-750',
        firmware: 'AC',
        aliases: [],
        qcFormId: 'form-rb',
        businessUnits: [{ id: 'b1', code: 'DEF', name: 'BU Bawaan' }],
        stickerIds: [],
        stickerPhotos: [],
      },
    ],
    businessUnits: [{ id: 'b1', code: 'DEF', name: 'BU Bawaan' }],
    locations: [{ id: 'l1', code: 'QC-A', name: 'QC A' }],
    qcForms: [
      {
        id: 'form-rb',
        name: 'Form QC RB',
        versionId: 'ver-rb-1',
        version: 1,
        fields: [
          {
            key: 'k_port',
            type: 'text',
            label: 'Tes port',
            help: '',
            required: true,
            unit: '',
            options: [],
          },
        ],
      },
    ],
    stickerTypes: [],
    stickers: [],
    files: [],
  };

  function bridgeWithFormCatalog() {
    return createFakeBridge({
      catalog: {
        get: async () => ({ catalog: CATALOG_WITH_FORM, syncedAt: CATALOG_OK.syncedAt ?? '' }),
        status: async () => CATALOG_OK,
      },
    });
  }

  test('inject pada Tipe berform masuk draft tanpa qcForm palsu', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = renderPage(bridgeWithFormCatalog(), { canRecord: true });
    await screen.findByRole('combobox', { name: 'Merk' });
    await pickSelect(screen, 'Merk', 'Mikrotik');
    await waitFor(async () => expect(await linkOptionNames(screen, 'Tipe')).toContain('RB-750'));
    await pickSelect(screen, 'Tipe', 'RB-750');
    await waitFor(async () =>
      expect(await linkOptionNames(screen, 'Lokasi')).toContain('QC-A - QC A'),
    );
    await pickLink(screen, 'Lokasi', 'QC-A - QC A');
    const inject = screen.getByRole('button', { name: 'Inject' });
    await waitFor(() => expect(inject).toBeEnabled());
    await userEvent.click(inject);
    await waitFor(() => expect(bridge.draftRows).toHaveLength(1));
    expect(bridge.draftRows[0]).toMatchObject({
      serial: 'ABC123',
      itemId: 'i-rb-form',
      source: 'countrylock',
    });
    expect((bridge.draftRows[0] as Record<string, unknown>).qcForm).toBeUndefined();
  });

  test('dialog Catat Serial di Country Lock membuka Form QC dari katalog saat offline', async () => {
    apiMock.mockImplementation(() =>
      Promise.reject(new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-')),
    );
    const bridge = renderPage(bridgeWithFormCatalog(), { canRecord: true });
    const dialog = await openRecordDialog();
    await pickLink(screen, 'Tipe', 'Mikrotik RB-750');
    // Satu-satunya lokasi di katalog (QC-A) terisi dan terkunci otomatis oleh RecordPage.
    const scan = within(dialog).getByLabelText('Scan atau tempel serial (satu per baris)');
    await waitFor(() => expect(scan).toBeEnabled());
    await userEvent.type(scan, 'SNFORM01{Enter}');

    const formDialog = await screen.findByRole('dialog', {
      name: /Catat Serial Number · SNFORM01/,
    });
    expect(within(formDialog).getByText('Form QC RB v1')).toBeInTheDocument();
    await userEvent.type(within(formDialog).getByLabelText(/Tes port/), 'Semua aktif');
    await userEvent.click(within(formDialog).getByRole('button', { name: 'Lanjut' }));
    await userEvent.click(within(formDialog).getByRole('button', { name: 'Tambahkan ke draft' }));

    await waitFor(() =>
      expect(bridge.draftRows[0]).toMatchObject({
        serial: 'SNFORM01',
        itemId: 'i-rb-form',
        qcForm: {
          versionId: 'ver-rb-1',
          version: 1,
          formName: 'Form QC RB',
          answers: { k_port: 'Semua aktif' },
          verdict: 'pass',
          failNote: '',
        },
      }),
    );
  });
});
