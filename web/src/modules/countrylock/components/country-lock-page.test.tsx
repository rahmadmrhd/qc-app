import type {
  DeviceRequest,
  InjectRequest,
  InjectResult,
  QcBridge,
} from '@countrylock/bridge-contract';
import type { ClProfile } from '@shared/countrylock-bundle';
import type { CatalogItemDto, DesktopCatalogDto } from '@shared/desktop-catalog';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { linkOptionNames, pickLink, pickSelect } from '@/test/link-field';
import {
  createFakeBridge,
  createFakeBundle,
  createFakeBundleStatus,
  FAKE_BRAND_PASSWORD,
  FAKE_MIKROTIK_BRAND_ID,
  type FakeOverrides,
} from '../fake-bridge';
import { useCountryLock } from '../use-country-lock';
import { useDraftRows } from '../use-draft-rows';
import { CountryLockPage } from './country-lock-page';

afterEach(() => {
  vi.useRealTimers();
});

/** Hook inject dengan draft nyata (seperti dipasang halaman); `draft` ikut dikembalikan untuk diperiksa. */
function useLockWithDraft(bridge: QcBridge) {
  const draft = useDraftRows(bridge);
  return { ...useCountryLock(bridge, draft), draft };
}

function setup(overrides: FakeOverrides = {}) {
  const bridge = createFakeBridge(overrides);
  const view = render(<CountryLockPage bridge={bridge} />);
  return { bridge, ...view };
}

async function selectBrandAndFirmware(firmware = 'AC 6.x') {
  await screen.findByRole('combobox', { name: 'Merk' });
  await pickSelect(screen, 'Merk', 'Mikrotik');
  await pickSelect(screen, 'Firmware', firmware);
}

function injectButton() {
  return screen.getByRole('button', { name: 'Inject' });
}

const SECOND_BRAND = 'brand-mikrotik-2';

/** Bundel dengan dua Merk berdriver Mikrotik; firmware ZZ hanya milik Merk kedua. */
function twoMikrotik() {
  const base = createFakeBundle();
  const second = {
    ...(base.settings.profiles[0] as ClProfile),
    brandId: SECOND_BRAND,
    username: 'op2',
    password: 'pw2',
  };
  return {
    ...base,
    settings: { ...base.settings, profiles: [...base.settings.profiles, second] },
    firmwares: [
      ...base.firmwares,
      { brandId: SECOND_BRAND, code: 'AC', label: 'AC 6.x', scriptPath: 'M2/ac.txt' },
      { brandId: SECOND_BRAND, code: 'ZZ', label: 'ZZ', scriptPath: 'M2/zz.txt' },
    ],
  };
}

function mikrotikTipe(patch: Partial<CatalogItemDto>): CatalogItemDto {
  return {
    id: 't1',
    brand: 'Mikrotik',
    model: 'RB-2',
    firmware: 'AC',
    aliases: [],
    businessUnits: [],
    stickerIds: [],
    stickerPhotos: [],
    ...patch,
  } as CatalogItemDto;
}

const CATALOG_AT = '2026-11-18T10:00:00.000Z';

/** Katalog yang memberi nama dua Merk berdriver Mikrotik. */
const NAMED: DesktopCatalogDto = {
  version: 1,
  items: [
    mikrotikTipe({ id: 'c1', brand: 'Router A', brandId: FAKE_MIKROTIK_BRAND_ID, model: 'RB-1' }),
    mikrotikTipe({ id: 'c2', brand: 'Router B', brandId: SECOND_BRAND, model: 'RB-2' }),
  ],
  businessUnits: [],
  locations: [],
  stickerTypes: [],
  stickers: [],
  files: [],
};

const namedCatalog: FakeOverrides['catalog'] = {
  get: async () => ({ catalog: NAMED, syncedAt: CATALOG_AT }),
  status: async () => ({ state: 'ok', itemCount: 2, syncedAt: CATALOG_AT, error: null }),
};

/** Perangkat yang hanya terbaca dengan kredensial Merk pertama. */
async function onlyAdminReads(request: DeviceRequest) {
  return request.username === 'admin'
    ? { ok: true as const, info: { model: 'M', serial: 'LAMA1', country: 'id' } }
    : { ok: false as const, error: 'UNAVAILABLE' as const, message: 'belum siap' };
}

/** Promise yang diselesaikan dari luar (menahan `inject.run` agar dialog progres dapat diperiksa). */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('CountryLockPage', () => {
  test('tanpa bundel menampilkan keadaan belum ada bundel dan tombol sinkron, tanpa teks folder paket', async () => {
    const { bridge } = setup({ bundle: { get: async () => null } });
    expect(await screen.findByText('Belum ada bundel Country Lock')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/folder paket|config.QC/i);
    expect(screen.queryByRole('combobox', { name: 'Merk' })).toBeNull();
    // Dipicu sekali saat halaman dipasang; tombol manual memicu lagi.
    await waitFor(() => expect(bridge.bundleCalls.sync).toBe(1));
    await userEvent.click(screen.getByRole('button', { name: 'Sinkronkan sekarang' }));
    expect(bridge.bundleCalls.sync).toBe(2);
  });

  test('dengan bundel: kontrol merk muncul, nomor bundel tampil, tanpa teks folder paket', async () => {
    setup({ bundle: { get: async () => createFakeBundle({ number: 7 }) } });
    expect(await screen.findByRole('combobox', { name: 'Merk' })).toBeInTheDocument();
    expect(screen.getByText('Bundel nomor 7')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/folder paket|config.QC/i);
    expect(screen.queryByRole('button', { name: /folder/i })).toBeNull();
  });

  test('galat sinkron saat bundel sudah ada: peringatan tampil dan bundel tetap dipakai', async () => {
    setup({
      bundle: {
        status: async () => createFakeBundleStatus({ state: 'error', error: 'UNAVAILABLE' }),
      },
    });
    expect(await screen.findByText(/Tidak dapat menghubungi server/)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Merk' })).toBeInTheDocument();
  });

  test('tombol sinkron di baris judul memaksa sinkron; nonaktif selama menyinkronkan; hilang bila nonaktif', async () => {
    const { bridge } = setup();
    await screen.findByRole('combobox', { name: 'Merk' });
    await userEvent.click(screen.getByRole('button', { name: 'Sinkronkan sekarang' }));
    expect(bridge.bundleSyncForced).toEqual([false, true]);
    act(() => bridge.emitBundle({ state: 'syncing', phase: 'manifest' }));
    expect(screen.getByRole('button', { name: 'Menyinkronkan...' })).toBeDisabled();
    act(() => bridge.emitBundle({ state: 'disabled', phase: null }));
    expect(screen.queryByRole('button', { name: /Sinkronkan sekarang|Menyinkronkan/ })).toBeNull();
  });

  test('bundel lama dipakai karena aplikasi terlalu lama: peringatan memuat Perbarui aplikasi', async () => {
    const update = vi.fn(async () => ({ status: 'up-to-date' as const, message: 'Sudah terbaru' }));
    setup({
      app: { update },
      bundle: {
        status: async () => createFakeBundleStatus({ state: 'error', error: 'APP_TOO_OLD' }),
        sync: async () => createFakeBundleStatus({ state: 'error', error: 'APP_TOO_OLD' }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Perbarui aplikasi' }));
    expect(update).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Sudah terbaru')).toBeInTheDocument();
  });

  test('tombol Inject nonaktif sebelum firmware dipilih dan serial terbaca', async () => {
    setup();
    await screen.findByRole('combobox', { name: 'Merk' });
    expect(injectButton()).toBeDisabled();

    await pickSelect(screen, 'Merk', 'Mikrotik');
    // Serial terbaca dari ping + info perangkat, tetapi firmware belum dipilih.
    expect(await screen.findByText('ABC123')).toBeInTheDocument();
    expect(injectButton()).toBeDisabled();

    await pickSelect(screen, 'Firmware', 'AC 6.x');
    await waitFor(() => expect(injectButton()).toBeEnabled());
  });

  test('Auto Inject meminta konfirmasi hanya saat dinyalakan', async () => {
    setup();
    const checkbox = await screen.findByRole('checkbox', { name: 'Auto Inject' });

    await userEvent.click(checkbox);
    const confirm = await screen.findByRole('alertdialog');
    expect(
      within(confirm).getByText(
        'Harap berhati-hati saat menggunakan "Auto Inject". Pastikan kembali tipe dan firmware cocok dengan perangkat yang akan di Country Lock. Yakin untuk lanjut?',
      ),
    ).toBeInTheDocument();
    // Batal: tidak menyala.
    await userEvent.click(within(confirm).getByRole('button', { name: 'Batal' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(checkbox).not.toBeChecked();

    // Lanjut: menyala.
    await userEvent.click(checkbox);
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Lanjut' }),
    );
    await waitFor(() => expect(checkbox).toBeChecked());

    // Mematikan tanpa konfirmasi.
    await userEvent.click(checkbox);
    await waitFor(() => expect(checkbox).not.toBeChecked());
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  test('inject sukses: dialog progres menutup otomatis 1 dtk setelah sukses dan mencatat baris draft', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { bridge } = setup();
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());

    await userEvent.click(injectButton());
    expect(await screen.findByText('Selesai.')).toBeInTheDocument();
    const dialog = screen.getByRole('dialog');
    // Progres dari jembatan tampil sebagai teks log.
    expect(within(dialog).getByText('Skrip berjalan')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();

    // Draft tercatat hanya setelah inject sukses (serial huruf besar, baris hasil inject Country Lock).
    await waitFor(() => expect(bridge.draftRows).toHaveLength(1));
    expect(bridge.draftRows[0]).toMatchObject({ serial: 'ABC123', source: 'countrylock' });
    expect(bridge.injectRequests[0]).toMatchObject({
      brand: 'mikrotik',
      // Merk profil (bukan hanya driver) ikut dikirim agar proses utama memilih profil yang sama.
      brandId: FAKE_MIKROTIK_BRAND_ID,
      firmwareCode: 'AC',
      // Jembatan bawaan sudah punya kolam kredensial (Task 15): `target` TANPA username/password, proses utama
      // mencoba kandidat sendiri (Task 13).
      target: { ip: '192.168.1.20' },
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // Ringkasan draft di halaman memuat serial yang baru dicatat.
    const draftTable = screen.getByRole('table');
    expect(within(draftTable).getByText('ABC123')).toBeInTheDocument();
  });

  test('inject gagal: dialog tetap terbuka dengan pesan galat', async () => {
    const failure: InjectResult = {
      ok: false,
      stage: 'failed',
      message: 'Perangkat tidak menjawab dalam batas waktu',
    };
    const { bridge } = setup({ inject: { run: async () => failure } });
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());

    await userEvent.click(injectButton());
    expect(await screen.findByText('Gagal.')).toBeInTheDocument();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(failure.message)).toBeInTheDocument();
    expect(bridge.draftRows).toHaveLength(0);

    // Tetap terbuka (tidak menutup sendiri) sampai pengguna menekan Close.
    await new Promise((resolve) => setTimeout(resolve, 1300));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // Tombol Inject aktif lagi (penjaga re-entry dilepas).
    await waitFor(() => expect(injectButton()).toBeEnabled());
  });

  test('selama berjalan tombol Cancel merah memanggil cancel dengan id inject', async () => {
    const gate = deferred<InjectResult>();
    const cancel = vi.fn(async () => {
      gate.resolve({ ok: false, stage: 'cancelled', message: 'Inject dibatalkan' });
    });
    const { bridge } = setup({ inject: { run: () => gate.promise, cancel } });
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());

    await userEvent.click(injectButton());
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Menghubungkan...')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(cancel).toHaveBeenCalledWith(bridge.injectRequests[0]?.id);
    expect(await screen.findByText('Dibatalkan.')).toBeInTheDocument();
  });

  test('Permission denied membuka dialog kredensial berisi kredensial bawaan merk (jembatan tanpa kolam kredensial, Task 15)', async () => {
    const calls: DeviceRequest[] = [];
    const readInfo: QcBridge['device']['readInfo'] = async (req) => {
      calls.push(req);
      return req.password === 'sandi-baru'
        ? { ok: true, info: { model: 'RB941', serial: 'XYZ789', country: 'indonesia' } }
        : { ok: false, error: 'PERMISSION_DENIED' };
    };
    // Dialog kredensial LAMA hanya dibuka bila jembatan belum punya kolam kredensial (`credentials.list`, Task 15):
    // jembatan bawaan sudah "supported", jadi PERMISSION_DENIED di sana menjadi `credentialsExhausted`, bukan dialog.
    setup({ device: { readInfo }, credentials: { list: undefined } });
    await screen.findByRole('combobox', { name: 'Merk' });
    await pickSelect(screen, 'Merk', 'Mikrotik');

    const dialog = await screen.findByRole('alertdialog', { name: /kredensial perangkat/i });
    expect(within(dialog).getByLabelText('Username')).toHaveValue('admin');
    expect(within(dialog).getByLabelText('Password')).toHaveValue(FAKE_BRAND_PASSWORD);
    // Kredensial bawaan pabrik perangkat baru: tampil apa adanya, tidak disamarkan (keputusan pemilik 2026-11-18).
    expect(within(dialog).getByLabelText('Password')).toHaveAttribute('type', 'text');
    // Percobaan pertama memakai kredensial bawaan merk.
    expect(calls[0]).toMatchObject({ username: 'admin', password: FAKE_BRAND_PASSWORD });

    await userEvent.clear(within(dialog).getByLabelText('Password'));
    await userEvent.type(within(dialog).getByLabelText('Password'), 'sandi-baru');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Gunakan' }));

    expect(await screen.findByText('XYZ789')).toBeInTheDocument();
    expect(
      screen.queryByRole('alertdialog', { name: /kredensial perangkat/i }),
    ).not.toBeInTheDocument();
    expect(calls.at(-1)).toMatchObject({ username: 'admin', password: 'sandi-baru' });
  });

  test('kata sandi tidak tampil di log dan dialog progres (jembatan tanpa kolam kredensial, Task 15)', async () => {
    const gate = deferred<InjectResult>();
    const bridgeRef: { current?: ReturnType<typeof createFakeBridge> } = {};
    const run = (req: InjectRequest) => {
      // Simulasi kebocoran: progres memuat sandi mentah (proses utama seharusnya sudah menyamarkan).
      bridgeRef.current?.emitProgress(
        { stage: 'running', message: `login password=${req.target.password} berhasil` },
        req.id,
      );
      return gate.promise;
    };
    // Jembatan tanpa kolam kredensial (Task 15): `target` masih membawa sandi dari renderer, skenario ini
    // menyimulasikan pesan progres yang bocor membawanya mentah (pertahanan berlapis `secretsRef`).
    const bridge = createFakeBridge({ inject: { run }, credentials: { list: undefined } });
    bridgeRef.current = bridge;
    render(<CountryLockPage bridge={bridge} />);
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());

    await userEvent.click(injectButton());
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/login password=\*\*\* berhasil/)).toBeInTheDocument();
    expect(dialog.textContent).not.toContain(FAKE_BRAND_PASSWORD);

    gate.resolve({
      ok: false,
      stage: 'failed',
      message: `Gagal dengan sandi ${FAKE_BRAND_PASSWORD}`,
    });
    expect(await within(dialog).findByText('Gagal.')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(FAKE_BRAND_PASSWORD);
  });

  test('keluaran jembatan dirender sebagai teks, bukan HTML', async () => {
    const gate = deferred<InjectResult>();
    const bridgeRef: { current?: ReturnType<typeof createFakeBridge> } = {};
    const bridge = createFakeBridge({
      inject: {
        run: (req) => {
          bridgeRef.current?.emitProgress(
            { stage: 'running', message: '<img src=x onerror="window.__xss = 1">' },
            req.id,
          );
          return gate.promise;
        },
      },
    });
    bridgeRef.current = bridge;
    render(<CountryLockPage bridge={bridge} />);
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());
    await userEvent.click(injectButton());
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/<img src=x/)).toBeInTheDocument();
    expect(dialog.querySelector('img')).toBeNull();
  });

  test('tanpa hak mencatat: ringkasan draft hanya-baca dengan alasan, tanpa tombol unggah lama', async () => {
    setup();
    expect(await screen.findByText(/Masuk dulu untuk mencatat/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /unggah ke server/i })).toBeNull();
  });
});

describe('ruang kerja dua kolom (mode tunggal)', () => {
  function columns() {
    return {
      controls: document.querySelector('[data-slot="workbench-controls"]') as HTMLElement,
      monitoring: document.querySelector('[data-slot="workbench-monitoring"]') as HTMLElement,
    };
  }

  test('kartu Perangkat dan Koneksi di kolom kontrol; Hasil inject dan draft di kolom pemantauan', async () => {
    setup();
    await screen.findByRole('combobox', { name: 'Merk' });
    const { controls, monitoring } = columns();
    expect(within(controls).getByRole('combobox', { name: 'Merk' })).toBeInTheDocument();
    expect(within(controls).getByRole('button', { name: 'Inject' })).toBeInTheDocument();
    expect(within(controls).getByText('Koneksi')).toBeInTheDocument();
    expect(within(controls).queryByText('Hasil inject')).toBeNull();
    expect(within(monitoring).getByText('Hasil inject')).toBeInTheDocument();
    expect(within(monitoring).getByText('Belum ada inject pada sesi ini')).toBeInTheDocument();
    expect(
      within(monitoring).getByRole('region', { name: 'Draft Serial Number' }),
    ).toBeInTheDocument();
    expect(within(monitoring).queryByRole('combobox', { name: 'Merk' })).toBeNull();
  });

  test('Perangkat terbaca (Model, Serial, Negara, Alamat) tampil di kartu Perangkat kolom kontrol', async () => {
    setup();
    await selectBrandAndFirmware();
    const controls = document.querySelector('[data-slot="workbench-controls"]') as HTMLElement;
    const live = await within(controls).findByRole('region', { name: 'Perangkat terbaca' });
    expect(await within(live).findByText('ABC123')).toBeInTheDocument();
    expect(within(live).getByText('RB941')).toBeInTheDocument();
    expect(within(live).getByText('192.168.1.20')).toBeInTheDocument();
    // Kolom pemantauan tidak menampilkan rincian langsung yang sama sebelum ada inject.
    const monitoring = document.querySelector('[data-slot="workbench-monitoring"]') as HTMLElement;
    expect(within(monitoring).queryByText('ABC123')).toBeNull();
  });

  test('rincian langsung tetap terlihat setelah inject selesai; kartu Hasil inject menyimpan salinan saat mulai', async () => {
    setup();
    await selectBrandAndFirmware();
    const controls = document.querySelector('[data-slot="workbench-controls"]') as HTMLElement;
    const monitoring = document.querySelector('[data-slot="workbench-monitoring"]') as HTMLElement;
    await waitFor(() => expect(injectButton()).toBeEnabled());
    await userEvent.click(injectButton());
    await screen.findByText('Selesai.');
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }),
    );
    // Salinan di kartu Hasil inject (diambil saat inject dimulai); draft di kolom yang sama memuat serial yang sama.
    expect(await within(monitoring).findByText('Berhasil')).toBeInTheDocument();
    const resultCard = within(monitoring)
      .getByText('Hasil inject')
      .closest('[data-slot="card"]') as HTMLElement;
    expect(within(resultCard).getByText('ABC123')).toBeInTheDocument();
    expect(within(resultCard).getByText('RB941')).toBeInTheDocument();
    expect(within(resultCard).getByText('192.168.1.20')).toBeInTheDocument();
    // Perangkat terbaca kembali di kartu Perangkat (pembacaan berikutnya), terpisah dari salinan tadi.
    const live = within(controls).getByRole('region', { name: 'Perangkat terbaca' });
    expect(await within(live).findByText('ABC123')).toBeInTheDocument();
    expect(within(live).getByText('RB941')).toBeInTheDocument();
  });

  test('peringatan sinkron bundel di atas kedua kolom, bukan di dalamnya', async () => {
    setup({
      bundle: {
        status: async () => createFakeBundleStatus({ state: 'error', error: 'UNAVAILABLE' }),
      },
    });
    const title = await screen.findByText('Sinkron bundel belum berhasil');
    const workbench = document.querySelector('[data-slot="workbench"]') as HTMLElement;
    expect(workbench.contains(title)).toBe(false);
    expect(
      title.compareDocumentPosition(workbench) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  test('hasil inject terakhir tampil di kartu Hasil inject (gagal, lalu pesan galat)', async () => {
    const failure: InjectResult = {
      ok: false,
      stage: 'failed',
      message: 'Perangkat tidak menjawab dalam batas waktu',
    };
    setup({ inject: { run: async () => failure } });
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());
    await userEvent.click(injectButton());
    await screen.findByText('Gagal.');
    const monitoring = document.querySelector('[data-slot="workbench-monitoring"]') as HTMLElement;
    expect(within(monitoring).getByText('Gagal')).toBeInTheDocument();
    expect(within(monitoring).getByText(failure.message)).toBeInTheDocument();
    // Info perangkat yang sedang terbaca tampil di kartu itu, lengkap dengan alamat dari bundel.
    expect(within(monitoring).getByText('192.168.1.20')).toBeInTheDocument();
  });
});

describe('penampil web perangkat (jembatan v16, mode tunggal)', () => {
  const openCalls = (bridge: ReturnType<typeof createFakeBridge>) =>
    bridge.deviceWebCalls.filter((call) => call.name === 'open');
  const pickMikrotik = async () => {
    await screen.findByRole('combobox', { name: 'Merk' });
    await pickSelect(screen, 'Merk', 'Mikrotik');
  };

  test('panel di kolom pemantauan di atas daftar; tombol Lihat perangkat di kartu Perangkat dan Hasil inject', async () => {
    setup();
    await screen.findByRole('combobox', { name: 'Merk' });
    const monitoring = document.querySelector('[data-slot="workbench-monitoring"]') as HTMLElement;
    const panel = within(monitoring).getByRole('region', { name: 'Penampil perangkat' });
    const list = monitoring.querySelector('[data-slot="monitoring-list"]') as HTMLElement;
    expect(panel.compareDocumentPosition(list)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(list).getByText('Hasil inject')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Lihat perangkat' })).toHaveLength(2);
  });

  test('Lihat perangkat membuka sasaran merk terpilih saja (tanpa URL atau IP) dan nonaktif tanpa Merk', async () => {
    const { bridge } = setup();
    await screen.findByRole('combobox', { name: 'Merk' });
    for (const button of screen.getAllByRole('button', { name: 'Lihat perangkat' })) {
      expect(button).toBeDisabled();
    }
    await pickSelect(screen, 'Merk', 'Mikrotik');
    const buttons = screen.getAllByRole('button', { name: 'Lihat perangkat' });
    await waitFor(() => expect(buttons[0]).toBeEnabled());
    await userEvent.click(buttons[0] as HTMLElement);
    expect(openCalls(bridge)).toEqual([
      { name: 'open', target: { kind: 'single', brandId: FAKE_MIKROTIK_BRAND_ID } },
    ]);
    expect(JSON.stringify(bridge.deviceWebCalls)).not.toMatch(/https?:|192\.168/);
    // Kartu Hasil inject membuka sasaran yang sama.
    await userEvent.click(buttons[1] as HTMLElement);
    expect(openCalls(bridge)).toHaveLength(2);
  });

  test('selama inject tunggal berjalan tombol Lihat nonaktif dan penampil tak dibuka', async () => {
    const gate = deferred<InjectResult>();
    const { bridge } = setup({ inject: { run: () => gate.promise } });
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());
    await userEvent.click(injectButton());
    await screen.findByText('Menghubungkan...');
    // Dialog progres terbuka (modal): isi halaman disembunyikan dari pohon aksesibilitas.
    for (const button of screen.getAllByRole('button', { name: 'Lihat perangkat', hidden: true })) {
      expect(button).toBeDisabled();
    }
    expect(openCalls(bridge)).toHaveLength(0);
    gate.resolve({ ok: true, stage: 'completed', message: 'Selesai.' });
  });

  test('jembatan lama (v15): tanpa panel dan tanpa tombol Lihat perangkat', async () => {
    const { bridge } = setup({ version: 15 });
    await screen.findByRole('combobox', { name: 'Merk' });
    expect(screen.queryByRole('region', { name: 'Penampil perangkat' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Lihat perangkat' })).toBeNull();
    expect(bridge.deviceWebCalls).toEqual([]);
  });

  test('Lihat perangkat saat panel dilipat membuka lipatan lalu membuka perangkat', async () => {
    localStorage.setItem('qc.countrylock.workbench', JSON.stringify({ viewerOpen: false }));
    const { bridge } = setup();
    await pickMikrotik();
    expect(screen.getByRole('button', { name: 'Buka penampil' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    const [button] = screen.getAllByRole('button', { name: 'Lihat perangkat' });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button as HTMLElement);
    expect(await screen.findByRole('button', { name: 'Lipat penampil' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(openCalls(bridge)).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem('qc.countrylock.workbench') ?? 'null')).toEqual({
      viewerOpen: true,
    });
    localStorage.clear();
  });

  test('halaman dilepas menutup penampil', async () => {
    const { bridge, unmount } = setup();
    await screen.findByRole('combobox', { name: 'Merk' });
    unmount();
    expect(bridge.deviceWebCalls).toContainEqual({ name: 'close' });
  });
});

describe('useCountryLock', () => {
  test('loop ping berhenti saat komponen di-unmount', async () => {
    vi.useFakeTimers();
    let pings = 0;
    let reads = 0;
    const bridge = createFakeBridge({
      device: {
        ping: async () => {
          pings += 1;
          return { ok: true, kind: 'success' as const };
        },
        readInfo: async () => {
          reads += 1;
          return { ok: true as const, info: { model: 'M', serial: 'S1', country: 'id' } };
        },
      },
    });
    const { result, unmount } = renderHook(() => useLockWithDraft(bridge));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.bundle).not.toBeNull();
    act(() => result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(pings).toBeGreaterThanOrEqual(3);
    expect(reads).toBe(1);

    unmount();
    const pingsAtUnmount = pings;
    const readsAtUnmount = reads;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(pings).toBe(pingsAtUnmount);
    expect(reads).toBe(readsAtUnmount);
  });

  test('inject mengirim brandId Merk terpilih dan memakai kredensial profil Merk itu (jembatan tanpa kolam kredensial, Task 15)', async () => {
    const base = createFakeBundle();
    const second = {
      ...(base.settings.profiles[0] as ClProfile),
      brandId: 'brand-mikrotik-2',
      username: 'op2',
      password: 'pw2',
    };
    const bundle = {
      ...base,
      settings: { ...base.settings, profiles: [...base.settings.profiles, second] },
      firmwares: [
        ...base.firmwares,
        { brandId: 'brand-mikrotik-2', code: 'AC', label: 'AC 6.x', scriptPath: 'M2/ac.txt' },
      ],
    };
    // Jembatan tanpa kolam kredensial (Task 15): renderer tetap mengirim kredensial profil Merk apa adanya.
    const bridge = createFakeBridge({
      bundle: { get: async () => bundle },
      credentials: { list: undefined },
    });
    const { result } = renderHook(() => useLockWithDraft(bridge));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    act(() => result.current.actions.select('brand-mikrotik-2', null));
    act(() =>
      result.current.actions.selectTipe({
        id: 't1',
        brand: 'Mikrotik',
        brandId: 'brand-mikrotik-2',
        model: 'RB-2',
        firmware: 'AC',
        aliases: [],
        businessUnits: [],
        stickerIds: [],
        stickerPhotos: [],
      } as CatalogItemDto),
    );
    await waitFor(() => expect(result.current.state.serial).toBe('ABC123'));
    expect(result.current.profile?.brandId).toBe('brand-mikrotik-2');
    act(() => result.current.actions.inject());
    await waitFor(() => expect(bridge.injectRequests).toHaveLength(1));
    expect(bridge.injectRequests[0]).toMatchObject({
      brandId: 'brand-mikrotik-2',
      firmwareCode: 'AC',
      target: { username: 'op2', password: 'pw2' },
    });
  });

  test('kredensial bawaan mengikuti Merk terpilih; ketikan Merk lama tidak terbawa', async () => {
    const bridge = createFakeBridge({ bundle: { get: async () => twoMikrotik() } });
    const { result } = renderHook(() => useLockWithDraft(bridge));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    const username = () => {
      act(() => result.current.actions.openCredentials());
      const value = result.current.credentialPrompt?.username;
      act(() => result.current.actions.dismissCredentials());
      return value;
    };

    act(() => result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, null));
    expect(username()).toBe('admin');
    act(() => result.current.actions.submitCredentials('milik-operator', 'rahasia'));
    act(() => result.current.actions.select(SECOND_BRAND, null));
    expect(result.current.profile?.brandId).toBe(SECOND_BRAND);
    expect(username()).toBe('op2');
    act(() => result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, null));
    expect(username()).toBe('admin');
  });

  test('Tipe yang firmwarenya belum diisi tetap memakai profil dan kredensial Merk terpilih', async () => {
    const bridge = createFakeBridge({ bundle: { get: async () => twoMikrotik() } });
    const { result } = renderHook(() => useLockWithDraft(bridge));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    act(() => result.current.actions.select(SECOND_BRAND, null));
    act(() =>
      result.current.actions.selectTipe(mikrotikTipe({ brandId: SECOND_BRAND, firmware: '' })),
    );
    expect(result.current.tipe?.application.ok).toBe(false);
    expect(result.current.profile?.brandId).toBe(SECOND_BRAND);
    act(() => result.current.actions.openCredentials());
    expect(result.current.credentialPrompt?.username).toBe('op2');
  });

  test('ganti Merk berdriver sama membuang Tipe dan serial perangkat lama; Tipe Merk lain ditolak', async () => {
    const bridge = createFakeBridge({
      bundle: { get: async () => twoMikrotik() },
      device: { readInfo: onlyAdminReads },
      // onlyAdminReads membaca username yang dikirim renderer; jembatan tanpa kolam kredensial (Task 15) tetap
      // mengirimkannya seperti perilaku lama.
      credentials: { list: undefined },
    });
    const { result } = renderHook(() => useLockWithDraft(bridge));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    act(() => result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, null));
    act(() => result.current.actions.selectTipe(mikrotikTipe({})));
    expect(result.current.tipe).not.toBeNull();
    await waitFor(() => expect(result.current.state.serial).toBe('LAMA1'));

    act(() => result.current.actions.select(SECOND_BRAND, null));
    expect(result.current.tipe).toBeNull();
    expect(result.current.state.firmwareCode).toBeNull();
    expect(result.current.state.serial).toBe('');
    expect(result.current.info).toBeNull();
    act(() => result.current.actions.selectTipe(mikrotikTipe({ brandId: FAKE_MIKROTIK_BRAND_ID })));
    expect(result.current.tipe).toBeNull();
  });

  test('kredensial ketikan operator bertahan selama profilnya sama', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useLockWithDraft(bridge));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    act(() => result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    act(() => result.current.actions.submitCredentials('milik-operator', 'rahasia'));
    act(() => result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'WA'));
    bridge.setBundle(createFakeBundle({ number: 2 }));
    act(() => bridge.emitBundle({ state: 'ok', activeNumber: 2 }));
    await waitFor(() => expect(result.current.bundle?.number).toBe(2));
    act(() => result.current.actions.openCredentials());
    expect(result.current.credentialPrompt?.username).toBe('milik-operator');
  });

  test('bundel berganti nomor: Tipe, firmware, dan kredensial disegarkan', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useLockWithDraft(bridge));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    act(() => result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, null));
    act(() => result.current.actions.selectTipe(mikrotikTipe({})));
    expect(result.current.state.firmwareCode).toBe('AC');

    // Nomor 2: firmware AC ditarik dan sandi bawaan Mikrotik diganti.
    const base = createFakeBundle({ number: 2 });
    const profiles = base.settings.profiles.map((p) =>
      p.driver === 'mikrotik' ? { ...p, password: 'sandi-nomor-2' } : p,
    );
    const next = {
      ...base,
      settings: { ...base.settings, profiles },
      firmwares: base.firmwares.filter((f) => f.code !== 'AC'),
    };
    bridge.setBundle(next);
    act(() => bridge.emitBundle({ state: 'ok', activeNumber: 2 }));
    await waitFor(() => expect(result.current.bundle?.number).toBe(2));
    await waitFor(() => expect(result.current.state.firmwareCode).toBeNull());
    expect(result.current.tipe?.application.ok).toBe(false);
    act(() => result.current.actions.openCredentials());
    expect(result.current.credentialPrompt?.password).toBe('sandi-nomor-2');
    act(() => result.current.actions.dismissCredentials());

    // Nomor 3: AC kembali -> Tipe mengisi firmware lagi.
    bridge.setBundle(createFakeBundle({ number: 3 }));
    act(() => bridge.emitBundle({ state: 'ok', activeNumber: 3 }));
    await waitFor(() => expect(result.current.state.firmwareCode).toBe('AC'));
    expect(result.current.tipe?.application.ok).toBe(true);
  });

  test('bundel berganti nomor: firmware pilihan manual yang sudah tak ada dikosongkan', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useLockWithDraft(bridge));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    act(() => result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'WA'));
    const base = createFakeBundle({ number: 2 });
    bridge.setBundle({ ...base, firmwares: base.firmwares.filter((f) => f.code !== 'WA') });
    act(() => bridge.emitBundle({ state: 'ok', activeNumber: 2 }));
    await waitFor(() => expect(result.current.state.firmwareCode).toBeNull());
    expect(result.current.state.brand).toBe('mikrotik');
  });

  test.each([
    ['firmware dari Tipe', {}, null],
    ['firmware dipilih manual', { firmware: '' }, 'AC'],
  ])(
    'Merk terpilih hilang dari bundel baru: Merk, Tipe, dan %s dikosongkan; profil lain tak dipakai',
    async (_name, patch, manual) => {
      const bridge = createFakeBridge();
      bridge.setBundle(twoMikrotik());
      const { result } = renderHook(() => useLockWithDraft(bridge));
      await waitFor(() => expect(result.current.bundle).not.toBeNull());
      act(() => result.current.actions.select(SECOND_BRAND, null));
      act(() =>
        result.current.actions.selectTipe(mikrotikTipe({ brandId: SECOND_BRAND, ...patch })),
      );
      if (manual) act(() => result.current.actions.select(SECOND_BRAND, manual));
      expect(result.current.state.firmwareCode).toBe('AC');
      expect(result.current.profile?.brandId).toBe(SECOND_BRAND);

      bridge.setBundle(createFakeBundle({ number: 2 }));
      act(() => bridge.emitBundle({ state: 'ok', activeNumber: 2 }));
      await waitFor(() => expect(result.current.brandId).toBeNull());
      expect(result.current.tipe).toBeNull();
      expect(result.current.profile).toBeNull();
      expect(result.current.state.firmwareCode).toBeNull();
      act(() => result.current.actions.inject());
      expect(bridge.injectRequests).toHaveLength(0);
      act(() => result.current.actions.openCredentials());
      expect(result.current.credentialPrompt?.username).toBe('');
    },
  );

  test('penjaga re-entry: dua panggilan inject beruntun hanya menjalankan satu inject', async () => {
    const gate = deferred<InjectResult>();
    const run = vi.fn((_req: InjectRequest) => gate.promise);
    const bridge = createFakeBridge({ inject: { run } });
    const { result } = renderHook(() => useLockWithDraft(bridge));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    act(() => result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    await waitFor(() => expect(result.current.state.serial).toBe('ABC123'));

    act(() => {
      result.current.actions.inject();
      result.current.actions.inject();
    });
    expect(run).toHaveBeenCalledTimes(1);
    await act(async () => {
      gate.resolve({ ok: true, stage: 'completed', message: 'Inject selesai' });
    });
  });

  test('Auto Inject menjalankan inject sekali untuk serial baru dan tidak mengulang serial tercatat', async () => {
    const run = vi.fn(
      async (_req: InjectRequest): Promise<InjectResult> => ({
        ok: true,
        stage: 'completed',
        message: 'Inject selesai',
      }),
    );
    const bridge = createFakeBridge({ inject: { run } });
    const { result } = renderHook(() => useLockWithDraft(bridge));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    act(() => result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    await waitFor(() => expect(result.current.state.serial).toBe('ABC123'));
    act(() => result.current.actions.toggleAuto(true));

    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.draft.rows).toHaveLength(1));
    // Perangkat yang sama terbaca lagi setelah inject: sudah tercatat, tidak di-inject ulang.
    await waitFor(() => expect(result.current.state.serial).toBe('ABC123'));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('Country Lock dikunci selama bundel diunduh', () => {
  const HOLD = /Bundel Country Lock sedang diunduh\. Inject dapat dipakai lagi setelah selesai\./;

  async function readyToInject() {
    const view = setup();
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());
    return view;
  }

  async function startDownload(
    bridge: ReturnType<typeof createFakeBridge>,
    phase: 'download' | 'verify' | 'activate' = 'download',
  ) {
    act(() => bridge.emitBundle({ state: 'syncing', phase }));
    await userEvent.click(await screen.findByRole('button', { name: 'Jalankan di background' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  }

  test.each(['download', 'verify', 'activate'] as const)(
    'fase %s: Inject nonaktif dengan alasan, juga setelah Jalankan di background',
    async (phase) => {
      const { bridge } = await readyToInject();
      await startDownload(bridge, phase);
      expect(injectButton()).toBeDisabled();
      expect(screen.getByText(HOLD)).toBeInTheDocument();
    },
  );

  test('pemeriksaan manifest tidak mengunci', async () => {
    const { bridge } = await readyToInject();
    act(() => bridge.emitBundle({ state: 'syncing', phase: 'manifest' }));
    expect(injectButton()).toBeEnabled();
    expect(screen.queryByText(HOLD)).toBeNull();
  });

  test.each([
    { state: 'ok', error: null },
    { state: 'error', error: 'DISK' },
    { state: 'disabled', error: null },
    { state: 'idle', error: null },
  ] as const)('keadaan akhir $state melepas kunci', async (end) => {
    const { bridge } = await readyToInject();
    await startDownload(bridge);
    expect(injectButton()).toBeDisabled();
    act(() => bridge.emitBundle({ ...end, phase: null }));
    await waitFor(() => expect(injectButton()).toBeEnabled());
    expect(screen.queryByText(HOLD)).toBeNull();
  });

  test('halaman dibuka lagi saat unduhan berjalan: tetap terkunci', async () => {
    const bridge = createFakeBridge();
    bridge.emitBundle({ state: 'syncing', phase: 'download' });
    render(<CountryLockPage bridge={bridge} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Jalankan di background' }));
    await selectBrandAndFirmware();
    expect(await screen.findByText('ABC123')).toBeInTheDocument();
    expect(injectButton()).toBeDisabled();
    expect(screen.getByText(HOLD)).toBeInTheDocument();
  });

  test('Auto Inject menunggu unduhan selesai', async () => {
    const bridge = createFakeBridge();
    render(<CountryLockPage bridge={bridge} />);
    await screen.findByRole('combobox', { name: 'Merk' });
    await startDownload(bridge);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Auto Inject' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Lanjut' }));
    await selectBrandAndFirmware();
    expect(await screen.findByText('ABC123')).toBeInTheDocument();
    expect(bridge.injectRequests).toHaveLength(0);
    act(() => bridge.emitBundle({ state: 'ok', phase: null }));
    await waitFor(() => expect(bridge.injectRequests).toHaveLength(1));
  });
});

describe('Country Lock dikunci selama jaringan komputer belum sesuai', () => {
  const NET =
    'Kabel Ethernet di adapter Ethernet tidak tersambung. Sambungkan kabel ke router lalu periksa lagi.';
  const cable = (bridge: ReturnType<typeof createFakeBridge>) =>
    bridge.emitNetwork({
      held: NET,
      verdict: { ...bridge.networkState.verdict, kind: 'cable', message: NET },
    });
  const releaseNetwork = (bridge: ReturnType<typeof createFakeBridge>) =>
    bridge.emitNetwork({
      held: null,
      verdict: {
        ...bridge.networkState.verdict,
        kind: 'ok',
        message: 'Jaringan komputer sudah sesuai.',
      },
    });

  async function readyToInject(bridge: ReturnType<typeof createFakeBridge>) {
    render(<CountryLockPage bridge={bridge} />);
    await selectBrandAndFirmware();
    expect(await screen.findByText('ABC123')).toBeInTheDocument();
  }

  test('Inject nonaktif dengan alasan jaringan; aktif lagi setelah jaringan sesuai', async () => {
    const bridge = createFakeBridge();
    cable(bridge);
    await readyToInject(bridge);
    expect(injectButton()).toBeDisabled();
    expect(screen.getAllByText(NET).length).toBeGreaterThan(0);
    act(() => releaseNetwork(bridge));
    await waitFor(() => expect(injectButton()).toBeEnabled());
  });

  test('unduhan bundel didahulukan atas jaringan, dan jaringan atas draft', async () => {
    const bridge = createFakeBridge();
    cable(bridge);
    await readyToInject(bridge);
    act(() => bridge.emitBundle({ state: 'syncing', phase: 'download' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Jalankan di background' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByText(/Bundel Country Lock sedang diunduh/)).toBeInTheDocument();
    act(() => bridge.emitBundle({ state: 'ok', phase: null }));
    await waitFor(() => expect(screen.getAllByText(NET).length).toBeGreaterThan(0));
  });

  test('Auto Inject menunggu jaringan sesuai', async () => {
    const bridge = createFakeBridge();
    cable(bridge);
    render(<CountryLockPage bridge={bridge} />);
    await screen.findByRole('combobox', { name: 'Merk' });
    await userEvent.click(screen.getByRole('checkbox', { name: 'Auto Inject' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Lanjut' }));
    await selectBrandAndFirmware();
    expect(await screen.findByText('ABC123')).toBeInTheDocument();
    expect(bridge.injectRequests).toHaveLength(0);
    act(() => releaseNetwork(bridge));
    await waitFor(() => expect(bridge.injectRequests).toHaveLength(1));
  });

  test('jembatan lama (v13): tanpa kartu dan tanpa gerbang', async () => {
    const bridge = createFakeBridge({ version: 13 });
    cable(bridge);
    await readyToInject(bridge);
    await waitFor(() => expect(injectButton()).toBeEnabled());
    expect(screen.queryByRole('button', { name: 'Periksa lagi' })).toBeNull();
    expect(bridge.networkCalls.status).toBe(0);
  });

  test('kartu jaringan tampil di mode tunggal dan Multi', async () => {
    const bridge = createFakeBridge();
    render(<CountryLockPage bridge={bridge} />);
    // Tombol kartu Jaringan bernama persis "Periksa lagi"; tombol kartu Router bernama "Periksa lagi router".
    expect(await screen.findByRole('button', { name: 'Periksa lagi' })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Multi-Device' }));
    expect(await screen.findByRole('button', { name: 'Periksa lagi' })).toBeInTheDocument();
  });

  test('kartu Router tampil tepat di bawah kartu Jaringan; jembatan v14 tanpa kartu Router', async () => {
    const bridge = createFakeBridge();
    render(<CountryLockPage bridge={bridge} />);
    const network = await screen.findByText('Jaringan komputer');
    const router = await screen.findByText('Router jump');
    expect(network.compareDocumentPosition(router) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText('Router terhubung')).toBeInTheDocument();
  });

  test('jembatan v14: tanpa kartu Router dan tanpa memanggil router', async () => {
    const bridge = createFakeBridge({ version: 14 });
    render(<CountryLockPage bridge={bridge} />);
    expect(await screen.findByRole('button', { name: 'Periksa lagi' })).toBeInTheDocument();
    expect(screen.queryByText('Router jump')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Periksa lagi router' })).toBeNull();
    expect(bridge.routerCalls.status).toBe(0);
    expect(bridge.routerCalls.check).toBe(0);
  });

  test('tanpa bundel jaringan: kartu tak tampil dan tak menahan', async () => {
    const bridge = createFakeBridge();
    bridge.emitNetwork({
      held: null,
      expected: null,
      verdict: { ...bridge.networkState.verdict, kind: 'no-bundle' },
    });
    bridge.emitRouter({ verdict: { kind: 'no-bundle', message: 'Belum ada bundel aktif' } });
    await readyToInject(bridge);
    expect(screen.queryByRole('button', { name: 'Periksa lagi' })).toBeNull();
    await waitFor(() => expect(injectButton()).toBeEnabled());
  });
});

describe('pilihan Merk mengikuti profil bundel', () => {
  const merk = () => screen.getByRole('combobox', { name: 'Merk' });
  const combo = (name: string) => screen.getByRole('combobox', { name });

  async function pick(field: string, option: string) {
    await waitFor(async () => expect(await linkOptionNames(screen, field)).toContain(option));
    await pickLink(screen, field, option);
  }

  test('pilihan Merk berisi Merk yang punya profil, bukan nama cara inject', async () => {
    setup({ bundle: { get: async () => twoMikrotik() }, catalog: namedCatalog });
    await screen.findByRole('combobox', { name: 'Merk' });
    await waitFor(async () =>
      expect(await linkOptionNames(screen, 'Merk')).toEqual(['Router A', 'Router B', 'Ubiquiti']),
    );
    expect(merk()).toHaveValue('');
  });

  test('ganti Merk berdriver sama mengosongkan Tipe dan Firmware, mengganti kredensial bawaan, dan membuang info perangkat lama', async () => {
    setup({
      bundle: { get: async () => twoMikrotik() },
      catalog: namedCatalog,
      device: { readInfo: onlyAdminReads },
      // onlyAdminReads membaca username yang dikirim renderer; jembatan tanpa kolam kredensial (Task 15) tetap
      // mengirimkannya seperti perilaku lama.
      credentials: { list: undefined },
    });
    await screen.findByRole('combobox', { name: 'Merk' });
    await pick('Merk', 'Router A');
    await pick('Tipe', 'RB-1');
    expect(combo('Firmware')).toHaveValue('AC 6.x');
    expect(await screen.findByText('LAMA1')).toBeInTheDocument();

    await pick('Merk', 'Router B');
    expect(merk()).toHaveValue('Router B');
    expect(combo('Tipe')).toHaveValue('');
    expect(combo('Firmware')).toHaveValue('');
    expect(screen.queryByText('LAMA1')).toBeNull();
    expect(await linkOptionNames(screen, 'Tipe')).toEqual(['RB-2']);
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Kredensial' }));
    const dialog = await screen.findByRole('alertdialog', { name: /kredensial perangkat/i });
    expect(within(dialog).getByDisplayValue('op2')).toBeInTheDocument();
  });

  test('Merk terpilih hilang dari bundel baru: Merk, Tipe, Firmware kosong dan Inject nonaktif', async () => {
    const bridge = createFakeBridge({ catalog: namedCatalog });
    bridge.setBundle(twoMikrotik());
    render(<CountryLockPage bridge={bridge} />);
    await screen.findByRole('combobox', { name: 'Merk' });
    await pick('Merk', 'Router B');
    await pick('Tipe', 'RB-2');
    expect(combo('Firmware')).toHaveValue('AC 6.x');

    bridge.setBundle(createFakeBundle({ number: 2 }));
    act(() => bridge.emitBundle({ state: 'ok', activeNumber: 2 }));
    await waitFor(() => expect(merk()).toHaveValue(''));
    expect(combo('Tipe')).toHaveValue('');
    expect(combo('Firmware')).toHaveValue('');
    expect(injectButton()).toBeDisabled();
    expect(screen.getByText(/Wajib diisi sebelum inject: Merk/)).toBeInTheDocument();
  });

  test('inject mengirim brandId Merk terpilih, juga tanpa Tipe', async () => {
    const { bridge } = setup({ bundle: { get: async () => twoMikrotik() } });
    await screen.findByRole('combobox', { name: 'Merk' });
    await pick('Merk', 'Mikrotik (2)');
    await pickSelect(screen, 'Firmware', 'ZZ');
    await waitFor(() => expect(injectButton()).toBeEnabled());
    await userEvent.click(injectButton());
    await waitFor(() => expect(bridge.injectRequests).toHaveLength(1));
    expect(bridge.injectRequests[0]).toMatchObject({ brandId: SECOND_BRAND, firmwareCode: 'ZZ' });
  });
});
