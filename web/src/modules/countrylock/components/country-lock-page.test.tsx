import type {
  DeviceRequest,
  InjectRequest,
  InjectResult,
  QcBridge,
} from '@countrylock/bridge-contract';
import type { ClProfile } from '@shared/countrylock-bundle';
import type { CatalogItemDto } from '@shared/desktop-catalog';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { pickSelect } from '@/test/link-field';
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
      target: { ip: '192.168.1.20', username: 'admin', password: FAKE_BRAND_PASSWORD },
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

  test('Permission denied membuka dialog kredensial berisi kredensial bawaan merk', async () => {
    const calls: DeviceRequest[] = [];
    const readInfo: QcBridge['device']['readInfo'] = async (req) => {
      calls.push(req);
      return req.password === 'sandi-baru'
        ? { ok: true, info: { model: 'RB941', serial: 'XYZ789', country: 'indonesia' } }
        : { ok: false, error: 'PERMISSION_DENIED' };
    };
    setup({ device: { readInfo } });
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

  test('kata sandi tidak tampil di log dan dialog progres', async () => {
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
    const bridge = createFakeBridge({ inject: { run } });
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
    act(() => result.current.actions.select('mikrotik', 'AC'));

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

  test('inject mengirim brandId Merk Tipe terpilih dan memakai kredensial profil Merk itu', async () => {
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
    const bridge = createFakeBridge({ bundle: { get: async () => bundle } });
    const { result } = renderHook(() => useLockWithDraft(bridge));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    act(() => result.current.actions.select('mikrotik', null));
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

  test('kredensial bawaan mengikuti profil efektif: Tipe dilepas dan firmware manual Merk kedua', async () => {
    const bridge = createFakeBridge({ bundle: { get: async () => twoMikrotik() } });
    const { result } = renderHook(() => useLockWithDraft(bridge));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    const username = () => {
      act(() => result.current.actions.openCredentials());
      const value = result.current.credentialPrompt?.username;
      act(() => result.current.actions.dismissCredentials());
      return value;
    };

    act(() => result.current.actions.select('mikrotik', null));
    expect(username()).toBe('admin');
    // A -> B -> A lewat Tipe.
    act(() => result.current.actions.selectTipe(mikrotikTipe({ brandId: SECOND_BRAND })));
    expect(username()).toBe('op2');
    act(() => result.current.actions.selectTipe(null));
    act(() => result.current.actions.select('mikrotik', null));
    expect(username()).toBe('admin');
    // Firmware manual yang hanya dimiliki Merk kedua.
    act(() => result.current.actions.select('mikrotik', 'ZZ'));
    expect(result.current.profile?.brandId).toBe(SECOND_BRAND);
    expect(username()).toBe('op2');
    act(() => result.current.actions.select('mikrotik', 'WA'));
    expect(username()).toBe('admin');
  });

  test('Tipe yang firmwarenya belum diisi tetap memakai profil, kredensial, dan firmware Merknya', async () => {
    const bridge = createFakeBridge({ bundle: { get: async () => twoMikrotik() } });
    const { result } = renderHook(() => useLockWithDraft(bridge));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    act(() => result.current.actions.select('mikrotik', null));
    act(() =>
      result.current.actions.selectTipe(mikrotikTipe({ brandId: SECOND_BRAND, firmware: '' })),
    );
    expect(result.current.profile?.brandId).toBe(SECOND_BRAND);
    act(() => result.current.actions.openCredentials());
    expect(result.current.credentialPrompt?.username).toBe('op2');
  });

  test('kredensial ketikan operator bertahan selama profilnya sama', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useLockWithDraft(bridge));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    act(() => result.current.actions.select('mikrotik', 'AC'));
    act(() => result.current.actions.submitCredentials('milik-operator', 'rahasia'));
    act(() => result.current.actions.select('mikrotik', 'WA'));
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
    act(() => result.current.actions.select('mikrotik', null));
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
    act(() => result.current.actions.select('mikrotik', 'WA'));
    const base = createFakeBundle({ number: 2 });
    bridge.setBundle({ ...base, firmwares: base.firmwares.filter((f) => f.code !== 'WA') });
    act(() => bridge.emitBundle({ state: 'ok', activeNumber: 2 }));
    await waitFor(() => expect(result.current.state.firmwareCode).toBeNull());
    expect(result.current.state.brand).toBe('mikrotik');
  });

  test.each([
    ['firmware dari Tipe', { brandId: SECOND_BRAND }, null],
    [
      'firmware dipilih manual dari daftar Merk Tipe',
      { brandId: SECOND_BRAND, firmware: '' },
      'AC',
    ],
  ])(
    'Merk Tipe hilang di bundel baru: Tipe dan %s dibuang, profil lain tak dipakai diam-diam',
    async (_name, patch, manual) => {
      const bridge = createFakeBridge();
      bridge.setBundle(twoMikrotik());
      const { result } = renderHook(() => useLockWithDraft(bridge));
      await waitFor(() => expect(result.current.bundle).not.toBeNull());
      act(() => result.current.actions.select('mikrotik', null));
      act(() => result.current.actions.selectTipe(mikrotikTipe(patch)));
      if (manual) act(() => result.current.actions.select('mikrotik', manual));
      expect(result.current.state.firmwareCode).toBe('AC');
      expect(result.current.profile?.brandId).toBe(SECOND_BRAND);

      bridge.setBundle(createFakeBundle({ number: 2 }));
      act(() => bridge.emitBundle({ state: 'ok', activeNumber: 2 }));
      await waitFor(() => expect(result.current.tipe).toBeNull());
      expect(result.current.state.brand).toBe('mikrotik');
      expect(result.current.state.firmwareCode).toBeNull();
      act(() => result.current.actions.inject());
      expect(bridge.injectRequests).toHaveLength(0);
      act(() => result.current.actions.openCredentials());
      expect(result.current.credentialPrompt?.username).toBe('admin');
    },
  );

  test('penjaga re-entry: dua panggilan inject beruntun hanya menjalankan satu inject', async () => {
    const gate = deferred<InjectResult>();
    const run = vi.fn((_req: InjectRequest) => gate.promise);
    const bridge = createFakeBridge({ inject: { run } });
    const { result } = renderHook(() => useLockWithDraft(bridge));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    act(() => result.current.actions.select('mikrotik', 'AC'));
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
    act(() => result.current.actions.select('mikrotik', 'AC'));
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
