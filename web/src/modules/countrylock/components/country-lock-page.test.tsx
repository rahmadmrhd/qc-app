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
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { resetBusyForTests } from '@/app/pwa/busy';
import { isSafeToReload } from '@/app/pwa/safe-reload';
import { HeaderSlotProvider, HeaderSlotTarget } from '@/app/shell/header-slot';
import { SidebarProvider } from '@/components/ui/sidebar';
import { linkOptionNames, pickLink, pickSelect } from '@/test/link-field';
import {
  createFakeBridge,
  createFakeBundle,
  createFakeBundleStatus,
  createFakeMultiDevice,
  FAKE_BRAND_PASSWORD,
  FAKE_MIKROTIK_BRAND_ID,
  type FakeOverrides,
} from '../fake-bridge';
import { LAYOUT_KEY_PREFIX } from '../lib/layout-prefs';
import { useCountryLock } from '../use-country-lock';
import { useDraftRows } from '../use-draft-rows';
import { pageWithRuntime } from './test-page';

// jsdom tak punya kanvas: xterm diganti tiruan kosong.
vi.mock('../lib/terminal-xterm', () => ({
  createXterm: () => ({
    term: {
      cols: 80,
      rows: 24,
      open: () => {},
      onData: () => {},
      onResize: () => {},
      write: () => {},
      reset: () => {},
      focus: () => {},
      dispose: () => {},
    },
    fit: { fit: () => {} },
  }),
}));

// Dibersihkan SEBELUM tes: catatan perangkat ditulis saat halaman dilepas, sesudah `afterEach` berkas ini.
beforeEach(() => {
  localStorage.clear();
  // Sebagian tes sengaja membiarkan inject tak pernah selesai: penanda sibuknya tidak boleh terbawa.
  resetBusyForTests();
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

/** Hook inject dengan draft nyata (seperti dipasang halaman); `draft` ikut dikembalikan untuk diperiksa. */
function useLockWithDraft(bridge: QcBridge) {
  const draft = useDraftRows(bridge);
  return { ...useCountryLock(bridge, draft), draft };
}

// NavControls (saklar mode, menu Layout, palet perintah) dititipkan ke navbar lewat `HeaderSlot` (portal): tanpa
// `HeaderSlotTarget` yang terpasang, `HeaderSlot` tidak merender apa pun (lihat `app/shell/header-slot.tsx`). Setiap
// render halaman di tes ini wajib lewat `renderPage`, bukan `render(<CountryLockPage .../>)` langsung.
//
// Gerbang inject G4 (Task 4, langkah 4): `createFakeRouterStatus()` BAWAAN punya `marker: 'none'` (router baru,
// belum pernah ditandai -- disengaja oleh tes `router-card.test.tsx` yang menguji label itu), yang kini MEMBLOKIR
// Inject lewat G4. Mayoritas tes di berkas ini mendahului fitur G4 dan tidak menguji perilaku router sama sekali,
// jadi di sini (bukan di `fake-bridge.ts`, yang dipakai bersama) marker `'none'` yang MASIH bawaan (belum diubah
// pemanggil lewat `bridge.emitRouter` SEBELUM `renderPage`, mis. `verdict: 'no-bundle'` di baris 1548) dinaikkan
// jadi `'in-sync'`: router sudah dianggap sinkron, tidak memblokir apa pun. Tes yang MEMANG menguji G4 (describe
// baru di bawah) memanggil `bridge.emitRouter` SENDIRI SETELAH `renderPage` untuk mengubahnya ke `'out-of-sync'`.
function renderPage(bridge: ReturnType<typeof createFakeBridge>) {
  if (bridge.routerState.router !== null && bridge.routerState.router.marker === 'none') {
    bridge.emitRouter({ router: { ...bridge.routerState.router, marker: 'in-sync' } });
  }
  return render(
    <HeaderSlotProvider>
      <HeaderSlotTarget />
      {pageWithRuntime(bridge)}
    </HeaderSlotProvider>,
  );
}

function setup(overrides: FakeOverrides = {}) {
  const bridge = createFakeBridge(overrides);
  const view = renderPage(bridge);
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

const BU = { id: 'bu1', code: 'BU', name: 'Satu' };

/** Dua Tipe Mikrotik (`P-1` boleh paralel, `S-1` tidak), satu BU, satu lokasi (keduanya terisi sendiri). */
function modeCatalog(parallel = true): DesktopCatalogDto {
  const tipe = (id: string, model: string, parallelInject: boolean) =>
    mikrotikTipe({
      id,
      model,
      brandId: FAKE_MIKROTIK_BRAND_ID,
      parallelInject,
      businessUnits: [BU],
    });
  return {
    ...NAMED,
    items: [tipe('p1', 'P-1', parallel), tipe('s1', 'S-1', false)],
    businessUnits: [BU],
    locations: [{ id: 'loc1', code: 'G1', name: 'Gudang' }],
  };
}

/** Katalog tiruan yang isinya dapat diganti tes; `null` = belum tersinkron. */
function liveCatalog(initial: DesktopCatalogDto | null = modeCatalog()) {
  let current = initial;
  let listener: Parameters<QcBridge['catalog']['onChange']>[0] | undefined;
  const status = {
    state: 'ok' as const,
    itemCount: 2,
    syncedAt: CATALOG_AT,
    error: null,
  };
  return {
    overrides: {
      get: async () => (current ? { catalog: current, syncedAt: CATALOG_AT } : null),
      status: async () => status,
      refresh: async () => status,
      onChange: (cb) => {
        listener = cb;
        return () => undefined;
      },
    } satisfies FakeOverrides['catalog'],
    publish(next: DesktopCatalogDto) {
      current = next;
      act(() => listener?.(status));
    },
  };
}

const combobox = (name: string) => screen.getByRole('combobox', { name });
const modeButton = (name: 'Tunggal' | 'Multi') =>
  within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name });

async function pickTipe(tipe: string) {
  await waitFor(async () => expect(await linkOptionNames(screen, 'Tipe')).toContain(tipe));
  await pickLink(screen, 'Tipe', tipe);
}

async function pickParallel() {
  await screen.findByRole('combobox', { name: 'Merk' });
  await pickSelect(screen, 'Merk', 'Mikrotik');
  await pickTipe('P-1');
}

/** Merk dan Tipe paralel dulu, baru Multi (urutan form, keputusan pemilik 2026-12-31). */
async function openMulti() {
  await pickParallel();
  await userEvent.click(modeButton('Multi'));
  await screen.findByText('Konfigurasi batch');
}

function setupParallel(overrides: FakeOverrides = {}) {
  return setup({ catalog: liveCatalog().overrides, ...overrides });
}

/** Perangkat yang hanya terbaca dengan kredensial Merk pertama. */
async function onlyAdminReads(request: DeviceRequest) {
  return request.username === 'admin'
    ? { ok: true as const, info: { model: 'M', serial: 'LAMA1', country: 'id' } }
    : { ok: false as const, error: 'UNAVAILABLE' as const, message: 'belum siap' };
}

/** Promise yang diselesaikan dari luar (menahan `inject.run` agar progresnya dapat diperiksa). */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/**
 * Membuka tab panel bawah tertentu (Hasil inject/Log/Draft Serial). Nama aksesibel tab "Log" dan
 * "Draft Serial" memuat badge jumlah TANPA spasi di dalamnya (mis. "Log0"), jadi dicocokkan lewat awalan, bukan
 * persis.
 */
async function openBottomTab(name: string) {
  await userEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }));
}

/**
 * Tombol berteks "Layout: <preset>" muncul DUA KALI di halaman: trigger dropdown `NavControls` (menu Layout
 * sesungguhnya, `aria-haspopup="menu"`, lihat `nav-controls.tsx`) dan segmen pintasan `StatusBar` (hanya membuka
 * panel kontrol lewat `statusItem`, BUKAN menu Layout, lihat `country-lock-page.tsx`). Helper ini memilih trigger
 * dropdown yang sebenarnya, bukan segmen status.
 */
function layoutMenuTrigger() {
  const buttons = screen.getAllByRole('button', { name: /^Layout:/ });
  const trigger = buttons.find((button) => button.getAttribute('aria-haspopup') === 'menu');
  if (!trigger) throw new Error('Tombol menu Layout (navbar) tidak ditemukan.');
  return trigger;
}

/**
 * jsdom tidak melakukan tata letak sungguhan: TANPA mock ini, `getBoundingClientRect()` mengembalikan
 * `{top:0,left:0,width:0,height:0,...}` untuk SETIAP elemen. `react-resizable-panels` memasang pendengar
 * `pointerdown` GLOBAL (fase capture, sekali untuk seluruh halaman) yang menghitung posisi pembatas (sash) dari
 * `getBoundingClientRect()` TIAP elemen `[data-panel="true"]` (lihat `or()` di pustaka itu: `z.getBoundingClientRect()`
 * per panel, bukan dari grup). Dengan semua panel berukuran nol di titik yang sama, posisi pembatas yang terhitung
 * SELALU (0,0) — sama dengan titik tengah rect tombol APA PUN yang juga nol (titik yang dipakai `userEvent` untuk
 * klik) — sehingga klik di tombol mana pun di ruang kerja (navbar, toolbar editor) salah dianggap mengenai
 * pembatas dan mencuri fokus ke sash itu SEBELUM dropdown/`aria-pressed` sempat berubah (dibuktikan lewat
 * investigasi Task 9: `document.activeElement` sesudah pointerdown berubah menjadi `[data-slot="workbench-sash"]`,
 * dan `DropdownMenu` Layout tak pernah terbuka). Helper ini memberi TIAP elemen `[data-panel="true"]` kotak NYATA
 * yang berbeda satu sama lain (indeks berurutan, `panelIndex`) agar posisi pembatas yang terhitung dari batas antar
 * panel tak lagi (0,0) dan tak berimpit dengan tombol mana pun; elemen lain tetap memakai `getBoundingClientRect`
 * ASLI (atau `extra` bila diisi, mis. `rangeRef` pada tes rentang).
 */
/**
 * `react-resizable-panels` memasang pendengar `pointerdown` global (fase capture) yang, karena jsdom tak
 * melakukan tata letak sungguhan (semua elemen berukuran nol di titik yang sama), SALAH mendeteksi klik di
 * MANA PUN sebagai mengenai sebuah pembatas (sash) dan memanggil `.focus()` padanya — terbukti dari
 * `document.activeElement` yang berubah menjadi `[data-slot="workbench-sash"]` setelah `pointerdown`, APA PUN
 * ukuran palsu yang diberi ke elemen panel (sudah dicoba dan tak mengubah hasilnya). Akibatnya `DropdownMenu`
 * (Layout) yang baru terbuka langsung dianggap "fokus pindah ke luar" oleh `DismissableLayer` Radix dan menutup
 * diri sendiri SEBELUM tes sempat melihatnya terbuka. Klik biasa (`onClick` polos, mis. saklar mode Tunggal/Multi)
 * tidak terganggu karena peristiwa `click` tetap diteruskan; hanya interaksi yang SENSITIF terhadap fokus (menu
 * Radix) yang terdampak. Perbaikan ini mencegah SASH mengklaim fokus (sebuah no-op pada `.focus()`-nya saja,
 * TIDAK pada elemen lain, jadi fokus menu Radix sendiri tetap berfungsi normal) tanpa menyentuh produksi: ini
 * murni artefak jsdom + pustaka panel yang mengandalkan tata letak nyata, bukan bug di `CountryLockPage`.
 */
/**
 * `react-resizable-panels` memasang pendengar `pointerdown` GLOBAL di `window`/`document` (fase CAPTURE, satu
 * kali per halaman); karena jsdom tak melakukan tata letak sungguhan (semua elemen berukuran nol di titik yang
 * sama), pendengar itu SALAH mendeteksi klik di mana pun sebagai mengenai sebuah pembatas (sash) — terbukti dari
 * `document.activeElement` yang berubah menjadi `[data-slot="workbench-sash"]` setelah `pointerdown`, apa pun
 * ukuran palsu yang diberi lewat mock `getBoundingClientRect` (sudah dicoba per elemen panel dan grup, tak
 * mengubah hasil) — lalu memanggil `e.preventDefault()` pada `pointerdown` SEBELUM event mencapai trigger kita —
 * Radix memeriksa `event.defaultPrevented` di handler pointerdown-nya sendiri dan membatalkan toggle "buka" bila
 * sudah `true`, sehingga `DropdownMenu` (Layout) tak pernah terbuka SAMA SEKALI, apa pun mock geometri yang
 * diberi (sudah dicoba, tak mengubah hasil: `blockSashFocus` saja juga tak cukup karena masalahnya bukan di
 * fokus, melainkan `preventDefault`). Helper ini menolak PENDAFTARAN pendengar itu (dipasang SEBELUM komponen
 * manapun mount, jadi registrasi singleton pustaka itu — yang hanya terjadi sekali per proses tes — tercegat):
 * hanya `pointerdown` CAPTURE di `window`/`document` yang ditolak, pendengar lain (termasuk milik Radix sendiri)
 * tetap terpasang normal. Murni artefak jsdom + pustaka panel; bukan bug produksi.
 */
function suppressGlobalPointerCapture() {
  const original = EventTarget.prototype.addEventListener;
  return vi.spyOn(EventTarget.prototype, 'addEventListener').mockImplementation(function (
    this: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    const capture = typeof options === 'boolean' ? options : options?.capture === true;
    if (type === 'pointerdown' && capture && (this === window || this === document)) {
      return undefined;
    }
    return original.call(this, type, listener, options);
  });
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

  test('peringatan sinkron bundel tampil di atas ruang kerja, bukan di dalamnya (Task 9)', async () => {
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
    // Serial terbaca dari ping + info perangkat, tetapi firmware belum dipilih. "ABC123" juga tampil di tab
    // "Data perangkat" (selalu terpasang, lihat `BottomPanel`): memeriksa semua kemunculan, bukan cuma satu.
    expect((await screen.findAllByText('ABC123')).length).toBeGreaterThan(0);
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

  test('inject sukses: tab Hasil inject menampilkan ringkasan (BUKAN dialog modal, Task 9) dan mencatat baris draft', async () => {
    const { bridge } = setup();
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());

    await userEvent.click(injectButton());
    // Tak ada lagi `InjectProgressDialog` (dihapus Task 9): hasil tampil langsung di panel bawah, non-modal.
    // Pesan bawaan jembatan palsu: "Inject selesai" (lihat `fake-bridge.ts`).
    expect(await screen.findByText('Inject selesai')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // Komunikasi SSH ada di tab Hasil inject; tab Log hanya peristiwa ringkas.
    expect(screen.getByLabelText('Log SSH')).toHaveTextContent('Skrip berjalan');
    await openBottomTab('Log');
    // Baris log satu `<div>` berisi "[jam] host: pesan" sebagai SATU blok teks (bukan elemen terpisah per bagian),
    // jadi dicocokkan lewat substring, bukan teks persis.
    expect(
      within(screen.getByRole('tabpanel', { name: 'Log' })).getByText(/Country berhasil Indonesia/),
    ).toBeInTheDocument();
    expect(screen.getByRole('tabpanel', { name: 'Log' })).not.toHaveTextContent('Skrip berjalan');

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

    // Tidak menutup sendiri (tanpa timer 1 dtk lagi, Task 9): ringkasan tetap tampil tanpa batas.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.getByText('Inject selesai')).toBeInTheDocument();
    // Ringkasan draft di tab "Draft Serial" memuat serial yang baru dicatat.
    await openBottomTab('Draft Serial');
    const draftTable = screen.getByRole('table');
    expect(within(draftTable).getByText('ABC123')).toBeInTheDocument();
  });

  test('inject gagal: pesan galat tampil di tab Hasil inject (bukan dialog), dan tombol Inject aktif lagi', async () => {
    const failure: InjectResult = {
      ok: false,
      stage: 'failed',
      message: 'Perangkat tidak menjawab dalam batas waktu',
    };
    const { bridge } = setup({ inject: { run: async () => failure } });
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());

    await userEvent.click(injectButton());
    expect(await screen.findByText(failure.message)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // Status badge "Gagal" (tanpa titik; label tetap `OUTCOME_STATUS`, lihat `result-panel.tsx`); dicocokkan di
    // dalam tab "Hasil inject" saja karena tab "Data perangkat" (tersembunyi, tetap di DOM) juga dapat menampilkan
    // baris status "Gagal" untuk perangkat yang sama.
    const resultTab = screen.getByRole('region', { name: 'Status inject' });
    expect(within(resultTab).getByText('Gagal')).toBeInTheDocument();
    expect(bridge.draftRows).toHaveLength(0);

    // Tetap tampil (tanpa auto-close); penjaga re-entry sudah dilepas sehingga Inject aktif lagi.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(within(resultTab).getByText(failure.message)).toBeInTheDocument();
    await waitFor(() => expect(injectButton()).toBeEnabled());
  });

  test('selama berjalan tombol "Batalkan inject" memanggil cancel dengan id inject', async () => {
    const gate = deferred<InjectResult>();
    const cancel = vi.fn(async () => {
      gate.resolve({ ok: false, stage: 'cancelled', message: 'Inject dibatalkan' });
    });
    const { bridge } = setup({ inject: { run: () => gate.promise, cancel } });
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());

    await userEvent.click(injectButton());
    const cancelButton = await screen.findByRole('button', { name: 'Batalkan inject' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.click(cancelButton);
    expect(cancel).toHaveBeenCalledWith(bridge.injectRequests[0]?.id);
    expect(await screen.findByText('Inject dibatalkan')).toBeInTheDocument();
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

    // "XYZ789" juga tampil di tab "Data perangkat" (selalu terpasang): memeriksa semua kemunculan.
    await waitFor(() => expect(screen.getAllByText('XYZ789').length).toBeGreaterThan(0));
    expect(
      screen.queryByRole('alertdialog', { name: /kredensial perangkat/i }),
    ).not.toBeInTheDocument();
    expect(calls.at(-1)).toMatchObject({ username: 'admin', password: 'sandi-baru' });
  });

  test('kata sandi tidak tampil di log SSH (jembatan tanpa kolam kredensial, Task 15)', async () => {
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
    renderPage(bridge);
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());

    await userEvent.click(injectButton());
    await openBottomTab('Hasil inject');
    const log = await screen.findByLabelText('Log SSH');
    expect(await within(log).findByText(/login password=\*\*\* berhasil/)).toBeInTheDocument();
    expect(log.textContent).not.toContain(FAKE_BRAND_PASSWORD);

    gate.resolve({
      ok: false,
      stage: 'failed',
      message: `Gagal dengan sandi ${FAKE_BRAND_PASSWORD}`,
    });
    await openBottomTab('Hasil inject');
    // Pesan akhir juga disamarkan (`safeLine`, sama seperti log).
    expect(await screen.findByText('Gagal dengan sandi ***')).toBeInTheDocument();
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
    renderPage(bridge);
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());
    await userEvent.click(injectButton());
    await openBottomTab('Hasil inject');
    const log = await screen.findByLabelText('Log SSH');
    expect(await within(log).findByText(/<img src=x/)).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
  });

  test('tanpa hak mencatat: tab Draft Serial tanpa tombol Catat Serial Number maupun unggah lama', async () => {
    setup();
    await screen.findByRole('combobox', { name: 'Merk' });
    await openBottomTab('Draft Serial');
    expect(screen.queryByRole('button', { name: 'Catat Serial Number' })).toBeNull();
    expect(screen.queryByRole('button', { name: /unggah ke server/i })).toBeNull();
  });
});

describe('ruang kerja gaya editor (Task 9): struktur dasar', () => {
  test('panel kontrol mode Tunggal: "Perangkat target" dan "Kredensial" sebagai daftar, bukan jumlah', async () => {
    setup();
    await screen.findByRole('combobox', { name: 'Merk' });
    expect(screen.getByText('Perangkat target')).toBeInTheDocument();
    expect(screen.getAllByText('Kredensial').length).toBeGreaterThan(0);
    // Daftar kosong (bukan hanya angka "0"): pesan hampa menyebut "kredensial", bukan sekadar hitungan.
    expect(screen.getByText('Belum ada kredensial.')).toBeInTheDocument();
  });

  test('menu Layout memuat 4 centang (termasuk "Panel web") dan tombol palet perintah ada di navbar', async () => {
    const addSpy = suppressGlobalPointerCapture();
    try {
      setup();
      await screen.findByRole('combobox', { name: 'Merk' });
      await userEvent.click(layoutMenuTrigger());
      for (const label of ['Panel kontrol', 'Panel bawah', 'Panel web', 'Bilah status']) {
        expect(
          screen.getByRole('menuitemcheckbox', { name: new RegExp(label) }),
        ).toBeInTheDocument();
      }
      await userEvent.keyboard('{Escape}');
      expect(screen.getByRole('button', { name: 'Palet perintah' })).toBeInTheDocument();
    } finally {
      addSpy.mockRestore();
    }
  });

  test('tombol Sinkronkan sekarang tak lagi inline saat bundel ada: diganti perintah "Sinkron bundel" di palet (Task 9)', async () => {
    const { bridge } = setup();
    await screen.findByRole('combobox', { name: 'Merk' });
    expect(screen.queryByRole('button', { name: 'Sinkronkan sekarang' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Palet perintah' }));
    await userEvent.click(screen.getByText('Sinkron bundel'));
    expect(bridge.bundleCalls.sync).toBeGreaterThan(0);
  });

  test('menonaktifkan "Panel web" menghilangkan region editor pada mode Tunggal; panel bawah mengisi sendirian', async () => {
    const addSpy = suppressGlobalPointerCapture();
    try {
      setup();
      await screen.findByRole('combobox', { name: 'Merk' });
      expect(document.querySelector('[data-slot="workbench-editor"]')).not.toBeNull();
      await userEvent.click(layoutMenuTrigger());
      await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Panel web/ }));
      await userEvent.keyboard('{Escape}');
      await waitFor(() =>
        expect(document.querySelector('[data-slot="workbench-editor"]')).toBeNull(),
      );
      expect(document.querySelector('[data-slot="workbench-bottom"]')).not.toBeNull();
    } finally {
      addSpy.mockRestore();
    }
  });

  test('Panel web dan Panel bawah nonaktif sekaligus pada mode Tunggal: status kosong dengan dua tombol pulihkan', async () => {
    const addSpy = suppressGlobalPointerCapture();
    try {
      setup();
      await screen.findByRole('combobox', { name: 'Merk' });
      await userEvent.click(layoutMenuTrigger());
      await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Panel web/ }));
      await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Panel bawah/ }));
      await userEvent.keyboard('{Escape}');
      expect(await screen.findByText('Semua panel tersembunyi.')).toBeInTheDocument();
      const showWeb = screen.getByRole('button', { name: 'Tampilkan Panel web' });
      const showBottom = screen.getByRole('button', { name: 'Tampilkan Panel bawah' });
      expect(showWeb).toBeInTheDocument();
      expect(showBottom).toBeInTheDocument();
      await userEvent.click(showWeb);
      await waitFor(() =>
        expect(document.querySelector('[data-slot="workbench-editor"]')).not.toBeNull(),
      );
    } finally {
      addSpy.mockRestore();
    }
  });

  test('tombol mata di toolbar editor sama efeknya dengan centang "Panel web" di menu Layout (keduanya showWeb)', async () => {
    const addSpy = suppressGlobalPointerCapture();
    try {
      setup();
      await screen.findByRole('combobox', { name: 'Merk' });
      const eye = screen.getByRole('button', { name: 'Sembunyikan panel web' });
      expect(eye).toHaveAttribute('aria-pressed', 'true');

      await userEvent.click(eye);
      // Pada mode Tunggal, `showWeb=false` MELIPAT seluruh region editor (`showEditorRegion` di
      // `workbench-frame.tsx`), bukan sekadar mengganti label tombolnya — tombol mata (di dalam toolbar editor)
      // ikut hilang dari DOM bersama region itu.
      await waitFor(() =>
        expect(document.querySelector('[data-slot="workbench-editor"]')).toBeNull(),
      );
      await userEvent.click(layoutMenuTrigger());
      expect(screen.getByRole('menuitemcheckbox', { name: /Panel web/ })).toHaveAttribute(
        'aria-checked',
        'false',
      );
      // Menyalakan lewat menu Layout mengembalikan region editor DAN tombol mata ke keadaan semula.
      await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Panel web/ }));
      await userEvent.keyboard('{Escape}');
      await waitFor(() =>
        expect(document.querySelector('[data-slot="workbench-editor"]')).not.toBeNull(),
      );
      expect(screen.getByRole('button', { name: 'Sembunyikan panel web' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    } finally {
      addSpy.mockRestore();
    }
  });

  test('membuka overlay (menu Layout) menyembunyikan panel web perangkat (deviceWeb.setVisible(false))', async () => {
    const addSpy = suppressGlobalPointerCapture();
    // `DeviceWebPanel` hanya memanggil `setVisible(true)` bila badan penampil (`[data-slot="device-web-body"]`)
    // dinilai `geometryOf(...) === 'ok'` (lihat `device-web-panel.tsx`); tanpa mock, jsdom memberi rect nol untuk
    // SEMUA elemen, jadi dianggap `'small'` dan `setVisible` tak pernah dipanggil. Mock DISKRIMINATIF (hanya
    // elemen itu, bukan `mockReturnValue` global seperti tes rentang `small`): memalsukan SEMUA elemen membuat
    // `useWorkbenchRange` (yang juga membaca `getBoundingClientRect` pada ROOT ruang kerja) mengira lebar 800px
    // berarti rentang `small`, menyembunyikan panel kontrol beserta combobox Merk yang dibutuhkan tes ini.
    const original = HTMLElement.prototype.getBoundingClientRect;
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.getAttribute('data-slot') === 'device-web-body') {
          return {
            width: 800,
            height: 600,
            top: 0,
            left: 0,
            right: 800,
            bottom: 600,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return original.call(this);
      });
    try {
      const { bridge } = setup();
      // `pickSelect` memakai `getByRole` SINKRON (lihat `pickLink`, `web/src/test/link-field.ts`): harus menunggu
      // bundel selesai dimuat dulu (placeholder "Memuat bundel Country Lock..." tanpa combobox apa pun).
      await screen.findByRole('combobox', { name: 'Merk' });
      await pickSelect(screen, 'Merk', 'Mikrotik');
      // Perulangan pengukuran (`sync`/`setBounds`) ikut berjalan di `requestAnimationFrame` dan dapat menambah
      // panggilan SETELAH `setVisible`, jadi dicek lewat panggilan `setVisible` TERAKHIR (bukan `.at(-1)` mentah).
      const lastVisible = () =>
        bridge.deviceWebCalls.filter((call) => call.name === 'setVisible').at(-1);
      await waitFor(() => expect(lastVisible()).toEqual({ name: 'setVisible', visible: true }));

      await userEvent.click(layoutMenuTrigger());
      await waitFor(() => expect(lastVisible()).toEqual({ name: 'setVisible', visible: false }));
    } finally {
      rect.mockRestore();
      addSpy.mockRestore();
    }
  });

  // Fix item 3 (putaran perbaikan review): sebelumnya TANPA efek unmount khusus di `DeviceWebPanel`, klik tombol
  // mata toolbar men-UNMOUNT seluruh region editor (`showEditorRegion` -> false pada Tunggal) dalam satu commit,
  // jadi `setVisible(false)` tak pernah terpanggil lewat jalur itu (hanya "by accident" lewat dialog/overlay lain
  // yang sudah memanggilnya). Tes ini membuktikan jalur KLIK TOMBOL MATA sendiri memanggil `setVisible(false)`.
  test('klik tombol mata toolbar: panggilan setVisible TERAKHIR adalah false (fix item 3)', async () => {
    const addSpy = suppressGlobalPointerCapture();
    const original = HTMLElement.prototype.getBoundingClientRect;
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.getAttribute('data-slot') === 'device-web-body') {
          return {
            width: 800,
            height: 600,
            top: 0,
            left: 0,
            right: 800,
            bottom: 600,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return original.call(this);
      });
    try {
      const { bridge } = setup();
      await screen.findByRole('combobox', { name: 'Merk' });
      await pickSelect(screen, 'Merk', 'Mikrotik');
      const lastVisible = () =>
        bridge.deviceWebCalls.filter((call) => call.name === 'setVisible').at(-1);
      await waitFor(() => expect(lastVisible()).toEqual({ name: 'setVisible', visible: true }));

      const eye = screen.getByRole('button', { name: 'Sembunyikan panel web' });
      await userEvent.click(eye);
      await waitFor(() => expect(lastVisible()).toEqual({ name: 'setVisible', visible: false }));
    } finally {
      rect.mockRestore();
      addSpy.mockRestore();
    }
  });

  // Fix item 6 (putaran perbaikan review): `shortcutAction` sudah mengenali `Ctrl+Alt+V` sebagai 'focusViewer'
  // (lihat `use-workbench-shortcuts.test.ts`), tapi sebelumnya TANPA handler terdaftar di halaman ini, jadi
  // pintasannya mati. Tes ini membuktikan jalur ujung-ke-ujung: menekan kombinasi tombol benar-benar menerapkan
  // preset "Fokus penampil" (ditandai di sini lewat "Panel kontrol" yang menjadi tidak tercentang).
  test('Ctrl+Alt+V menerapkan preset "Fokus penampil": Panel kontrol disembunyikan (fix item 6)', async () => {
    const addSpy = suppressGlobalPointerCapture();
    try {
      setup();
      await screen.findByRole('combobox', { name: 'Merk' });
      await userEvent.click(layoutMenuTrigger());
      expect(screen.getByRole('menuitemcheckbox', { name: /Panel kontrol/ })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await userEvent.keyboard('{Escape}');

      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, altKey: true, bubbles: true }),
        );
      });

      await userEvent.click(layoutMenuTrigger());
      expect(screen.getByRole('menuitemcheckbox', { name: /Panel kontrol/ })).toHaveAttribute(
        'aria-checked',
        'false',
      );
    } finally {
      addSpy.mockRestore();
    }
  });

  // Fix item 7 (putaran perbaikan review): `PRESETS['Fokus penampil'].collapseAppSidebar` (Task 9 langkah 3)
  // sebelumnya tak pernah diterapkan di mana pun. Tes ini membungkus halaman dengan `SidebarProvider` SUNGGUHAN
  // (bukan tanpa provider seperti tes lain di berkas ini) untuk membuktikan menerapkan preset itu lewat menu
  // Layout benar-benar memanggil `setOpen(false)` pada sidebar aplikasi, bukan hanya mengubah susunan ruang kerja.
  test('menerapkan preset "Fokus penampil" (menu Layout) melipat sidebar aplikasi (fix item 7)', async () => {
    const addSpy = suppressGlobalPointerCapture();
    try {
      const bridge = createFakeBridge();
      const onOpenChange = vi.fn();
      render(
        <SidebarProvider onOpenChange={onOpenChange}>
          <HeaderSlotProvider>
            <HeaderSlotTarget />
            {pageWithRuntime(bridge)}
          </HeaderSlotProvider>
        </SidebarProvider>,
      );
      await screen.findByRole('combobox', { name: 'Merk' });
      await userEvent.click(layoutMenuTrigger());
      await userEvent.click(screen.getByRole('menuitemradio', { name: 'Fokus penampil' }));
      expect(onOpenChange).toHaveBeenCalledWith(false);
    } finally {
      addSpy.mockRestore();
    }
  });
});

describe('gerbang inject router (G4, langkah 4, Task 4)', () => {
  test('router out-of-sync: tombol Inject (Tunggal) dinonaktifkan dengan teks blokir G4; sinkron hanya dari segmen Router di bilah status, yang menjadi peringatan', async () => {
    const { bridge } = setup();
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());

    act(() => {
      const current = bridge.routerState.router;
      if (current) bridge.emitRouter({ router: { ...current, marker: 'out-of-sync' } });
    });

    await waitFor(() => expect(injectButton()).toBeDisabled());
    expect(screen.getByText('Router belum sinkron dengan konfigurasi terbaru')).toBeInTheDocument();

    expect(screen.queryByRole('button', { name: 'Buka sinkron router' })).toBeNull();
    const segment = screen.getByRole('button', { name: /^Router.*belum sinkron$/ });
    expect(segment).toHaveClass('text-warning-text');
    await userEvent.click(segment);
    await userEvent.click(await screen.findByRole('button', { name: 'Terapkan konfigurasi…' }));
    expect(await screen.findByText(/Terapkan konfigurasi router/)).toBeInTheDocument();
  });

  test('router in-sync: segmen Router di bilah status tanpa peringatan, Inject tidak diblokir karenanya', async () => {
    const { bridge } = setup();
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());

    act(() => {
      const current = bridge.routerState.router;
      if (current) bridge.emitRouter({ router: { ...current, marker: 'in-sync' } });
    });

    expect(injectButton()).toBeEnabled();
    expect(screen.queryByText(/belum sinkron$/)).toBeNull();
  });

  test('router in-sync tetapi DHCP di satu bridge nonaktif semua: bilah status memperingatkan, Inject tetap bisa', async () => {
    const { bridge } = setup();
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());
    act(() => {
      const current = bridge.routerState.router;
      if (current)
        bridge.emitRouter({
          router: { ...current, marker: 'in-sync', idleDhcpBridges: ['BridgeAll'] },
        });
    });
    expect(screen.getByRole('button', { name: /^Router.*DHCP nonaktif$/ })).toHaveClass(
      'text-warning-text',
    );
    expect(injectButton()).toBeEnabled();
  });

  test('mode Multi, router out-of-sync, draft kosong (tanpa blokir draft): pesan G4 didorong lewat setBlocked (mesin Multi, bukan hanya tampilan non-berjalan) DAN tampil di bar status, sama dengan mode Tunggal', async () => {
    const { bridge } = setupParallel();
    await pickParallel();

    act(() => {
      const current = bridge.routerState.router;
      if (current) bridge.emitRouter({ router: { ...current, marker: 'out-of-sync' } });
    });

    await userEvent.click(modeButton('Multi'));
    await screen.findByText('Konfigurasi batch');

    // Bukti UTAMA: pesan G4 sungguh didorong ke mesin Multi lewat `setBlocked` (`useMulti`'s `extraBlocker`),
    // bukan hanya kebetulan tampil lewat pesan di bawah form saat belum berjalan (nilai `injectBlocker` dari
    // `useCountryLock`, BUKAN bukti wiring `useMulti`). Pola sama dengan `use-multi.test.tsx`.
    // Minor #10 (perbaikan final putaran whole-branch, review akhir): filter `bridge.multiCalls` DI DALAM
    // predikat `waitFor` (bukan snapshot dibekukan SEBELUM `waitFor`, seperti `callsOf()` di `use-multi.test.tsx`)
    // -- snapshot beku tak pernah melihat panggilan `setBlocked` yang baru masuk setelah dibekukan, sehingga
    // `waitFor` dapat gagal palsu bila `setBlocked` belum terpanggil tepat pada saat `.filter()` di atas dibaca.
    await waitFor(() =>
      expect(bridge.multiCalls.filter((call) => call.name === 'setBlocked').at(-1)?.args[0]).toBe(
        'Router belum sinkron dengan konfigurasi terbaru',
      ),
    );

    // Bukti SEKUNDER: pesan yang sama tampil di bawah form, identik dengan mode Tunggal (`routerSyncBlockerOf`).
    expect(screen.getByText('Router belum sinkron dengan konfigurasi terbaru')).toBeInTheDocument();
  });
});

describe('mode Multi (Task 9)', () => {
  test('panel kontrol menampilkan "Konfigurasi batch"; tabel perangkat ber-checkbox pilihan', async () => {
    const { bridge } = setupParallel();
    await openMulti();

    act(() =>
      bridge.emitMulti({
        running: true,
        devices: [createFakeMultiDevice({ mac: 'AA:BB:CC:DD:EE:01', status: 'ready' })],
      }),
    );
    const table = await screen.findByRole('table', { name: 'Perangkat Multi' });
    expect(within(table).getAllByRole('checkbox').length).toBeGreaterThan(0);
  });

  // Fix item 8 dan item 9 (putaran perbaikan review): tab "Log" sebelumnya menggabung SEMUA perangkat
  // (`mergeDeviceLogs(multi.snapshot?.devices ?? [])`, melanggar spek §5.6 "log baris Multi yang sedang
  // dipilih, bukan lagi gabungan semua perangkat"), dan tab "Data perangkat" selalu menampilkan `status: ''`
  // serta TANPA Negara/sumber kredensial walau datanya ADA di `MultiDeviceDto` (item 9). Tes ini membuktikan
  // kedua tab mengikuti baris yang DIPILIH saja, dan berganti isi saat baris lain dipilih.
  test('tab Log dan kolom Data perangkat mengikuti baris Multi yang dipilih, bukan gabungan semua perangkat (fix item 8, 9)', async () => {
    const { bridge } = setupParallel();
    await openMulti();

    act(() =>
      bridge.emitMulti({
        running: true,
        devices: [
          createFakeMultiDevice({
            mac: 'AA:BB:CC:DD:EE:01',
            ip: '192.168.88.11',
            status: 'ready',
            country: 'indonesia',
            credentialSource: 'Default',
            log: ['[10:00:00] Perangkat 1 baris log'],
          }),
          createFakeMultiDevice({
            mac: 'AA:BB:CC:DD:EE:02',
            ip: '192.168.88.12',
            status: 'failed',
            country: 'malaysia',
            credentialSource: 'Antrian #1',
            log: ['[10:00:05] Perangkat 2 baris log'],
          }),
        ],
      }),
    );

    const row1 = screen.getByText('192.168.88.11').closest('tr');
    expect(row1).not.toBeNull();
    await userEvent.click(row1 as HTMLElement);

    await openBottomTab('Log');
    const logPanel = screen.getByRole('log', { name: 'Log perangkat' });
    expect(within(logPanel).getByText(/Perangkat 1 baris log/)).toBeInTheDocument();
    expect(within(logPanel).queryByText(/Perangkat 2 baris log/)).not.toBeInTheDocument();

    await openBottomTab('Hasil inject');
    const dataPanel = screen.getByRole('region', { name: 'Data perangkat' });
    expect(within(dataPanel).getByText('indonesia')).toBeInTheDocument();
    expect(within(dataPanel).getByText('Default')).toBeInTheDocument();
    // Status: sebelumnya SELALU "—" (dari `status: ''`); kini label yang sama dengan tabel ("Siap").
    expect(within(dataPanel).getByText('Siap')).toBeInTheDocument();

    const row2 = screen.getByText('192.168.88.12').closest('tr');
    expect(row2).not.toBeNull();
    await userEvent.click(row2 as HTMLElement);

    await waitFor(() => expect(within(dataPanel).getByText('malaysia')).toBeInTheDocument());
    expect(within(dataPanel).getByText('Antrian #1')).toBeInTheDocument();
    // `dd` = baris Status data perangkat; hitungan batch memakai "Gagal" sebagai label.
    expect(within(dataPanel).getByText('Gagal', { selector: 'dd' })).toBeInTheDocument();

    await openBottomTab('Log');
    const logPanelAfter = screen.getByRole('log', { name: 'Log perangkat' });
    expect(within(logPanelAfter).getByText(/Perangkat 2 baris log/)).toBeInTheDocument();
    expect(within(logPanelAfter).queryByText(/Perangkat 1 baris log/)).not.toBeInTheDocument();
  });
});

describe('bundel baru saat inject berjalan', () => {
  test('pemberitahuan tampil, Terapkan nonaktif selama inject lalu memakai bundel baru', async () => {
    const gate = deferred<InjectResult>();
    const { bridge } = setup({ inject: { run: () => gate.promise } });
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());
    await userEvent.click(injectButton());
    act(() => bridge.emitBundle({ state: 'syncing', phase: 'download' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    act(() => bridge.emitBundle({ state: 'ok', phase: null, activeNumber: 1, readyNumber: 2 }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    const apply = await screen.findByRole('button', { name: 'Terapkan bundel' });
    expect(screen.getByText('Bundel nomor 2 sudah diunduh')).toBeInTheDocument();
    expect(apply).toBeDisabled();
    await act(async () => gate.resolve({ ok: true, stage: 'completed', message: 'Selesai.' }));
    await waitFor(() => expect(apply).toBeEnabled());
    // Yang lebih baru sedang diunduh: tawaran menunggu sampai yang terbaru siap.
    act(() => bridge.emitBundle({ state: 'syncing', phase: 'download' }));
    expect(apply).toBeDisabled();
    act(() => bridge.emitBundle({ state: 'ok', phase: null, readyNumber: 3 }));
    expect(await screen.findByText('Bundel nomor 3 sudah diunduh')).toBeInTheDocument();
    await waitFor(() => expect(apply).toBeEnabled());
    await userEvent.click(apply);
    expect(bridge.bundleCalls.apply).toBe(1);
  });
});

describe('penampil web perangkat (jembatan v16, mode tunggal)', () => {
  const openCalls = (bridge: ReturnType<typeof createFakeBridge>) =>
    bridge.deviceWebCalls.filter((call) => call.name === 'open');
  const pickMikrotik = async () => {
    await screen.findByRole('combobox', { name: 'Merk' });
    await pickSelect(screen, 'Merk', 'Mikrotik');
  };

  test('ping hijau: penampil terbuka sendiri dengan sasaran merk terpilih saja (tanpa URL atau IP)', async () => {
    const { bridge } = setup();
    await pickMikrotik();
    const call = { name: 'open', target: { kind: 'single', brandId: FAKE_MIKROTIK_BRAND_ID } };
    await waitFor(() => expect(openCalls(bridge)).toEqual([call]));
    expect(screen.queryByRole('button', { name: 'Lihat perangkat' })).toBeNull();
    expect(JSON.stringify(bridge.deviceWebCalls)).not.toMatch(/https?:|192\.168/);
  });

  test('sesudah Tutup, Muat ulang penampil membukanya lagi (tak ada tombol Lihat perangkat)', async () => {
    const { bridge } = setup();
    await pickMikrotik();
    await waitFor(() => expect(openCalls(bridge)).toHaveLength(1));
    const close = screen.getByRole('button', { name: 'Tutup' });
    await waitFor(() => expect(close).toBeEnabled());
    await userEvent.click(close);
    await waitFor(() => expect(close).toBeDisabled());
    await userEvent.click(screen.getByRole('button', { name: 'Muat ulang penampil' }));
    await waitFor(() => expect(openCalls(bridge)).toHaveLength(2));
  });

  test('selama inject tunggal berjalan penampil tak dibuka', async () => {
    const gate = deferred<InjectResult>();
    const { bridge } = setup({ inject: { run: () => gate.promise } });
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());
    const before = openCalls(bridge).length;
    await userEvent.click(injectButton());
    expect(openCalls(bridge)).toHaveLength(before);
    gate.resolve({ ok: true, stage: 'completed', message: 'Selesai.' });
  });

  test('jembatan lama (v15): tanpa panel penampil', async () => {
    const { bridge } = setup({ version: 15 });
    await screen.findByRole('combobox', { name: 'Merk' });
    expect(screen.queryByRole('region', { name: 'Penampil perangkat' })).toBeNull();
    expect(bridge.deviceWebCalls).toEqual([]);
  });

  test('terbuka sendiri saat ping hijau tidak mengubah lipatan pilihan operator', async () => {
    localStorage.setItem('qc.countrylock.workbench', JSON.stringify({ viewerOpen: false }));
    const { bridge } = setup();
    await pickMikrotik();
    await waitFor(() => expect(openCalls(bridge)).toHaveLength(1));
    expect(screen.getByRole('button', { name: 'Buka penampil' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  test('halaman dipasang ulang selagi batch Multi hidup: kembali ke Multi dan menahan muat ulang otomatis', async () => {
    const bridge = createFakeBridge();
    bridge.emitMulti({ running: true });
    const view = renderPage(bridge);
    expect(await screen.findByText('Konfigurasi batch')).toBeInTheDocument();
    expect(isSafeToReload()).toBe(false);
    view.unmount();
    expect(isSafeToReload()).toBe(true);
  });

  test('Multi: merah lalu hijau membuka ulang perangkat yang dilihat; sesudah Tutup tidak lagi', async () => {
    const { bridge } = setupParallel();
    await openMulti();
    const mac = 'AA:BB:CC:DD:EE:01';
    const ping = (pingable: boolean) =>
      act(() =>
        bridge.emitMulti({
          running: true,
          devices: [createFakeMultiDevice({ mac, ip: '192.168.88.11', status: 'ready', pingable })],
        }),
      );
    // Penampil mode Tunggal yang terbuka sebelum ganti mode tidak dihitung.
    const multiOpens = () =>
      openCalls(bridge).filter((entry) => JSON.stringify(entry).includes('"multi"'));
    ping(true);
    await userEvent.click(screen.getByText('192.168.88.11').closest('tr') as HTMLElement);
    const call = { name: 'open', target: { kind: 'multi', mac } };
    await waitFor(() => expect(multiOpens()).toEqual([call]));
    ping(false);
    ping(true);
    await waitFor(() => expect(multiOpens()).toEqual([call, call]));
    await userEvent.click(screen.getByRole('button', { name: 'Tutup' }));
    ping(false);
    ping(true);
    await act(async () => undefined);
    expect(multiOpens()).toHaveLength(2);
  }, 30_000);

  test('halaman dilepas menutup penampil', async () => {
    const { bridge, unmount } = setup();
    await screen.findByRole('combobox', { name: 'Merk' });
    unmount();
    expect(bridge.deviceWebCalls).toContainEqual({ name: 'close' });
  });
});

describe('inject Tunggal: penjaga mode dan progres (Task 9)', () => {
  test('mengganti mode saat inject Tunggal berjalan ditolak (mode tak berubah)', async () => {
    const gate = deferred<InjectResult>();
    setupParallel({ inject: { run: () => gate.promise } });
    await pickParallel();
    await waitFor(() => expect(injectButton()).toBeEnabled());
    await userEvent.click(injectButton());
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Batalkan inject' })).toBeInTheDocument(),
    );

    expect(modeButton('Multi')).toBeDisabled();
    expect(combobox('Tipe')).toBeDisabled();
    await userEvent.keyboard('{Control>}{Alt>}m{/Alt}{/Control}');
    // Mode TETAP Tunggal: panel kontrol Multi ("Konfigurasi batch") tidak muncul.
    expect(screen.queryByText('Konfigurasi batch')).toBeNull();
    expect(screen.getByText('Perangkat target')).toBeInTheDocument();

    gate.resolve({ ok: true, stage: 'completed', message: 'Selesai.' });
  });

  test('progres inject tampil di tab Hasil inject termasuk tahap "verifying", tanpa dialog modal', async () => {
    const gate = deferred<InjectResult>();
    const bridgeRef: { current?: ReturnType<typeof createFakeBridge> } = {};
    const run = (req: InjectRequest) => {
      bridgeRef.current?.emitProgress({ stage: 'connecting', message: 'Menghubungkan...' }, req.id);
      return gate.promise;
    };
    const bridge = createFakeBridge({ inject: { run } });
    bridgeRef.current = bridge;
    renderPage(bridge);
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());
    await userEvent.click(injectButton());

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByText('Terhubung')).toBeInTheDocument();

    act(() =>
      bridge.emitProgress(
        {
          stage: 'verifying',
          message: 'Menyimpan ke Serial Number...',
          info: { model: 'RB941', serial: 'ABC123', country: 'indonesia' },
        },
        bridge.injectRequests[0]?.id,
      ),
    );
    expect(await screen.findByText('Simpan ke SN · Verifikasi')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    gate.resolve({ ok: true, stage: 'completed', message: 'Selesai.' });
  });
});

describe('SN lebih awal saat verifying (butir 64, Task 9)', () => {
  test('baris draft muncul SEBELUM hasil akhir diterima; gagal sesudahnya menandai "Perlu dicek ulang" tanpa menghapusnya', async () => {
    const gate = deferred<InjectResult>();
    const bridgeRef: { current?: ReturnType<typeof createFakeBridge> } = {};
    let up = true;
    const run = (req: InjectRequest) => {
      up = false; // memulai ulang; bila terbaca lagi, hasilnya menjadi berhasil
      bridgeRef.current?.emitProgress(
        {
          stage: 'verifying',
          message: 'Menyimpan ke Serial Number...',
          info: { model: 'RB941', serial: 'ABC123', country: 'indonesia' },
        },
        req.id,
      );
      return gate.promise;
    };
    const bridge = createFakeBridge({
      inject: { run },
      device: { ping: async () => ({ ok: up, kind: up ? 'success' : 'timeout' }) },
    });
    bridgeRef.current = bridge;
    renderPage(bridge);
    await selectBrandAndFirmware();
    await waitFor(() => expect(injectButton()).toBeEnabled());
    await userEvent.click(injectButton());

    // Baris draft tercatat SEGERA setelah "verifying", SEBELUM hasil akhir inject diselesaikan.
    await waitFor(() => expect(bridge.draftRows).toHaveLength(1));
    expect(bridge.draftRows[0]).toMatchObject({ serial: 'ABC123', source: 'countrylock' });

    gate.resolve({ ok: false, stage: 'failed', message: 'Perangkat terputus setelah verifikasi' });

    // Gagal di akhir TIDAK menghapus baris; ia hanya ditandai perlu dicek ulang.
    await screen.findByText('Perangkat terputus setelah verifikasi');
    expect(bridge.draftRows).toHaveLength(1);
    expect(screen.getByText('Serial sudah tercatat, perlu dicek ulang.')).toBeInTheDocument();
    await openBottomTab('Draft Serial');
    const draftTable = screen.getByRole('table');
    expect(within(draftTable).getByText('Perlu dicek ulang')).toBeInTheDocument();
  });
});

describe('kredensial tambahan (Task 9, Task 15)', () => {
  test('menambah kredensial menampilkannya sebagai baris daftar (bukan sekadar angka)', async () => {
    setup();
    await screen.findByRole('combobox', { name: 'Merk' });
    await userEvent.click(screen.getByRole('button', { name: 'Tambah' }));
    await userEvent.type(screen.getByLabelText('Username'), 'operator2');
    await userEvent.type(screen.getByLabelText('Password'), 'sandi2');
    await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    expect(await screen.findByText('operator2 / sandi2')).toBeInTheDocument();
  });

  test('jembatan tanpa kanal credentials.list: catatan "perlu pembaruan aplikasi" tampil, bukan daftar', async () => {
    setup({ credentials: { list: undefined } });
    await screen.findByRole('combobox', { name: 'Merk' });
    expect(
      screen.getByText('Aplikasi perlu diperbarui untuk memakai kolam kredensial ini.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tambah' })).toBeNull();
  });
});

describe('jendela kecil (rentang small, Task 9)', () => {
  test('rentang small + Multi: bar tab "Perangkat | Penampil" bergantian menggantikan tampilan sejajar', async () => {
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 800,
      height: 600,
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    try {
      const { bridge } = setup();
      // BUKAN combobox "Merk" (di dalam panel kontrol, yang hilang dari DOM pada rentang `small` kecuali dibuka
      // lewat "Tampilkan panel kontrol"): mock rect 800px di SEMUA elemen membuat `useWorkbenchRange` (yang juga
      // mengukur root ruang kerja, bukan hanya badan penampil) menilai lebar itu sebagai rentang `small` SEJAK
      // mount, sehingga panel (dan pilihan Mode) tak pernah dirender. Batch yang berjalan membawa halaman ke Multi.
      await screen.findByRole('button', { name: 'Palet perintah' });
      act(() => bridge.emitMulti({ running: true }));
      expect(await screen.findByRole('tab', { name: 'Perangkat' })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Penampil' })).toBeInTheDocument();
    } finally {
      rect.mockRestore();
    }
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

  test('inject yang ditahan proses utama dicoba lagi Auto Inject sesudah jeda, tanpa mencatat draft', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const toastError = vi.spyOn(toast, 'error');
    const toastLoading = vi.spyOn(toast, 'loading');
    const loadings = () =>
      toastLoading.mock.calls.filter(([title]) => title === 'Proses inject').length;
    const run = vi.fn(async (req: InjectRequest): Promise<InjectResult> => {
      if (run.mock.calls.length <= 2) {
        return { ok: false, stage: 'failed', message: 'Router tidak terbaca', held: true };
      }
      bridge.emitProgress({ stage: 'connecting', message: 'Menghubungkan' }, req.id);
      return { ok: true, stage: 'completed', message: 'Inject selesai' };
    });
    const bridge = createFakeBridge({ inject: { run } });
    const { result } = renderHook(() => useLockWithDraft(bridge));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    act(() => result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    await waitFor(() => expect(result.current.state.serial).toBe('ABC123'));
    act(() => result.current.actions.toggleAuto(true));

    await waitFor(() => expect(result.current.heldCount).toBe(1));
    expect(result.current.draft.rows).toHaveLength(0);
    await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
    expect(run).toHaveBeenCalledTimes(1);
    await act(async () => void (await vi.advanceTimersByTimeAsync(6_000)));
    await waitFor(() => expect(result.current.heldCount).toBe(2));
    // Alasan yang sama tidak diumumkan ulang tiap percobaan.
    expect(toastError.mock.calls.filter(([title]) => title === 'Inject ditahan')).toHaveLength(1);
    expect(loadings()).toBe(1);
    await act(async () => void (await vi.advanceTimersByTimeAsync(11_000)));
    await waitFor(() => expect(result.current.draft.rows).toHaveLength(1));
    expect(run).toHaveBeenCalledTimes(3);
    // Yang benar-benar berjalan tetap diumumkan.
    expect(loadings()).toBe(2);
  });
});

describe('Mode router di halaman', () => {
  test('ganti ke Multi: langsung diterapkan ke semua port tanpa dialog; gagal = peringatan dan bisa diulang', async () => {
    let applied = false;
    let busy = true;
    const apply = vi.fn(async () => {
      if (busy) return { ok: false as const, outcome: 'busy' as const };
      applied = true;
      return { ok: true as const };
    });
    setupParallel({
      routerMode: {
        status: async (_brandId, mode) => ({
          mode,
          bridge: 'BridgeAll',
          mismatches: mode === 'multi' && !applied ? ['no-port'] : [],
          ports: [{ name: 'ether2', running: true, active: applied }],
          suggested: ['ether2'],
          dhcp: null,
          interrupted: false,
        }),
        apply,
      },
    });
    await pickParallel();
    await waitFor(() => expect(injectButton()).toBeEnabled());
    await userEvent.click(modeButton('Multi'));

    await waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
    // Gagal: mode layar tetap Multi, peringatannya menetap, dan tidak diulang sendiri.
    expect(screen.getByText('Konfigurasi batch')).toBeInTheDocument();
    expect(await screen.findByText('Inject ditahan sampai mode diterapkan.')).toBeInTheDocument();

    busy = false;
    await userEvent.click(await screen.findByRole('button', { name: 'Terapkan mode' }));
    await waitFor(() => expect(screen.queryByText(/Router belum dalam mode/)).toBeNull());
    expect(apply).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenCalledWith(expect.any(String), 'multi', []);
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
    renderPage(bridge);
    await userEvent.click(await screen.findByRole('button', { name: 'Jalankan di background' }));
    await selectBrandAndFirmware();
    // "ABC123" juga tampil di tab "Data perangkat" (selalu terpasang): memeriksa semua kemunculan.
    await waitFor(() => expect(screen.getAllByText('ABC123').length).toBeGreaterThan(0));
    expect(injectButton()).toBeDisabled();
    expect(screen.getByText(HOLD)).toBeInTheDocument();
  });

  test('Auto Inject menunggu unduhan selesai', async () => {
    const bridge = createFakeBridge();
    renderPage(bridge);
    await screen.findByRole('combobox', { name: 'Merk' });
    await startDownload(bridge);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Auto Inject' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Lanjut' }));
    await selectBrandAndFirmware();
    await waitFor(() => expect(screen.getAllByText('ABC123').length).toBeGreaterThan(0));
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
    renderPage(bridge);
    await selectBrandAndFirmware();
    // "ABC123" juga tampil di tab "Data perangkat" (selalu terpasang, lihat `BottomPanel`): memeriksa semua
    // kemunculan, bukan cuma satu.
    expect((await screen.findAllByText('ABC123')).length).toBeGreaterThan(0);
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
    renderPage(bridge);
    await screen.findByRole('combobox', { name: 'Merk' });
    await userEvent.click(screen.getByRole('checkbox', { name: 'Auto Inject' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Lanjut' }));
    await selectBrandAndFirmware();
    expect((await screen.findAllByText('ABC123')).length).toBeGreaterThan(0);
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

  // Sejak 2026-12-10: kartu Jaringan/Router pindah dari panel sidebar ke Popover bilah status (Task 9 revisi,
  // sesuai mockup "REVISI 2": "Panel Koneksi dihapus; status ada di bilah status"). Isinya (NetworkCard/RouterCard)
  // tidak lagi selalu ada di DOM — baru terpasang setelah segmen bilah status yang berlabel pendek diklik.
  test('kartu jaringan tampil di mode tunggal dan Multi (lewat Popover bilah status)', async () => {
    const bridge = createFakeBridge({ catalog: liveCatalog().overrides });
    renderPage(bridge);
    // Segmen bilah status Jaringan berlabel pendek ("Jaringan" atau "Jaringan <ip>/<prefix>"); tombol kartu Jaringan
    // (di dalam Popover) bernama persis "Periksa lagi"; tombol kartu Router bernama "Periksa lagi router".
    await userEvent.click(await screen.findByRole('button', { name: /^Jaringan/ }));
    expect(await screen.findByRole('button', { name: 'Periksa lagi' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await openMulti();
    await userEvent.click(await screen.findByRole('button', { name: /^Jaringan/ }));
    expect(await screen.findByRole('button', { name: 'Periksa lagi' })).toBeInTheDocument();
  });

  test('segmen Router di bilah status tampil tepat di sebelah segmen Jaringan; jembatan v14 tanpa segmen Router', async () => {
    const bridge = createFakeBridge();
    renderPage(bridge);
    const network = await screen.findByRole('button', { name: /^Jaringan/ });
    const router = await screen.findByRole('button', { name: /^Router/ });
    expect(network.compareDocumentPosition(router) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(router);
    expect(await screen.findByText('Router jump')).toBeInTheDocument();
    // "Router terhubung" tampil di kotak status (Alert) kartu Router di dalam Popover; label segmen bilah status
    // sendiri berteks berbeda ("Router" atau "Router <identitas>"), jadi tak perlu selektor khusus lagi.
    expect(screen.getByText('Router terhubung')).toBeInTheDocument();
  });

  test('jembatan v14: tanpa segmen Router dan tanpa memanggil router', async () => {
    const bridge = createFakeBridge({ version: 14 });
    renderPage(bridge);
    await userEvent.click(await screen.findByRole('button', { name: /^Jaringan/ }));
    expect(await screen.findByRole('button', { name: 'Periksa lagi' })).toBeInTheDocument();
    expect(screen.queryByText('Router jump')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Router/ })).toBeNull();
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
    // `router: null` mencocokkan invarian produksi (`service.ts`: verdict `no-bundle` SELALU berpasangan dengan
    // `router: null`, lihat `service.test.ts` 'tanpa bundel = no-bundle') -- bukan cuma mengandalkan `marker`
    // bawaan fixture `'none'` yang dinaikkan `renderPage` jadi `'in-sync'` (gerbang G4, Task 4, langkah 4).
    bridge.emitRouter({
      verdict: { kind: 'no-bundle', message: 'Belum ada bundel aktif' },
      router: null,
    });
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
    // `onlyAdminReads` membaca username yang DIKIRIM renderer, jadi dipakai untuk membuktikan kredensial bawaan
    // berganti ikut Merk; dibungkus agar permintaannya sendiri terekam.
    const calls: DeviceRequest[] = [];
    const readInfo: QcBridge['device']['readInfo'] = async (request) => {
      calls.push(request);
      return onlyAdminReads(request);
    };
    setup({
      bundle: { get: async () => twoMikrotik() },
      catalog: namedCatalog,
      device: { readInfo },
      // jembatan tanpa kolam kredensial (Task 15) tetap mengirim kredensial bawaan seperti perilaku lama.
      credentials: { list: undefined },
    });
    await screen.findByRole('combobox', { name: 'Merk' });
    await pick('Merk', 'Router A');
    await pick('Tipe', 'RB-1');
    expect(combo('Firmware')).toHaveValue('AC 6.x');
    // Kolom Data perangkat sengaja tetap memuat data terakhir; yang harus berubah adalah status terhubungnya.
    const data = screen.getByRole('region', { name: 'Data perangkat' });
    expect(await within(data).findByText('LAMA1')).toBeInTheDocument();
    expect(screen.getByText('Perangkat terhubung')).toBeInTheDocument();
    expect(calls.at(-1)).toMatchObject({ username: 'admin' });

    await pick('Merk', 'Router B');
    expect(merk()).toHaveValue('Router B');
    expect(combo('Tipe')).toHaveValue('');
    expect(combo('Firmware')).toHaveValue('');
    expect(screen.queryByText('Perangkat terhubung')).toBeNull();
    expect(await linkOptionNames(screen, 'Tipe')).toEqual(['RB-2']);
    await userEvent.keyboard('{Escape}');

    // Kredensial BAWAAN Merk baru dibuktikan lewat username yang benar-benar dikirim ke `readInfo` saat Tipe
    // Router B dipilih (username bawaan Router B = "op2").
    await pick('Tipe', 'RB-2');
    await waitFor(() => expect(calls.at(-1)).toMatchObject({ username: 'op2' }));

    // Jembatan TANPA kolam kredensial (Task 15, `credentials: { list: undefined }` di atas) tetap membuka dialog
    // `CredentialDialog` LAMA lewat tombol "Kredensial" (regresi ditemukan lewat advisor saat menulis ulang berkas
    // ini, Task 9: `openCredentials()` di `country-lock-page.tsx` sempat kehilangan cabang cadangan ini, lihat
    // komentarnya di sana). Dialog terisi kredensial bawaan Router B ("op2"), bukan lagi "admin".
    const opener = screen
      .getAllByRole('button', { name: 'Kredensial' })
      .find((button) => !button.hasAttribute('aria-expanded'));
    await userEvent.click(opener as HTMLElement);
    // `FormDialog` (dipakai `CredentialDialog`) dibangun di atas `AlertDialog` Radix (`form-dialog.tsx`), bukan
    // `Dialog`: perannya `alertdialog`, bukan `dialog`.
    const dialog = await screen.findByRole('alertdialog', { name: 'Kredensial perangkat' });
    expect(within(dialog).getByDisplayValue('op2')).toBeInTheDocument();
  }, 30_000); // Alur panjang: sekitar 15 dtk di mesin yang sibuk.

  test('Merk terpilih hilang dari bundel baru: Merk, Tipe, Firmware kosong dan Inject nonaktif', async () => {
    const bridge = createFakeBridge({ catalog: namedCatalog });
    bridge.setBundle(twoMikrotik());
    renderPage(bridge);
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

test('catatan lama per interface: perangkat yang pindah port tetap menampilkan hasil inject SN-nya', async () => {
  const base = { serial: 'PINDAH1', log: [], ssh: [] };
  localStorage.setItem(
    'qc.countrylock.devices',
    JSON.stringify([
      { ...base, interface: 'ether2', updatedAt: 2 },
      {
        ...base,
        interface: 'ether1',
        updatedAt: 1,
        ssh: [{ at: 1, text: '> perintah lama' }],
        last: { outcome: 'success', at: 1, message: 'Selesai di ether1' },
      },
    ]),
  );
  setup();
  const status = await screen.findByRole('region', { name: 'Status inject' });
  expect(within(status).getByText('Selesai di ether1')).toBeInTheDocument();
  expect(screen.getByRole('log', { name: 'Log SSH' })).toHaveTextContent('> perintah lama');
  expect(screen.queryByText('Belum ada inject.')).toBeNull();
});

describe('tab Terminal di panel bawah', () => {
  test('tanpa sesi tak ada tabnya; tombol Terminal router memunculkan dan membuka tab itu', async () => {
    setup();
    await userEvent.click(await screen.findByRole('button', { name: /^Router/ }));
    expect(screen.queryByRole('tab', { name: 'Terminal' })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Terminal' }));
    const tab = await screen.findByRole('tab', { name: 'Terminal' });
    expect(tab).toHaveAttribute('aria-selected', 'true');
  });

  test('tab tersimpan Terminal tanpa sesi jatuh ke Hasil inject', async () => {
    localStorage.setItem(`${LAYOUT_KEY_PREFIX}anon`, JSON.stringify({ bottomTab: 'terminal' }));
    setup();
    expect(await screen.findByRole('tab', { name: 'Hasil inject' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.queryByRole('tab', { name: 'Terminal' })).toBeNull();
  });

  test('sesi yang sudah putus tetap punya tab dengan alasannya', async () => {
    const { bridge } = setup();
    await userEvent.click(await screen.findByRole('button', { name: /^Router/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Terminal' }));
    await screen.findByRole('tab', { name: 'Terminal' });
    await waitFor(() => expect(bridge.terminalCalls.some((c) => c.name === 'open')).toBe(true));
    const args = bridge.terminalCalls.filter((c) => c.name === 'open').flatMap((c) => c.args);
    const { id } = args[0] as { id: string };
    act(() => bridge.emitTerminalStatus({ id, state: 'closed', reason: 'ended' }));
    expect(screen.getByRole('tab', { name: 'Terminal' })).toBeInTheDocument();
    expect(await screen.findByText(/Sesi ditutup perangkat/)).toBeInTheDocument();
  });
});

test('bar atas panel kontrol, alat editor, dan penampil setinggi sama (Tunggal dan Multi)', async () => {
  setupParallel();
  const heights = () =>
    [
      ...document.querySelectorAll(
        '[data-slot="workbench-bar"], [data-slot="workbench-editor-toolbar"]',
      ),
    ].map((bar) => bar.classList.contains('h-12'));
  await pickParallel();
  expect(heights()).toEqual([true, true, true]);
  await userEvent.click(modeButton('Multi'));
  expect(heights()).toEqual([true, true, true]);
});

describe('satu form, mode dipilih terakhir (spek 2026-12-31 bagian A)', () => {
  const BATCH = {
    brandId: FAKE_MIKROTIK_BRAND_ID,
    firmwareCode: 'AC',
    itemId: 'p1',
    itemLabel: 'P-1',
    buId: 'bu1',
    buLabel: 'BU - Satu',
    locationId: 'loc1',
    locationLabel: 'G1 - Gudang',
  };
  const running = (bridge: ReturnType<typeof createFakeBridge>) =>
    act(() => bridge.emitMulti({ running: true, batch: BATCH }));
  const saveSelection = () =>
    sessionStorage.setItem(
      'qc.countrylock.selection',
      JSON.stringify({ brandId: FAKE_MIKROTIK_BRAND_ID, tipeId: 's1', firmwareCode: 'AC' }),
    );
  const expectBatchForm = () => {
    expect(combobox('Merk')).toHaveValue('Mikrotik');
    expect(combobox('Tipe')).toHaveValue('P-1');
    expect(combobox('Firmware')).toHaveValue('AC 6.x');
    expect(combobox('Business Unit')).toHaveValue('BU - Satu');
    expect(combobox('Lokasi')).toHaveValue('G1 - Gudang');
  };
  beforeEach(() => sessionStorage.clear());

  test('Mode hanya untuk Tipe paralel; ganti mode tak mengubah isian; tanpa pesan "Wajib diisi"', async () => {
    setupParallel();
    await screen.findByRole('combobox', { name: 'Merk' });
    await pickSelect(screen, 'Merk', 'Mikrotik');
    expect(screen.queryByText(/Wajib diisi/)).toBeNull();
    await pickTipe('S-1');
    expect(screen.queryByRole('group', { name: 'Mode' })).toBeNull();
    await pickTipe('P-1');
    await userEvent.click(modeButton('Multi'));
    expect(screen.getByRole('button', { name: 'Mulai' })).toBeEnabled();
    await userEvent.click(modeButton('Tunggal'));
    expectBatchForm();
  });

  test('pesan penahan di bawah form di kedua mode dan tetap menahan Mulai', async () => {
    const { bridge } = setupParallel();
    await openMulti();
    const reason = 'Kabel Ethernet di adapter tidak tersambung';
    act(() => bridge.emitNetwork({ held: reason }));
    expect(
      screen.getByText(reason).closest('[data-slot="workbench-control-panel"]'),
    ).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Mulai' })).toBeDisabled();
    await userEvent.click(modeButton('Tunggal'));
    expect(screen.getByText(reason)).toBeInTheDocument();
  });

  test('batch berjalan sebelum katalog terbaca: Hentikan ada; isian dari batch menang atas pilihan tersimpan', async () => {
    saveSelection();
    const catalog = liveCatalog(null);
    const bridge = createFakeBridge({ catalog: catalog.overrides });
    bridge.emitMulti({ running: true, batch: BATCH });
    renderPage(bridge);
    expect(await screen.findByRole('button', { name: 'Hentikan' })).toBeInTheDocument();
    expect(combobox('Tipe')).toHaveAttribute('placeholder', 'Belum tersinkron');
    catalog.publish(modeCatalog());
    await waitFor(expectBatchForm);
    expect(modeButton('Tunggal')).toBeDisabled();
    expect(combobox('Tipe')).toBeDisabled();
  });

  test('dimuat ulang di tengah batch sebelum katalog terbaca: pilihan tersimpan tidak ditimpa', async () => {
    saveSelection();
    const catalog = liveCatalog(null);
    const bridge = createFakeBridge({ catalog: catalog.overrides });
    bridge.emitMulti({ running: true, batch: BATCH });
    renderPage(bridge);
    await waitFor(() => expect(combobox('Merk')).toHaveValue('Mikrotik'));
    await act(async () => undefined);
    expect(sessionStorage.getItem('qc.countrylock.selection')).toContain('"tipeId":"s1"');
    catalog.publish(modeCatalog());
    await waitFor(() =>
      expect(sessionStorage.getItem('qc.countrylock.selection')).toContain('"tipeId":"p1"'),
    );
  });

  test('snapshot batch yang datang sesudah pilihan tersimpan dipulihkan tetap menang', async () => {
    saveSelection();
    const { bridge } = setupParallel();
    await waitFor(() => expect(combobox('Tipe')).toHaveValue('S-1'));
    running(bridge);
    await waitFor(expectBatchForm);
  });

  test('jatuh ke Tunggal sungguhan: Tipe paralel lagi tetap Tunggal, Auto Inject mati, router tak ditulis', async () => {
    const apply = vi.fn(async () => ({ ok: true as const }));
    setupParallel({ routerMode: { apply } });
    await pickParallel();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Auto Inject' }));
    await userEvent.click(screen.getByRole('button', { name: 'Lanjut' }));
    await userEvent.click(modeButton('Multi'));
    await pickTipe('S-1');
    expect(screen.getByText('Perangkat target')).toBeInTheDocument();
    await pickTipe('P-1');
    expect(modeButton('Tunggal')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('checkbox', { name: 'Auto Inject' })).not.toBeChecked();
    expect(apply).not.toHaveBeenCalled();
  });

  test('centang dicabut lewat katalog baru: diam = Tunggal; batch berjalan = tetap Multi sampai berhenti', async () => {
    const catalog = liveCatalog();
    const { bridge } = setup({ catalog: catalog.overrides });
    await openMulti();
    catalog.publish(modeCatalog(false));
    await waitFor(() => expect(screen.getByText('Perangkat target')).toBeInTheDocument());

    catalog.publish(modeCatalog());
    await userEvent.click(await screen.findByRole('button', { name: 'Multi' }));
    running(bridge);
    catalog.publish(modeCatalog(false));
    await act(async () => undefined);
    expect(screen.getByRole('button', { name: 'Hentikan' })).toBeInTheDocument();
    act(() => bridge.emitMulti({ running: false }));
    await waitFor(() => expect(screen.getByText('Perangkat target')).toBeInTheDocument());
  });

  test('pintasan ganti mode hanya berlaku bila Mode dapat dipilih', async () => {
    setupParallel();
    await screen.findByRole('combobox', { name: 'Merk' });
    await pickSelect(screen, 'Merk', 'Mikrotik');
    await pickTipe('S-1');
    const shortcut = () => userEvent.keyboard('{Control>}{Alt>}m{/Alt}{/Control}');
    await shortcut();
    expect(screen.getByText('Perangkat target')).toBeInTheDocument();
    await pickTipe('P-1');
    await shortcut();
    expect(await screen.findByText('Konfigurasi batch')).toBeInTheDocument();
  });
});

describe('Task 9: OCR Scan di halaman Country Lock', () => {
  test('OCR menyala + PERMISSION_DENIED: tanpa dialog otomatis, tampil pemberitahuan dan tombol Ketik manual membukanya', async () => {
    localStorage.setItem(
      'qc.countrylock.ocr',
      JSON.stringify({ enabled: true, cameraId: '', rotate: 0 }),
    );
    setup({
      device: {
        readInfo: async () => ({
          ok: false as const,
          error: 'PERMISSION_DENIED' as const,
        }),
      },
    });
    await selectBrandAndFirmware();

    const manualBtn = await screen.findByRole('button', { name: 'Ketik manual' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByText('Kamera OCR')).toBeInTheDocument();

    await userEvent.click(manualBtn);
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
  });

  test('jembatan 31: tanpa saklar OCR Scan dan readInfo tanpa attemptSession', async () => {
    const readReqs: DeviceRequest[] = [];
    setup({
      version: 31,
      device: {
        readInfo: async (req) => {
          readReqs.push(req);
          return {
            ok: true as const,
            info: { model: 'RB941', serial: 'ABC123', country: 'indonesia' },
          };
        },
      },
    });
    await selectBrandAndFirmware();
    await waitFor(() => expect(readReqs.length).toBeGreaterThanOrEqual(1));
    expect(screen.queryByRole('switch', { name: 'OCR Scan' })).not.toBeInTheDocument();
    expect(readReqs[0]).not.toHaveProperty('attemptSession');
  });
});
