import type { CatalogStatus, MultiDeviceDto } from '@countrylock/bridge-contract';
import type { ClProfile } from '@shared/countrylock-bundle';
import type { CatalogItemDto, DesktopCatalogDto } from '@shared/desktop-catalog';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { linkOptionNames, pickLink, pickSelect, selectOptionNames } from '@/test/link-field';
import { mockMatchMedia } from '@/test/match-media';
import {
  createFakeBridge,
  createFakeBundle,
  createFakeMultiDevice,
  type createFakeMultiSnapshot,
  FAKE_UBIQUITI_BRAND_ID,
  type FakeOverrides,
} from '../fake-bridge';
import { useDraftRows } from '../use-draft-rows';
import { useMulti } from '../use-multi';
import { useMultiBrand } from '../use-multi-brand';
import { AUTO_INJECT_WARNING, CountryLockPage } from './country-lock-page';
import { MultiPanel } from './multi-panel';

// Mode Multi-Device di halaman Country Lock (spek 2026-11-19 §5): form Multi, tabel perangkat, aksi massal, kredensial.

let media: ReturnType<typeof mockMatchMedia>;

// Suite berat (banyak combobox dan portal): batas tunggu bawaan 1 dtk terlalu ketat saat mesin sibuk.
configure({ asyncUtilTimeout: 5000 });

beforeEach(() => {
  localStorage.clear();
  media = mockMatchMedia(true);
});

afterEach(() => {
  media.restore();
  vi.useRealTimers();
});

const OK: CatalogStatus = {
  state: 'ok',
  itemCount: 2,
  syncedAt: '2026-11-18T10:00:00.000Z',
  error: null,
};

const baseItem = {
  aliases: [],
  businessUnits: [],
  stickerIds: [],
  stickerPhotos: [],
} satisfies Partial<CatalogItemDto>;

const DEF = { id: 'bu-def', code: 'DEF', name: 'BU Bawaan' };

const CATALOG: DesktopCatalogDto = {
  version: 1,
  items: [
    {
      ...baseItem,
      id: 'i-ubnt',
      brand: 'Ubiquiti',
      model: 'AF-5XHD',
      firmware: 'XW',
      businessUnits: [DEF],
    },
    { ...baseItem, id: 'i-mk', brand: 'Mikrotik', model: 'RB-750', firmware: 'AC' },
  ],
  businessUnits: [DEF],
  locations: [
    { id: 'loc-a', code: 'QC-A', name: 'QC A' },
    { id: 'loc-b', code: 'WH-B', name: 'Gudang B' },
  ],
  stickerTypes: [],
  stickers: [],
  files: [],
};

const SECOND_UBIQUITI = 'brand-ubiquiti-2';
const MAC1 = 'AA:BB:CC:DD:EE:01';
const MAC2 = 'AA:BB:CC:DD:EE:02';
const MAC3 = 'AA:BB:CC:DD:EE:03';
const MAC4 = 'AA:BB:CC:DD:EE:04';

function bridgeWith(overrides: FakeOverrides = {}) {
  return createFakeBridge({
    catalog: {
      get: async () => ({ catalog: CATALOG, syncedAt: OK.syncedAt ?? '' }),
      status: async () => OK,
    },
    ...overrides,
  });
}

function renderPage(bridge = bridgeWith(), props: { canRecord?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CountryLockPage bridge={bridge} {...props} />
    </QueryClientProvider>,
  );
  return bridge;
}

async function openMulti(bridge = bridgeWith(), props: { canRecord?: boolean } = {}) {
  renderPage(bridge, props);
  await userEvent.click(await screen.findByRole('button', { name: 'Multi-Device' }));
  await screen.findByRole('button', { name: 'Mulai' });
  return bridge;
}

async function fillForm() {
  await waitFor(async () => expect(await linkOptionNames(screen, 'Tipe')).toContain('AF-5XHD'));
  await pickLink(screen, 'Tipe', 'AF-5XHD');
  await waitFor(async () =>
    expect(await linkOptionNames(screen, 'Lokasi')).toContain('QC-A - QC A'),
  );
  await pickLink(screen, 'Lokasi', 'QC-A - QC A');
}

async function startMulti(bridge: ReturnType<typeof bridgeWith>) {
  await fillForm();
  await userEvent.click(screen.getByRole('button', { name: 'Mulai' }));
  await waitFor(() => expect(bridge.multiState.running).toBe(true));
  await screen.findByRole('button', { name: 'Hentikan' });
}

const device = (mac: string, overrides: Partial<MultiDeviceDto> = {}) =>
  createFakeMultiDevice({
    mac,
    ip: `192.168.88.${Number.parseInt(mac.slice(-2), 16) + 20}`,
    ...overrides,
  });

const callsOf = (bridge: ReturnType<typeof bridgeWith>, name: string) =>
  bridge.multiCalls.filter((call) => call.name === name);

describe('tombol mode', () => {
  test('tampil hanya bila jembatan v9 dan paket memuat merk Ubiquiti', async () => {
    renderPage(bridgeWith());
    expect(await screen.findByRole('group', { name: 'Mode' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tunggal' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Multi-Device' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  test('jembatan di bawah v12 (tanpa bundel): tidak ada form dan tombol mode', async () => {
    renderPage(bridgeWith({ version: 8 }));
    await screen.findByText('Belum ada bundel Country Lock');
    expect(screen.queryByRole('group', { name: 'Mode' })).toBeNull();
  });

  test('bundel tanpa profil Ubiquiti: tombol mode tidak ada', async () => {
    const bundle = createFakeBundle();
    const profiles = bundle.settings.profiles.filter((profile) => profile.driver !== 'ubiquiti');
    renderPage(
      bridgeWith({
        bundle: { get: async () => ({ ...bundle, settings: { ...bundle.settings, profiles } }) },
      }),
    );
    await screen.findByRole('combobox', { name: 'Merk' });
    expect(screen.queryByRole('group', { name: 'Mode' })).toBeNull();
  });

  test('memilih Multi menampilkan form Multi, menyembunyikan kartu Perangkat mode tunggal, dan menyisakan ringkasan draft', async () => {
    await openMulti(bridgeWith(), { canRecord: true });
    expect(screen.getByRole('button', { name: 'Multi-Device' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.queryByText('Perangkat')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Inject' })).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Merk' })).toHaveValue('Ubiquiti');
    expect(await screen.findByRole('region', { name: 'Draft Serial Number' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Catat Serial Number' })).toBeInTheDocument();
    // Kembali ke Tunggal.
    await userEvent.click(screen.getByRole('button', { name: 'Tunggal' }));
    expect(await screen.findByText('Perangkat')).toBeInTheDocument();
  });

  test('Auto Inject mode tunggal dimatikan saat pindah ke Multi', async () => {
    const bridge = bridgeWith();
    renderPage(bridge);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Auto Inject' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Lanjut' }));
    expect(screen.getByRole('checkbox', { name: 'Auto Inject' })).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: 'Multi-Device' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Tunggal' }));
    expect(await screen.findByRole('checkbox', { name: 'Auto Inject' })).not.toBeChecked();
  });

  test('batch sudah berjalan saat halaman dimuat (muat ulang): langsung ke mode Multi dan dikunci', async () => {
    const bridge = bridgeWith();
    bridge.emitMulti({ running: true, devices: [device(MAC1)] });
    renderPage(bridge);
    expect(await screen.findByRole('button', { name: 'Hentikan' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tunggal' })).toBeDisabled();
  });
});

/** Katalog yang memberi nama dan Tipe sendiri kepada dua Merk Ubiquiti. */
function twoUbiquitiCatalog(names: [string, string] = ['UniFi', 'LigoWave']): DesktopCatalogDto {
  return {
    ...CATALOG,
    items: [
      ...CATALOG.items.map((item) =>
        item.id === 'i-ubnt' ? { ...item, brand: names[0], brandId: FAKE_UBIQUITI_BRAND_ID } : item,
      ),
      {
        ...baseItem,
        id: 'i-two',
        brand: names[1],
        brandId: SECOND_UBIQUITI,
        model: 'LG-1',
        // Tanpa firmware di Data Item: firmware dipilih manual.
        firmware: '',
        businessUnits: [DEF],
      },
    ],
  };
}

/** Dua Merk bercara inject Ubiquiti: masing-masing punya Tipe, firmware, dan nama sendiri di katalog. */
function twoUbiquiti(names: [string, string] = ['UniFi', 'LigoWave']) {
  const base = createFakeBundle();
  const second = {
    ...(base.settings.profiles[1] as ClProfile),
    brandId: SECOND_UBIQUITI,
    username: 'op2',
  };
  const bundle = {
    ...base,
    settings: { ...base.settings, profiles: [...base.settings.profiles, second] },
    firmwares: [
      ...base.firmwares,
      { brandId: SECOND_UBIQUITI, code: 'WA', label: 'WA', scriptPath: 'U2/wa.txt' },
    ],
  };
  const catalog = twoUbiquitiCatalog(names);
  return bridgeWith({
    bundle: { get: async () => bundle },
    catalog: {
      get: async () => ({ catalog, syncedAt: OK.syncedAt ?? '' }),
      status: async () => OK,
    },
  });
}

const combo = (name: string) => screen.getByRole('combobox', { name });

async function pickWhenOffered(field: string, option: string) {
  await waitFor(async () => expect(await linkOptionNames(screen, field)).toContain(option));
  await pickLink(screen, field, option);
}

describe('form Multi', () => {
  test('satu Merk bercara inject Ubiquiti terpilih sendiri', async () => {
    await openMulti();
    expect(combo('Merk')).toHaveValue('Ubiquiti');
    expect(
      screen.getByText(/Wajib diisi sebelum Multi dimulai: Tipe, Firmware/),
    ).toBeInTheDocument();
  });

  test('dua Merk: wajib memilih, daftar Tipe dan Firmware mengikuti Merk, ganti Merk mengosongkan keduanya', async () => {
    await openMulti(twoUbiquiti());
    expect(combo('Merk')).toHaveValue('');
    expect(
      screen.getByText(/Wajib diisi sebelum Multi dimulai: Merk, Tipe, Firmware/),
    ).toBeInTheDocument();
    expect(combo('Tipe')).toBeDisabled();
    expect(combo('Firmware')).toBeDisabled();

    await pickWhenOffered('Merk', 'UniFi');
    await waitFor(async () => expect(await linkOptionNames(screen, 'Tipe')).toEqual(['AF-5XHD']));
    await pickLink(screen, 'Tipe', 'AF-5XHD');
    expect(combo('Firmware')).toHaveValue('XW');

    await pickWhenOffered('Merk', 'LigoWave');
    expect(combo('Tipe')).toHaveValue('');
    expect(combo('Firmware')).toHaveValue('');
    expect(await linkOptionNames(screen, 'Tipe')).toEqual(['LG-1']);
    await userEvent.keyboard('{Escape}');
    expect(await selectOptionNames(screen, 'Firmware')).toEqual(['WA']);
    expect(screen.getByRole('button', { name: 'Mulai' })).toBeDisabled();
  });

  test('Mulai nonaktif sampai Tipe, Firmware, Business Unit, dan Lokasi terisi', async () => {
    await openMulti();
    const start = screen.getByRole('button', { name: 'Mulai' });
    expect(start).toBeDisabled();
    expect(
      screen.getByText(/Wajib diisi sebelum Multi dimulai: Tipe, Firmware, Business Unit, Lokasi/),
    ).toBeInTheDocument();
    await waitFor(async () => expect(await linkOptionNames(screen, 'Tipe')).toEqual(['AF-5XHD']));
    await pickLink(screen, 'Tipe', 'AF-5XHD');
    // Firmware dan BU terisi dari Tipe; Lokasi masih kosong.
    expect(screen.getByRole('combobox', { name: 'Firmware' })).toHaveValue('XW');
    expect(screen.getByRole('combobox', { name: 'Business Unit' })).toHaveValue('DEF - BU Bawaan');
    expect(screen.getByText(/Wajib diisi sebelum Multi dimulai: Lokasi\./)).toBeInTheDocument();
    expect(start).toBeDisabled();
    await pickLink(screen, 'Lokasi', 'QC-A - QC A');
    expect(start).toBeEnabled();
  });

  test('Mulai mengirim konfigurasi batch (Tipe, BU, Lokasi) lalu mengunci field dan tombol mode', async () => {
    const bridge = await openMulti();
    await startMulti(bridge);
    expect(callsOf(bridge, 'start')[0]?.args[0]).not.toHaveProperty('excludeIp');
    expect(callsOf(bridge, 'start')[0]?.args[0]).toEqual({
      brandId: FAKE_UBIQUITI_BRAND_ID,
      firmwareCode: 'XW',
      concurrency: 4,
      autoInject: false,
      target: {
        itemId: 'i-ubnt',
        itemLabel: 'AF-5XHD',
        buId: 'bu-def',
        buLabel: 'DEF - BU Bawaan',
        locationId: 'loc-a',
        locationLabel: 'QC-A - QC A',
      },
    });
    for (const name of ['Tipe', 'Firmware', 'Business Unit', 'Lokasi']) {
      expect(screen.getByRole('combobox', { name })).toBeDisabled();
    }
    expect(screen.queryByRole('textbox', { name: 'Exclude IP' })).toBeNull();
    const single = screen.getByRole('button', { name: 'Tunggal' });
    expect(single).toBeDisabled();
    expect(screen.getByText(/Hentikan Multi dulu/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Hentikan' }));
    await waitFor(() => expect(callsOf(bridge, 'stop')).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tunggal' })).toBeEnabled());
  });

  test('Mulai Multi mengirim brandId Merk terpilih; nama Merk kembar dibedakan nomor', async () => {
    const bridge = await openMulti(twoUbiquiti(['Ubiquiti', 'Ubiquiti']));
    await pickWhenOffered('Merk', 'Ubiquiti (2)');
    await pickWhenOffered('Tipe', 'LG-1');
    await pickSelect(screen, 'Firmware', 'WA');
    await pickWhenOffered('Lokasi', 'QC-A - QC A');
    await userEvent.click(screen.getByRole('button', { name: 'Mulai' }));
    await waitFor(() => expect(callsOf(bridge, 'start')).toHaveLength(1));
    expect(callsOf(bridge, 'start')[0]?.args[0]).toMatchObject({
      brandId: SECOND_UBIQUITI,
      firmwareCode: 'WA',
      target: { itemId: 'i-two', itemLabel: 'LG-1' },
    });
  });

  test('Concurrent diingat di localStorage dan dipulihkan; tanpa IP dikecualikan', async () => {
    await openMulti();
    const concurrent = screen.getByRole('spinbutton', { name: 'Concurrent' });
    await userEvent.clear(concurrent);
    await userEvent.type(concurrent, '12');
    expect(JSON.parse(localStorage.getItem('qc.countrylock.multi') ?? 'null')).toEqual({
      concurrency: 12,
    });
    // Render ulang (jendela dimuat ulang): nilai dipulihkan.
    cleanup();
    await openMulti();
    expect(screen.getByRole('spinbutton', { name: 'Concurrent' })).toHaveValue(12);
    expect(screen.queryByRole('textbox', { name: 'Exclude IP' })).toBeNull();
  });

  test('Concurrent di luar 1 sampai 32 menahan Mulai', async () => {
    await openMulti();
    await fillForm();
    const start = screen.getByRole('button', { name: 'Mulai' });
    expect(start).toBeEnabled();
    const concurrent = screen.getByRole('spinbutton', { name: 'Concurrent' });
    await userEvent.clear(concurrent);
    await userEvent.type(concurrent, '33');
    expect(start).toBeDisabled();
    expect(screen.getByText(/Concurrent harus 1 sampai 32/)).toBeInTheDocument();
    await userEvent.clear(concurrent);
    await userEvent.type(concurrent, '32');
    expect(start).toBeEnabled();
  });

  test('Concurrent diubah saat berjalan langsung dikirim ke mesin', async () => {
    const bridge = await openMulti();
    await startMulti(bridge);
    const concurrent = screen.getByRole('spinbutton', { name: 'Concurrent' });
    await userEvent.clear(concurrent);
    await userEvent.type(concurrent, '8');
    await waitFor(() => expect(callsOf(bridge, 'setConcurrency').at(-1)?.args).toEqual([8]));
  });

  test('Auto Inject meminta konfirmasi; setelah Lanjut ikut dikirim di konfigurasi mulai', async () => {
    const bridge = await openMulti();
    await fillForm();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Auto Inject' }));
    expect(await screen.findByText(AUTO_INJECT_WARNING)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Batal' }));
    expect(screen.getByRole('checkbox', { name: 'Auto Inject' })).not.toBeChecked();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Auto Inject' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Lanjut' }));
    await userEvent.click(screen.getByRole('button', { name: 'Mulai' }));
    await waitFor(() => expect(callsOf(bridge, 'start')).toHaveLength(1));
    expect(callsOf(bridge, 'start')[0]?.args[0]).toMatchObject({ autoInject: true });
  });

  test('Auto Inject saat berjalan: dinyalakan setelah konfirmasi, dimatikan tanpa konfirmasi', async () => {
    const bridge = await openMulti();
    await startMulti(bridge);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Auto Inject' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Lanjut' }));
    await waitFor(() => expect(callsOf(bridge, 'setAutoInject').at(-1)?.args).toEqual([true]));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Auto Inject' }));
    await waitFor(() => expect(callsOf(bridge, 'setAutoInject').at(-1)?.args).toEqual([false]));
  });
});

describe('Tipe yang tak boleh paralel', () => {
  const NOTE =
    /Tipe ini belum dicentang "Boleh inject paralel" di Data Item, jadi perangkat diproses satu per satu\./;

  test('alasan tampil setelah Tipe dipilih; Concurrent tetap dapat diubah dan pilihan tersimpan tak ditimpa', async () => {
    const bridge = await openMulti();
    expect(screen.queryByText(NOTE)).toBeNull();
    await fillForm();
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    const concurrent = screen.getByRole('spinbutton', { name: 'Concurrent' });
    expect(concurrent).toBeEnabled();
    expect(concurrent).toHaveValue(4);
    await userEvent.click(screen.getByRole('button', { name: 'Mulai' }));
    await waitFor(() => expect(callsOf(bridge, 'start')).toHaveLength(1));
    // Batas ditegakkan proses utama: renderer tetap mengirim pilihan operator apa adanya.
    expect(callsOf(bridge, 'start')[0]?.args[0]).toMatchObject({ concurrency: 4 });
    act(() => bridge.emitMulti({ parallel: false }));
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('qc.countrylock.multi') ?? 'null')).toMatchObject({
      concurrency: 4,
    });
  });

  test('Tipe yang dicentang paralel: tanpa alasan', async () => {
    const catalog = {
      ...CATALOG,
      items: CATALOG.items.map((item) => ({ ...item, parallelInject: true })),
    };
    await openMulti(
      bridgeWith({
        catalog: {
          get: async () => ({ catalog, syncedAt: OK.syncedAt ?? '' }),
          status: async () => OK,
        },
      }),
    );
    await fillForm();
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  test('batch berjalan setelah jendela dimuat ulang: alasan dari snapshot walau Tipe tak lagi terpilih', async () => {
    const bridge = bridgeWith();
    bridge.emitMulti({ running: true, parallel: false, concurrency: 8 });
    renderPage(bridge);
    expect(await screen.findByText(NOTE)).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Concurrent' })).toHaveValue(8);
  });
});

describe('Multi dikunci selama bundel diunduh', () => {
  const HOLD = 'Bundel Country Lock sedang diunduh. Inject dapat dipakai lagi setelah selesai.';

  async function startDownload(bridge: ReturnType<typeof bridgeWith>) {
    act(() => bridge.emitBundle({ state: 'syncing', phase: 'download' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Jalankan di background' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  }

  test('Mulai nonaktif dengan alasan; aktif lagi setelah unduhan berakhir', async () => {
    const bridge = await openMulti();
    await fillForm();
    expect(screen.getByRole('button', { name: 'Mulai' })).toBeEnabled();
    await startDownload(bridge);
    expect(screen.getByRole('button', { name: 'Mulai' })).toBeDisabled();
    expect(screen.getByText(`Inject ditahan: ${HOLD}`)).toBeInTheDocument();
    act(() => bridge.emitBundle({ state: 'error', error: 'DISK', phase: null }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mulai' })).toBeEnabled());
    expect(screen.queryByText(`Inject ditahan: ${HOLD}`)).toBeNull();
  });

  test('batch berjalan: renderer tak mendorong alasan unduhan (mesin memantaunya sendiri); Hentikan tetap bisa', async () => {
    const bridge = await openMulti();
    await startMulti(bridge);
    await startDownload(bridge);
    // Alasan dari mesin (snapshot) tampil; renderer tidak menjadi pengirimnya.
    act(() => bridge.emitMulti({ blockedReason: HOLD }));
    expect(await screen.findByText(`Inject ditahan: ${HOLD}`)).toBeInTheDocument();
    expect(callsOf(bridge, 'setBlocked').some((call) => call.args[0] === HOLD)).toBe(false);
    expect(screen.getByRole('button', { name: 'Hentikan' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Cancel All' })).toBeEnabled();
    act(() => bridge.emitMulti({ blockedReason: null }));
    await waitFor(() => expect(screen.queryByText(`Inject ditahan: ${HOLD}`)).toBeNull());
  });

  test('draft masih dimuat: alasan unduhan tetap terlihat selagi Mulai nonaktif', async () => {
    const bridge = bridgeWith({ draft: { load: () => new Promise(() => undefined) } });
    renderPage(bridge);
    await userEvent.click(await screen.findByRole('button', { name: 'Multi-Device' }));
    await screen.findByRole('button', { name: 'Mulai' });
    act(() => bridge.emitBundle({ state: 'syncing', phase: 'download' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Jalankan di background' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByRole('button', { name: 'Mulai' })).toBeDisabled();
    expect(screen.getByText(`Inject ditahan: ${HOLD}`)).toBeInTheDocument();
  });
});

describe('Multi dikunci selama jaringan komputer belum sesuai', () => {
  const NET =
    'Kabel Ethernet di adapter Ethernet tidak tersambung. Sambungkan kabel ke router lalu periksa lagi.';

  test('Mulai nonaktif dengan alasan jaringan; aktif lagi setelah jaringan sesuai', async () => {
    const bridge = await openMulti();
    await fillForm();
    expect(screen.getByRole('button', { name: 'Mulai' })).toBeEnabled();
    act(() =>
      bridge.emitNetwork({
        held: NET,
        verdict: { ...bridge.networkState.verdict, kind: 'cable', message: NET },
      }),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mulai' })).toBeDisabled());
    expect(screen.getByText(`Inject ditahan: ${NET}`)).toBeInTheDocument();
    act(() => bridge.emitNetwork({ held: null }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mulai' })).toBeEnabled());
  });

  test('batch berjalan: renderer tak mendorong alasan jaringan (mesin memantaunya sendiri)', async () => {
    const bridge = await openMulti();
    await startMulti(bridge);
    act(() => bridge.emitNetwork({ held: NET }));
    act(() => bridge.emitMulti({ blockedReason: NET }));
    expect(await screen.findByText(`Inject ditahan: ${NET}`)).toBeInTheDocument();
    expect(callsOf(bridge, 'setBlocked').some((call) => call.args[0] === NET)).toBe(false);
    expect(screen.getByRole('button', { name: 'Hentikan' })).toBeEnabled();
  });

  test('field IP dikecualikan tidak ada lagi', async () => {
    await openMulti();
    expect(screen.queryByRole('textbox', { name: 'Exclude IP' })).toBeNull();
  });
});

describe('tabel perangkat', () => {
  async function runningWithDevices(
    extra: Partial<Parameters<typeof createFakeMultiSnapshot>[0]> = {},
  ) {
    const bridge = await openMulti();
    await startMulti(bridge);
    act(() =>
      bridge.emitMulti({
        devices: [
          device(MAC1, { status: 'ready', message: 'Siap inject' }),
          device(MAC2, { status: 'queued', message: 'Antri' }),
          device(MAC3, { status: 'failed', message: 'Gagal: SSH', serial: 'AABBCCDDEE03' }),
          device(MAC4, {
            status: 'success',
            message: 'Selesai',
            serial: 'AABBCCDDEE04',
            injectedThisSession: true,
            log: ['[10:00:01] Mulai inject', '[10:00:09] Selesai'],
          }),
        ],
        ...extra,
      }),
    );
    return bridge;
  }

  test('merender baris per perangkat dengan MAC, IP, model, serial, negara, sumber kredensial, dan status', async () => {
    await runningWithDevices();
    const row = await screen.findByRole('row', { name: new RegExp(MAC1) });
    expect(within(row).getByText('192.168.88.21')).toBeInTheDocument();
    expect(within(row).getByText('NanoStation M2')).toBeInTheDocument();
    expect(within(row).getByText('AABBCCDDEE01')).toBeInTheDocument();
    expect(within(row).getByText('indonesia')).toBeInTheDocument();
    expect(within(row).getByText('Default')).toBeInTheDocument();
    expect(within(row).getByText('Siap inject')).toBeInTheDocument();
    expect(within(row).getByLabelText('Merespon ping')).toBeInTheDocument();
    expect(screen.getByText('4 perangkat (4 aktif)')).toBeInTheDocument();
  });

  test('"N perangkat (M aktif)" tidak menghitung perangkat terputus sebagai aktif', async () => {
    const bridge = await runningWithDevices();
    bridge.emitMulti({
      devices: [
        device(MAC1, { status: 'ready' }),
        device(MAC2, { status: 'disconnected', message: 'Terputus' }),
      ],
    });
    expect(await screen.findByText('2 perangkat (1 aktif)')).toBeInTheDocument();
  });

  test('lencana ringkasan menampilkan jumlah dan menyaring tabel saat diklik', async () => {
    await runningWithDevices();
    const failed = screen.getByRole('button', { name: /^Gagal 1/ });
    expect(screen.getByRole('button', { name: /^Menunggu 1/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Antri 1/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Inject 0/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Selesai 1/ })).toBeInTheDocument();
    await userEvent.click(failed);
    expect(failed).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('row', { name: new RegExp(MAC1) })).toBeNull();
    expect(screen.getByRole('row', { name: new RegExp(MAC3) })).toBeInTheDocument();
    // Klik lagi melepas saringan.
    await userEvent.click(failed);
    expect(screen.getByRole('row', { name: new RegExp(MAC1) })).toBeInTheDocument();
  });

  test('aksi baris: Inject (siap), Cancel (antri), Retry (gagal), tanpa aksi inject pada yang selesai', async () => {
    const bridge = await runningWithDevices();
    await userEvent.click(await screen.findByRole('button', { name: `Inject ${MAC1}` }));
    await userEvent.click(screen.getByRole('button', { name: `Cancel ${MAC2}` }));
    await userEvent.click(screen.getByRole('button', { name: `Retry ${MAC3}` }));
    expect(callsOf(bridge, 'injectDevice').map((c) => c.args[0])).toEqual([MAC1, MAC3]);
    expect(callsOf(bridge, 'cancelDevice').map((c) => c.args[0])).toEqual([MAC2]);
    const done = screen.getByRole('row', { name: new RegExp(MAC4) });
    expect(within(done).queryByRole('button', { name: /^(Inject|Retry|Cancel) / })).toBeNull();
    expect(within(done).getByText(/Sudah di-inject di sesi ini/)).toBeInTheDocument();
  });

  test('perangkat waiting dengan kredensial habis menampilkan Retry (coba ulang kredensial dari awal)', async () => {
    const bridge = await openMulti();
    await startMulti(bridge);
    bridge.emitMulti({
      devices: [
        device(MAC1, {
          status: 'waiting',
          message: 'Permission denied!!!',
          credentialsExhausted: true,
        }),
        device(MAC2, { status: 'waiting', message: 'Menunggu' }),
      ],
    });
    await userEvent.click(await screen.findByRole('button', { name: `Retry ${MAC1}` }));
    expect(callsOf(bridge, 'injectDevice').map((c) => c.args[0])).toEqual([MAC1]);
    expect(screen.queryByRole('button', { name: `Retry ${MAC2}` })).toBeNull();
  });

  test('Buka di peramban memakai MAC perangkat (IP divalidasi di proses utama)', async () => {
    const bridge = await runningWithDevices();
    await userEvent.click(await screen.findByRole('button', { name: `Buka di peramban ${MAC1}` }));
    expect(callsOf(bridge, 'openWeb').map((c) => c.args[0])).toEqual([MAC1]);
  });

  test('log perangkat dapat dilipat dan berisi baris berstempel waktu', async () => {
    await runningWithDevices();
    const row = await screen.findByRole('row', { name: new RegExp(MAC4) });
    const summary = within(row).getByText(/Log \(2\)/);
    expect(row.querySelector('details')).not.toHaveAttribute('open');
    await userEvent.click(summary);
    expect(within(row).getByText(/\[10:00:01\] Mulai inject/)).toBeVisible();
  });

  test('layar sempit: kartu per perangkat, bukan tabel', async () => {
    media.set(false);
    await runningWithDevices();
    expect(screen.queryByRole('table', { name: /perangkat Multi/i })).toBeNull();
    const card = await screen.findByRole('article', { name: new RegExp(MAC1) });
    expect(within(card).getByText('NanoStation M2')).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: `Inject ${MAC1}` }));
    expect(screen.getByText('4 perangkat (4 aktif)')).toBeInTheDocument();
  });

  test('snapshot.message, alasan blokir, dan penghentian antrean tampil', async () => {
    await runningWithDevices({
      message: 'Antrian sedang dihentikan operator',
      blockedReason: 'Draft penuh',
      queueStopped: true,
    });
    expect(await screen.findByText('Antrian sedang dihentikan operator')).toBeInTheDocument();
    expect(screen.getByText(/Inject ditahan: Draft penuh/)).toBeInTheDocument();
    expect(
      screen.getByText(/Perangkat yang dibatalkan hanya diulang lewat Retry atau Inject All\./),
    ).toBeInTheDocument();
  });
});

describe('peristiwa yang belum tercatat', () => {
  test('draft rusak: perangkat selesai ditandai "Belum tercatat di draft" dan peristiwanya tak di-ack', async () => {
    const bridge = bridgeWith({
      draft: {
        load: async () => {
          throw new Error('Draft tersimpan rusak: isinya tidak terbaca.');
        },
      },
    });
    bridge.multiEvents.push({
      eventId: 'evt-full',
      mac: MAC4,
      serial: 'BARU4',
      model: 'NanoStation M2',
      injectedAt: '2026-11-18T20:30:00.000Z',
      target: {
        itemId: 'i-ubnt',
        itemLabel: 'AF-5XHD',
        buId: 'bu-def',
        buLabel: 'DEF',
        locationId: 'loc-a',
        locationLabel: 'QC-A',
      },
    });
    await openMulti(bridge);
    await startMulti(bridge);
    act(() =>
      bridge.emitMulti({
        devices: [
          device(MAC3, { status: 'success', message: 'Selesai' }),
          device(MAC4, { status: 'success', message: 'Selesai', serial: 'BARU4' }),
        ],
      }),
    );
    const row = await screen.findByRole('row', { name: new RegExp(MAC4) });
    await waitFor(() =>
      expect(within(row).getByText('Belum tercatat di draft')).toBeInTheDocument(),
    );
    expect(
      within(screen.getByRole('row', { name: new RegExp(MAC3) })).queryByText(
        'Belum tercatat di draft',
      ),
    ).toBeNull();
    expect(callsOf(bridge, 'ackInjected')).toHaveLength(0);
    expect(bridge.multiEvents).toHaveLength(1);
  });
});

describe('aksi massal dan bridge router', () => {
  test('Scan, Inject All, Stop Antrean, dan Cancel All memanggil kanal masing-masing saat berjalan', async () => {
    const bridge = await openMulti();
    for (const name of ['Scan', 'Inject All', 'Stop Antrean', 'Cancel All']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
    await startMulti(bridge);
    await userEvent.click(screen.getByRole('button', { name: 'Scan' }));
    await userEvent.click(screen.getByRole('button', { name: 'Inject All' }));
    await userEvent.click(screen.getByRole('button', { name: 'Stop Antrean' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel All' }));
    for (const name of ['scan', 'injectAll', 'stopQueue', 'cancelAll']) {
      expect(callsOf(bridge, name)).toHaveLength(1);
    }
  });

  test('tidak ada lagi tombol atau dialog Siapkan bridge router (bridge disiapkan server/bundel)', async () => {
    const bridge = await openMulti();
    expect(screen.queryByRole('button', { name: 'Siapkan bridge router' })).toBeNull();
    await startMulti(bridge);
    expect(screen.queryByRole('button', { name: 'Siapkan bridge router' })).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  test('galat dari proses utama tampil sebagai pesan', async () => {
    const bridge = bridgeWith({
      multi: {
        start: async () => {
          throw new Error(
            "Error invoking remote method 'qc:multi:start': Error: Hentikan inject tunggal dulu",
          );
        },
      },
    });
    await openMulti(bridge);
    await fillForm();
    await userEvent.click(screen.getByRole('button', { name: 'Mulai' }));
    expect(await screen.findByText(/Hentikan inject tunggal dulu/)).toBeInTheDocument();
  });
});

describe('antrean kredensial', () => {
  test('tombol + menambah kredensial manual, mengosongkan isian, dan tak pernah menampilkan sandi', async () => {
    const bridge = await openMulti();
    await userEvent.type(screen.getByLabelText('Username kredensial'), 'admin2');
    await userEvent.type(screen.getByLabelText('Password kredensial'), 'rahasia-xyz');
    await userEvent.click(screen.getByRole('button', { name: 'Tambah kredensial' }));
    expect(callsOf(bridge, 'addCredential')[0]?.args[0]).toEqual({
      username: 'admin2',
      password: 'rahasia-xyz',
    });
    expect(screen.getByLabelText('Username kredensial')).toHaveValue('');
    expect(screen.getByLabelText('Password kredensial')).toHaveValue('');
    expect(screen.queryByText(/rahasia-xyz/)).toBeNull();
    expect(document.body.textContent).not.toContain('rahasia-xyz');
    await waitFor(() => expect(screen.getByText(/Antrian kredensial: 1/)).toBeInTheDocument());
  });

  test('username atau password kosong tidak dikirim', async () => {
    const bridge = await openMulti();
    await userEvent.type(screen.getByLabelText('Username kredensial'), 'admin2');
    expect(screen.getByRole('button', { name: 'Tambah kredensial' })).toBeDisabled();
    expect(callsOf(bridge, 'addCredential')).toHaveLength(0);
  });
});

describe('Merk Multi saat bundel berganti', () => {
  const A = FAKE_UBIQUITI_BRAND_ID;
  const B = SECOND_UBIQUITI;

  /** Bundel nomor `number`: profil Mikrotik bawaan dan satu profil per Merk Ubiquiti yang disebut. */
  function ubiquitiBundle(number: number, brandIds: string[]) {
    const base = createFakeBundle({ number });
    const [mikrotik, ubiquiti] = base.settings.profiles as [ClProfile, ClProfile];
    return {
      ...base,
      settings: {
        ...base.settings,
        profiles: [mikrotik, ...brandIds.map((brandId) => ({ ...ubiquiti, brandId }))],
      },
      firmwares: [
        ...base.firmwares.filter((firmware) => firmware.brandId !== A),
        ...brandIds.map((brandId) => ({
          brandId,
          code: 'XW',
          label: 'XW',
          scriptPath: `${brandId}/xw.txt`,
        })),
      ],
    };
  }

  function namedBridge(brandIds: string[]) {
    const catalog = twoUbiquitiCatalog();
    const bridge = bridgeWith({
      catalog: {
        get: async () => ({ catalog, syncedAt: OK.syncedAt ?? '' }),
        status: async () => OK,
      },
    });
    bridge.setBundle(ubiquitiBundle(1, brandIds));
    return bridge;
  }

  async function swap(
    bridge: ReturnType<typeof bridgeWith>,
    bundle: ReturnType<typeof ubiquitiBundle>,
  ) {
    bridge.setBundle(bundle);
    act(() => bridge.emitBundle({ state: 'ok', activeNumber: bundle.number }));
    await screen.findByText(`Bundel nomor ${bundle.number}`);
  }

  const expectBrand = (name: string) => waitFor(() => expect(combo('Merk')).toHaveValue(name));

  const expectEmptied = () => {
    expect(combo('Merk')).toHaveValue('');
    expect(combo('Tipe')).toHaveValue('');
    expect(combo('Firmware')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Mulai' })).toBeDisabled();
    expect(
      screen.getByText(/Wajib diisi sebelum Multi dimulai: Merk, Tipe, Firmware/),
    ).toBeInTheDocument();
  };

  const toTunggalAndBack = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Tunggal' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Multi-Device' }));
    await screen.findByRole('button', { name: 'Mulai' });
  };

  const mikrotikOnlyForA = () => {
    const bundle = ubiquitiBundle(2, [A, B]);
    return {
      ...bundle,
      settings: {
        ...bundle.settings,
        profiles: bundle.settings.profiles.map((profile) =>
          profile.brandId === A ? { ...profile, driver: 'mikrotik' as const } : profile,
        ),
      },
    };
  };

  test.each([
    ['profilnya dihapus', () => ubiquitiBundle(2, [B])],
    ['cara injectnya bukan Ubiquiti lagi', mikrotikOnlyForA],
  ])(
    'Merk terpilih tak ada lagi (%s): dikosongkan walau tersisa satu Merk; Lokasi tetap',
    async (_name, next) => {
      const bridge = await openMulti(namedBridge([A, B]));
      await pickWhenOffered('Merk', 'UniFi');
      await pickWhenOffered('Tipe', 'AF-5XHD');
      await pickWhenOffered('Lokasi', 'QC-A - QC A');
      expect(screen.getByRole('button', { name: 'Mulai' })).toBeEnabled();

      await swap(bridge, next());
      expectEmptied();
      expect(combo('Lokasi')).toHaveValue('QC-A - QC A');
      // Operator memilih sendiri Merk yang tersisa.
      await pickWhenOffered('Merk', 'LigoWave');
      expect(combo('Merk')).toHaveValue('LigoWave');
    },
  );

  test('Merk tunggal otomatis diganti Merk tunggal lain: tetap kosong, juga saat Merk lama kembali', async () => {
    const bridge = await openMulti(namedBridge([A]));
    await expectBrand('UniFi');

    await swap(bridge, ubiquitiBundle(2, [B]));
    expectEmptied();
    await swap(bridge, ubiquitiBundle(3, [A]));
    expectEmptied();
    await swap(bridge, ubiquitiBundle(4, [A, B]));
    expectEmptied();
    // Pindah mode tidak mengisinya juga.
    await toTunggalAndBack();
    expectEmptied();
  });

  test('semua Merk Ubiquiti hilang lalu Merk lama kembali: Multi tampil lagi tanpa Merk terisi', async () => {
    const bridge = await openMulti(namedBridge([A]));
    await expectBrand('UniFi');

    await swap(bridge, ubiquitiBundle(2, []));
    expect(screen.queryByRole('group', { name: 'Mode' })).toBeNull();
    await swap(bridge, ubiquitiBundle(3, [A]));
    await screen.findByRole('button', { name: 'Mulai' });
    expectEmptied();
  });

  test('Merk tunggal tetap terpilih sendiri saat form dibuka, juga bila katalog datang belakangan', async () => {
    let deliver: () => void = () => undefined;
    const late = new Promise<void>((resolve) => {
      deliver = resolve;
    });
    const catalog = twoUbiquitiCatalog();
    await openMulti(
      bridgeWith({
        catalog: {
          get: async () => {
            await late;
            return { catalog, syncedAt: OK.syncedAt ?? '' };
          },
          status: async () => OK,
        },
      }),
    );
    expect(combo('Merk')).toHaveValue('Ubiquiti');
    await act(async () => deliver());
    await expectBrand('UniFi');
    // Form yang ditutup operator mulai baru saat dibuka lagi.
    await toTunggalAndBack();
    await expectBrand('UniFi');
  });

  test('bundel berganti sebelum Multi pernah dibuka: Merk tunggal yang baru terpilih sendiri', async () => {
    const bridge = namedBridge([A]);
    renderPage(bridge);
    await screen.findByRole('button', { name: 'Multi-Device' });
    await swap(bridge, ubiquitiBundle(2, [B]));
    await userEvent.click(screen.getByRole('button', { name: 'Multi-Device' }));
    await expectBrand('LigoWave');
  });
});

describe('susunan MultiPanel (ruang kerja)', () => {
  /** MultiPanel nyata dengan hook yang sama seperti halaman; `children` opsional menguji render prop. */
  function PanelHarness({
    bridge,
    children,
  }: {
    bridge: ReturnType<typeof bridgeWith>;
    children?: Parameters<typeof MultiPanel>[0]['children'];
  }) {
    const draft = useDraftRows(bridge);
    const bundle = createFakeBundle();
    const multi = useMulti(bridge, draft);
    const merk = useMultiBrand(bundle, CATALOG, true);
    return (
      <QueryClientProvider client={new QueryClient()}>
        <MultiPanel
          bundle={bundle}
          catalog={CATALOG}
          multi={multi}
          merk={merk}
          injectBlocker={null}
          startHeld={false}
        >
          {children}
        </MultiPanel>
      </QueryClientProvider>
    );
  }

  test('tanpa children: form lalu daftar perangkat berurutan (perilaku lama)', async () => {
    render(<PanelHarness bridge={bridgeWith()} />);
    const form = await screen.findByText('Multi-Device (Ubiquiti)');
    const list = screen.getByRole('region', { name: 'Daftar perangkat Multi' });
    expect(form.compareDocumentPosition(list)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  test('dengan children: menerima controls dan monitoring terpisah dan tidak merender sendiri', async () => {
    render(
      <PanelHarness bridge={bridgeWith()}>
        {({ controls, monitoring }) => (
          <div>
            <div data-testid="kiri">{controls}</div>
            <div data-testid="kanan">{monitoring}</div>
          </div>
        )}
      </PanelHarness>,
    );
    const kiri = await screen.findByTestId('kiri');
    const kanan = screen.getByTestId('kanan');
    expect(within(kiri).getByText('Multi-Device (Ubiquiti)')).toBeInTheDocument();
    expect(within(kiri).getByRole('button', { name: 'Mulai' })).toBeInTheDocument();
    expect(within(kiri).queryByRole('region', { name: 'Daftar perangkat Multi' })).toBeNull();
    expect(
      within(kanan).getByRole('region', { name: 'Daftar perangkat Multi' }),
    ).toBeInTheDocument();
    expect(within(kanan).queryByText('Multi-Device (Ubiquiti)')).toBeNull();
    // Hanya satu salinan masing-masing (panel tidak merender di luar slot yang diberikan).
    expect(screen.getAllByText('Multi-Device (Ubiquiti)')).toHaveLength(1);
    expect(screen.getAllByRole('region', { name: 'Daftar perangkat Multi' })).toHaveLength(1);
  });

  test('halaman mode Multi: form di kolom kontrol, Perangkat Multi dan draft di kolom pemantauan, Koneksi di kontrol', async () => {
    await openMulti();
    const controls = document.querySelector('[data-slot="workbench-controls"]') as HTMLElement;
    const monitoring = document.querySelector('[data-slot="workbench-monitoring"]') as HTMLElement;
    expect(within(controls).getByText('Multi-Device (Ubiquiti)')).toBeInTheDocument();
    expect(within(monitoring).queryByText('Multi-Device (Ubiquiti)')).toBeNull();
    expect(
      within(monitoring).getByRole('region', { name: 'Daftar perangkat Multi' }),
    ).toBeInTheDocument();
    expect(
      within(monitoring).getByRole('region', { name: 'Draft Serial Number' }),
    ).toBeInTheDocument();
    expect(within(controls).getByText('Koneksi')).toBeInTheDocument();
    // Kartu Hasil inject hanya untuk mode tunggal.
    expect(within(monitoring).queryByText('Hasil inject')).toBeNull();
  });
});

describe('penampil web perangkat (jembatan v16)', () => {
  beforeEach(() => {
    // jsdom tak punya tata letak: kotak badan penampil harus cukup besar agar tak dianggap terlalu kecil.
    // Hanya badan penampil yang berukuran; elemen lain (mis. bar headroom) 0, agar batas atas area terlihat tetap kecil.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const body = this.dataset.slot === 'device-web-body';
      return {
        x: body ? 50 : 0,
        y: body ? 60 : 0,
        width: body ? 800 : 0,
        height: body ? 500 : 0,
        top: body ? 60 : 0,
        left: body ? 50 : 0,
        right: body ? 850 : 0,
        bottom: body ? 560 : 0,
        toJSON() {},
      } as DOMRect;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function multiWithDevices() {
    const bridge = await openMulti();
    await startMulti(bridge);
    act(() =>
      bridge.emitMulti({
        devices: [
          device(MAC1, { status: 'ready', message: 'Siap inject' }),
          device(MAC2, { status: 'injecting', message: 'Inject' }),
          device(MAC3, { status: 'disconnected', message: 'Terputus' }),
        ],
      }),
    );
    return bridge;
  }

  test('tombol Lihat membuka penampil dengan sasaran MAC saja, tanpa URL atau IP', async () => {
    const bridge = await multiWithDevices();
    await userEvent.click(await screen.findByRole('button', { name: `Lihat ${MAC1}` }));
    const opens = bridge.deviceWebCalls.filter((call) => call.name === 'open');
    expect(opens).toEqual([{ name: 'open', target: { kind: 'multi', mac: MAC1 } }]);
    expect(JSON.stringify(bridge.deviceWebCalls)).not.toMatch(/https?:|192\.168/);
  });

  test('Lihat nonaktif untuk baris yang sedang inject dan tak ada untuk perangkat terputus', async () => {
    await multiWithDevices();
    expect(await screen.findByRole('button', { name: `Lihat ${MAC2}` })).toBeDisabled();
    expect(screen.getByRole('button', { name: `Lihat ${MAC1}` })).toBeEnabled();
    expect(screen.queryByRole('button', { name: `Lihat ${MAC3}` })).toBeNull();
  });

  test('panel muncul di kolom pemantauan; Buka di peramban di bilahnya memakai MAC yang dilihat', async () => {
    const bridge = await multiWithDevices();
    const monitoring = document.querySelector('[data-slot="workbench-monitoring"]') as HTMLElement;
    expect(
      within(monitoring).getByRole('region', { name: 'Penampil perangkat' }),
    ).toBeInTheDocument();
    const panel = within(monitoring).getByRole('region', { name: 'Penampil perangkat' });
    expect(within(panel).queryByRole('button', { name: /Buka di peramban/ })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: `Lihat ${MAC1}` }));
    await userEvent.click(within(panel).getByRole('button', { name: /Buka di peramban/ }));
    expect(callsOf(bridge, 'openWeb').at(-1)?.args).toEqual([MAC1]);
  });

  test('inject pada perangkat yang dilihat menunda penampil (setVisible(false))', async () => {
    const bridge = await multiWithDevices();
    await userEvent.click(await screen.findByRole('button', { name: `Lihat ${MAC1}` }));
    await waitFor(() =>
      expect(bridge.deviceWebCalls.filter((c) => c.name === 'setVisible').at(-1)).toEqual({
        name: 'setVisible',
        visible: true,
      }),
    );
    act(() =>
      bridge.emitMulti({
        devices: [
          device(MAC1, { status: 'injecting', message: 'Inject' }),
          device(MAC2, { status: 'injecting', message: 'Inject' }),
        ],
      }),
    );
    await waitFor(() =>
      expect(bridge.deviceWebCalls.filter((c) => c.name === 'setVisible').at(-1)).toEqual({
        name: 'setVisible',
        visible: false,
      }),
    );
    expect(screen.getByText('Penampil ditunda selama inject berjalan')).toBeInTheDocument();
  });

  test('jembatan lama (v15): tanpa panel dan tanpa tombol Lihat; Buka di peramban tetap ada', async () => {
    const bridge = bridgeWith({ version: 15 });
    await openMulti(bridge);
    await startMulti(bridge);
    act(() => bridge.emitMulti({ devices: [device(MAC1, { status: 'ready', message: 'Siap' })] }));
    await screen.findByRole('button', { name: `Buka di peramban ${MAC1}` });
    expect(screen.queryByRole('region', { name: 'Penampil perangkat' })).toBeNull();
    expect(screen.queryByRole('button', { name: `Lihat ${MAC1}` })).toBeNull();
    expect(bridge.deviceWebCalls).toEqual([]);
  });

  test('pindah ke mode tunggal menutup penampil', async () => {
    const bridge = await openMulti();
    await userEvent.click(screen.getByRole('button', { name: 'Tunggal' }));
    await waitFor(() => expect(bridge.deviceWebCalls).toContainEqual({ name: 'close' }));
  });
});
