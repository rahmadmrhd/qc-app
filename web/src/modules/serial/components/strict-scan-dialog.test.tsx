import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, useState } from 'react';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { BarcodeEngine } from '../lib/barcode-engine';
import type { ProofPhotoRef } from '../lib/proof-source';
import type { LocatedCode } from '../lib/scan-region';
import { ProofSessionHost } from '../test-support-proof';
import { type StrictInfo, StrictScanDialog, type StrictScanResult } from './strict-scan-dialog';

const apiMock = vi.hoisted(() => vi.fn());
const prepareImageMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), dismiss: vi.fn(), loading: vi.fn() },
}));
vi.mock('@/modules/files/image', () => ({ prepareImage: prepareImageMock }));
// Pemilih lokasi memuat daftar lewat query (butuh QueryClient + akun); di sini cukup kotak yang menampilkan labelnya.
vi.mock('./serial-location-field', () => ({
  SerialLocationField: ({ label, valueLabel }: { label: string; valueLabel?: string }) => (
    <input aria-label={label} readOnly value={valueLabel ?? ''} />
  ),
}));

const INFO: StrictInfo = {
  itemLabel: 'Cisco C9200',
  buLabel: 'BU1',
  locationLabel: 'Jakarta (JKT)',
  testDate: '2026-11-18',
  proofMin: 2,
  stamp: {
    itemLabel: 'Cisco C9200',
    buLabel: 'BU1',
    locationLabel: 'Jakarta (JKT)',
    actorName: 'Budi',
    actorTeam: 'QC',
  },
};

function fakeStream() {
  const track = {
    stop: vi.fn(),
    getCapabilities: () => ({}),
    getSettings: () => ({ deviceId: 'cam-1' }),
    applyConstraints: vi.fn(async () => undefined),
  };
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
  return { stream, track };
}

function fakeEngine() {
  const state = { current: [] as string[] };
  const engine: BarcodeEngine = {
    kind: 'native',
    detect: vi.fn(async () => [...state.current]),
    detectCodes: vi.fn(
      async (): Promise<LocatedCode[]> => state.current.map((text) => ({ text, box: null })),
    ),
  };
  return { engine, state };
}

/** Seperti halaman: dialog dilepas (unmount) begitu ditutup, sedangkan antrean unggah tetap hidup di induknya. */
function ClosableDialog({
  onOpenChange,
  children,
}: {
  onOpenChange: (open: boolean) => void;
  children: (handleOpenChange: (open: boolean) => void) => ReactNode;
}) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return children((next) => {
    if (!next) setOpen(false);
    onOpenChange(next);
  });
}

let uploadCounter = 0;
let arrivalBad: string[] = [];
/** Unggahan yang ditahan (saat `defer` menyala) dan jumlah yang dibatalkan lewat AbortSignal. */
let defer = false;
let held: Array<() => void> = [];
let aborted = 0;
const removed = () =>
  apiMock.mock.calls
    .filter((call) => call[0] === 'serialProofs.remove')
    .map((call) => (call[1] as { id: string }).id)
    .sort();

beforeEach(() => {
  uploadCounter = 0;
  arrivalBad = [];
  defer = false;
  held = [];
  aborted = 0;
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', {
    get: () => 4,
    configurable: true,
  });
  prepareImageMock.mockReset();
  prepareImageMock.mockResolvedValue({
    mime: 'image/webp',
    bytes: new Uint8Array(3),
    width: 10,
    height: 10,
  });
  apiMock.mockReset();
  apiMock.mockImplementation((id: string, input: unknown, options?: { signal?: AbortSignal }) => {
    if (id === 'serialProofs.upload') {
      uploadCounter += 1;
      const dto = {
        id: `p${uploadCounter}`,
        state: 'draft',
        mime: 'image/webp',
        size: 100,
        width: 10,
        height: 10,
        filename: `bukti-p${uploadCounter}.webp`,
        error: null,
      };
      if (!defer) return Promise.resolve(dto);
      return new Promise((resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          aborted += 1;
          reject(new DOMException('Dibatalkan', 'AbortError'));
        });
        held.push(() => resolve(dto));
      });
    }
    if (id === 'arrivals.checkSerials') {
      const { items } = input as { items: Array<{ serial: string }> };
      return Promise.resolve(
        items.map((item) =>
          arrivalBad.includes(item.serial)
            ? { ok: false, message: 'Tipe seharusnya Y (BM/X)' }
            : { ok: true },
        ),
      );
    }
    if (id === 'serials.stickerOptions') return Promise.resolve({ stickers: [] });
    if (id === 'serials.buOptions') return Promise.resolve({ businessUnits: [] });
    return Promise.resolve({ id: 'x' });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'mediaDevices');
  Reflect.deleteProperty(HTMLMediaElement.prototype, 'readyState');
});

function setup(
  options: {
    initialSerial?: string;
    initialSerial2?: string;
    isKnown?: (serial: string) => boolean;
    info?: StrictInfo;
    capacity?: () => number;
    onRow?: (owner: string, photo: ProofPhotoRef) => boolean;
  } = {},
) {
  const media = fakeStream();
  const getUserMedia = vi.fn(async () => media.stream);
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia, enumerateDevices: vi.fn(async () => []) },
    configurable: true,
  });
  const { engine, state } = fakeEngine();
  let time = 5_000_000;
  const onConfirm = vi.fn((_result: StrictScanResult) => undefined);
  const onOpenChange = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <ProofSessionHost {...(options.onRow ? { onRow: options.onRow } : {})}>
        {(proof) => (
          <ClosableDialog onOpenChange={onOpenChange}>
            {(handleOpenChange) => (
              <StrictScanDialog
                ownerId="owner-1"
                proof={proof}
                open
                onOpenChange={handleOpenChange}
                initialSerial={options.initialSerial}
                initialSerial2={options.initialSerial2}
                info={options.info ?? INFO}
                isKnown={options.isKnown ?? (() => false)}
                onConfirm={onConfirm}
                capacity={options.capacity}
                createEngine={async () => engine}
                now={() => time}
              />
            )}
          </ClosableDialog>
        )}
      </ProofSessionHost>
    </QueryClientProvider>,
  );
  return {
    ...view,
    ...media,
    state,
    engine,
    onConfirm,
    onOpenChange,
    getUserMedia,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

let fileCounter = 0;
function pickFiles(count: number) {
  const files = Array.from({ length: count }, () => {
    fileCounter += 1;
    return new File([new Uint8Array(4)], `foto-${fileCounter}.jpg`, { type: 'image/jpeg' });
  });
  const input = document.body.querySelector('input[type="file"]:not([capture])');
  fireEvent.change(input as HTMLInputElement, { target: { files } });
}

/** Menambah `count` foto lewat tombol Upload (berkas dipilih langsung), lalu menekan Tambahkan di dialog Foto bukti. */
async function addPhotos(count: number) {
  await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
  pickFiles(count);
  await screen.findByRole('alertdialog', { name: 'Foto bukti' });
  await userEvent.click(await screen.findByRole('button', { name: `Tambahkan (${count})` }));
  await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Foto bukti' })).toBeNull());
}

const serialField = () => screen.getByRole('textbox', { name: 'Serial Number' });
const save = () => screen.getByRole('button', { name: 'Simpan' });

test('langkah 1: bacaan sah pertama membawa ke langkah 2 dengan serial terisi; tanpa tabel hasil', async () => {
  const ctx = setup();
  expect(await screen.findByRole('alertdialog')).toHaveAttribute('data-size', 'full');
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Pratinjau kamera')).toBeInTheDocument();
  ctx.state.current = ['ABC123'];
  await waitFor(() => expect(serialField()).toHaveValue('ABC123'));
  expect(screen.getByRole('region', { name: 'Informasi item' })).toHaveTextContent('Cisco C9200');
});

test('langkah 1: serial yang sudah ada di draft memberi "Sudah ada" dan tetap di langkah 1', async () => {
  const ctx = setup({ isKnown: (serial) => serial === 'ABC123' });
  await screen.findByLabelText('Pratinjau kamera');
  ctx.state.current = ['ABC123'];
  await waitFor(() =>
    expect(screen.getByText(/Sudah ada: sudah ada di draft/)).toBeInTheDocument(),
  );
  expect(screen.queryByRole('textbox', { name: 'Serial Number' })).not.toBeInTheDocument();
});

test('langkah 1: kode berisi banyak serial ditolak utuh dan kamera tetap hidup', async () => {
  const ctx = setup();
  await screen.findByLabelText('Pratinjau kamera');
  ctx.state.current = [`A1${String.fromCharCode(10)}B2`];
  await waitFor(() => expect(screen.getByText(/satu serial per kali/)).toBeInTheDocument());
  expect(screen.queryByRole('textbox', { name: 'Serial Number' })).not.toBeInTheDocument();
});

test('langkah 2 langsung (initialSerial): kamera tidak dinyalakan; kartu info, serial, dan syarat foto tampil', async () => {
  const ctx = setup({ initialSerial: 'ABC123' });
  expect(await screen.findByRole('textbox', { name: 'Serial Number' })).toHaveValue('ABC123');
  expect(ctx.getUserMedia).not.toHaveBeenCalled();
  const card = screen.getByRole('region', { name: 'Informasi item' });
  expect(card).toHaveTextContent('Cisco C9200');
  expect(card).toHaveTextContent('BU1');
  expect(card).toHaveTextContent('Jakarta (JKT)');
  expect(card).toHaveTextContent('2026-11-18');
  expect(card).toHaveTextContent('Wajib foto minimal 2');
  expect(save()).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('Butuh 2 foto lagi');
  expect(screen.getByText('0 dari minimal 2 (maks. 5)')).toBeInTheDocument();
});

test('kamera dilepas begitu pindah ke langkah 2', async () => {
  const ctx = setup();
  await screen.findByLabelText('Pratinjau kamera');
  expect(ctx.track.stop).not.toHaveBeenCalled();
  ctx.state.current = ['ABC123'];
  await screen.findByRole('textbox', { name: 'Serial Number' });
  expect(ctx.track.stop).toHaveBeenCalled();
});

test('Simpan aktif hanya setelah foto mencapai minimum, lalu memanggil onConfirm dan menutup', async () => {
  const ctx = setup({ initialSerial: 'abc123' });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  await addPhotos(1);
  expect(screen.getByText('1 dari minimal 2 (maks. 5)')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('Butuh 1 foto lagi');
  expect(save()).toBeDisabled();
  await addPhotos(1);
  expect(screen.getByRole('status')).toHaveTextContent('Siap disimpan');
  expect(save()).toBeEnabled();
  await userEvent.click(save());
  expect(ctx.onConfirm).toHaveBeenCalledTimes(1);
  const result = ctx.onConfirm.mock.calls[0]?.[0] as StrictScanResult;
  expect(result.serial).toBe('ABC123');
  expect(result.photos.map((photo) => photo.id)).toEqual(['p1', 'p2']);
  expect(ctx.onOpenChange).toHaveBeenCalledWith(false);
  // Foto yang dikonfirmasi tidak dibuang saat dialog ditutup.
  ctx.unmount();
  expect(removed()).toEqual([]);
});

test('serial diedit menjadi tak sah atau duplikat memblokir Simpan; foto tetap terpasang', async () => {
  const ctx = setup({ initialSerial: 'ABC123', isKnown: (serial) => serial === 'DUP999' });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  await addPhotos(2);
  expect(save()).toBeEnabled();

  fireEvent.change(serialField(), { target: { value: 'DUP999' } });
  expect(screen.getByRole('alert')).toHaveTextContent('Sudah ada di draft.');
  expect(save()).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('Sudah ada di draft.');

  fireEvent.change(serialField(), { target: { value: 'AB\u0007C' } });
  expect(screen.getByRole('alert')).toHaveTextContent('Ada karakter yang tidak boleh dipakai.');
  expect(save()).toBeDisabled();

  fireEvent.change(serialField(), { target: { value: '   ' } });
  expect(screen.getByRole('alert')).toHaveTextContent('Isi serial dulu.');
  expect(save()).toBeDisabled();

  fireEvent.change(serialField(), { target: { value: 'xyz789' } });
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByText('2 dari minimal 2 (maks. 5)')).toBeInTheDocument();
  expect(save()).toBeEnabled();
  await userEvent.click(save());
  const result = ctx.onConfirm.mock.calls[0]?.[0] as StrictScanResult;
  expect(result.serial).toBe('XYZ789');
  expect(result.photos).toHaveLength(2);
});

test('Tambah foto nonaktif di batas 5 foto', async () => {
  setup({ initialSerial: 'ABC123', info: { ...INFO, proofMin: 1 } });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  await addPhotos(3);
  await addPhotos(2);
  expect(screen.getByText('5 dari minimal 1 (maks. 5)')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tambah foto' })).toBeDisabled();
});

test('buang foto di langkah 2 membuangnya di server dan menurunkan hitungan', async () => {
  setup({ initialSerial: 'ABC123' });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  await addPhotos(2);
  await userEvent.click(screen.getByRole('button', { name: 'Buang foto 1, serial ini' }));
  expect(removed()).toEqual(['p1']);
  expect(screen.getByText('1 dari minimal 2 (maks. 5)')).toBeInTheDocument();
  expect(save()).toBeDisabled();
});

test('Scan ulang tanpa foto langsung kembali ke langkah 1 dengan kamera menyala lagi', async () => {
  const ctx = setup({ initialSerial: 'ABC123' });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  await userEvent.click(screen.getByRole('button', { name: 'Scan ulang' }));
  expect(await screen.findByLabelText('Pratinjau kamera')).toBeInTheDocument();
  await waitFor(() => expect(ctx.getUserMedia).toHaveBeenCalledTimes(1));
});

test('Scan ulang dengan foto meminta konfirmasi, lalu membuang foto dan kembali ke langkah 1', async () => {
  const ctx = setup({ initialSerial: 'ABC123' });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  await addPhotos(2);
  await userEvent.click(screen.getByRole('button', { name: 'Scan ulang' }));
  await screen.findByText('Scan ulang dan buang foto?');
  // Kembali: tidak ada yang dibuang.
  await userEvent.click(screen.getByRole('button', { name: 'Kembali' }));
  expect(removed()).toEqual([]);
  expect(screen.getByRole('textbox', { name: 'Serial Number' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Scan ulang' }));
  const dialog = await screen.findByRole('alertdialog', { name: 'Scan ulang dan buang foto?' });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Scan ulang' }));
  await waitFor(() => expect(removed()).toEqual(['p1', 'p2']));
  expect(await screen.findByLabelText('Pratinjau kamera')).toBeInTheDocument();
  expect(ctx.onConfirm).not.toHaveBeenCalled();
});

test('Batal dengan foto meminta konfirmasi; Buang membuang foto dan menutup tanpa onConfirm', async () => {
  const ctx = setup({ initialSerial: 'ABC123' });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  await addPhotos(2);
  await userEvent.click(screen.getByRole('button', { name: 'Batal' }));
  expect(ctx.onOpenChange).not.toHaveBeenCalled();
  const dialog = await screen.findByRole('alertdialog', { name: 'Buang 2 foto?' });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Buang' }));
  expect(ctx.onOpenChange).toHaveBeenCalledWith(false);
  ctx.unmount();
  expect(removed()).toEqual(['p1', 'p2']);
  expect(ctx.onConfirm).not.toHaveBeenCalled();
});

test('Esc dengan foto meminta konfirmasi (tidak langsung menutup)', async () => {
  const ctx = setup({ initialSerial: 'ABC123' });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  await addPhotos(1);
  await userEvent.keyboard('{Escape}');
  expect(await screen.findByRole('alertdialog', { name: 'Buang 1 foto?' })).toBeInTheDocument();
  expect(ctx.onOpenChange).not.toHaveBeenCalled();
});

test('Batal tanpa foto menutup langsung; Batal di langkah 1 juga', async () => {
  const first = setup({ initialSerial: 'ABC123' });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  await userEvent.click(screen.getByRole('button', { name: 'Batal' }));
  expect(first.onOpenChange).toHaveBeenCalledWith(false);
  first.unmount();

  const second = setup();
  await screen.findByLabelText('Pratinjau kamera');
  await userEvent.click(screen.getByRole('button', { name: 'Batal' }));
  expect(second.onOpenChange).toHaveBeenCalledWith(false);
});

test('pratinjau cap di kamera foto memakai serial yang sedang diedit', async () => {
  setup({ initialSerial: 'ABC123' });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  fireEvent.change(serialField(), { target: { value: 'edit-77' } });
  await userEvent.click(screen.getByRole('button', { name: 'Ambil' }));
  const note = await screen.findByRole('note', { name: 'Pratinjau cap' });
  expect(note).toHaveTextContent('SN: EDIT-77');
  expect(note).toHaveTextContent('Disimpan saat Simpan · Budi (QC)');
});

test('dropdown Tambah foto menawarkan Ambil foto dan Upload dari berkas', async () => {
  setup({ initialSerial: 'ABC123' });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  await userEvent.click(screen.getByRole('button', { name: 'Tambah foto' }));
  expect(await screen.findByRole('menuitem', { name: 'Ambil foto' })).toBeInTheDocument();
  expect(screen.getByRole('menuitem', { name: 'Upload dari berkas' })).toBeInTheDocument();
});

test('Scan ulang sejajar dengan field Serial Number (satu baris), bukan di footer', async () => {
  setup({ initialSerial: 'ABC123' });
  const field = await screen.findByRole('textbox', { name: 'Serial Number' });
  const rescan = screen.getByRole('button', { name: 'Scan ulang' });
  expect(field.parentElement).toContainElement(rescan);
});

test('kartu informasi dapat diedit; catatan dan perubahan ikut di onConfirm', async () => {
  const ctx = setup({
    initialSerial: 'ABC123',
    info: { ...INFO, proofMin: 1, sample: false, note: '' },
  });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
  fireEvent.change(screen.getByLabelText(/Tanggal uji/), { target: { value: '2026-11-20' } });
  await userEvent.click(screen.getByRole('checkbox', { name: 'Sample' }));
  await userEvent.click(screen.getByRole('button', { name: 'Selesai' }));
  expect(screen.getByRole('region', { name: 'Informasi item' })).toHaveTextContent('2026-11-20');
  await addPhotos(1);
  await userEvent.click(save());
  const result = ctx.onConfirm.mock.calls[0]?.[0] as StrictScanResult;
  expect(result.testDate).toBe('2026-11-20');
  expect(result.sample).toBe(true);
  expect(result.locationLabel).toBe('Jakarta (JKT)');
  expect(result.note).toBe('');
});

test('draft penuh saat dibuka di langkah 1: pemberitahuan batas, kamera tidak dinyalakan', async () => {
  const ctx = setup({ capacity: () => 0 });
  expect(await screen.findByTestId('strict-full')).toHaveTextContent(
    /Draft sudah penuh \(maks\. 1000 baris\)/,
  );
  expect(ctx.getUserMedia).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Pratinjau kamera')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Tutup' }));
  expect(ctx.onOpenChange).toHaveBeenCalledWith(false);
  expect(ctx.onConfirm).not.toHaveBeenCalled();
});

test('draft penuh saat dibuka di langkah 2 (initialSerial): tanpa kolom serial dan tombol foto', async () => {
  setup({ initialSerial: 'ABC123', capacity: () => 0 });
  expect(await screen.findByTestId('strict-full')).toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Serial Number' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Tambah foto' })).not.toBeInTheDocument();
});

test('draft menjadi penuh selagi kamera terbuka: serial yang diterima di langkah 1 ditolak sebelum konfirmasi', async () => {
  let room = 1;
  const ctx = setup({ capacity: () => room });
  await screen.findByLabelText('Pratinjau kamera');
  room = 0;
  ctx.state.current = ['ABC123'];
  expect(await screen.findByTestId('strict-full')).toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Serial Number' })).not.toBeInTheDocument();
  expect(removed()).toEqual([]);
});

test('ada ruang di draft: perilaku biasa', async () => {
  setup({ initialSerial: 'ABC123', capacity: () => 5 });
  expect(await screen.findByRole('textbox', { name: 'Serial Number' })).toHaveValue('ABC123');
  expect(screen.queryByTestId('strict-full')).not.toBeInTheDocument();
});

test('Simpan aktif bila foto selesai + berjalan mencapai minimum; baris diserahkan dengan foto selesai dan unggahan lanjut ke baris yang sama', async () => {
  const onRow = vi.fn(() => true);
  const ctx = setup({ initialSerial: 'abc123', onRow });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  await addPhotos(1);
  expect(save()).toBeDisabled();
  defer = true;
  await addPhotos(1);
  // 1 selesai + 1 berjalan = minimum 2.
  expect(screen.getByRole('status')).toHaveTextContent('Siap disimpan');
  expect(save()).toBeEnabled();
  expect(screen.getByTestId('attachment-pending')).toBeInTheDocument();
  await userEvent.click(save());
  const result = ctx.onConfirm.mock.calls[0]?.[0] as StrictScanResult;
  expect(result.clientId).toBe('owner-1');
  expect(result.photos.map((photo) => photo.id)).toEqual(['p1']);
  expect(ctx.onOpenChange).toHaveBeenCalledWith(false);
  // Unggahan tidak dibatalkan; hasilnya tiba kemudian dan diterima baris (pemilik yang sama).
  expect(aborted).toBe(0);
  await waitFor(() => expect(held).toHaveLength(1));
  held[0]?.();
  await waitFor(() =>
    expect(onRow).toHaveBeenCalledWith('owner-1', expect.objectContaining({ id: 'p2' })),
  );
  expect(removed()).toEqual([]);
});

test('Batal sebelum Simpan membatalkan unggahan berjalan dan membuang foto selesai', async () => {
  const ctx = setup({ initialSerial: 'ABC123' });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  await addPhotos(1);
  defer = true;
  await addPhotos(1);
  await userEvent.click(screen.getByRole('button', { name: 'Batal' }));
  const dialog = await screen.findByRole('alertdialog', { name: 'Buang 2 foto?' });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Buang' }));
  expect(ctx.onOpenChange).toHaveBeenCalledWith(false);
  ctx.unmount();
  expect(aborted).toBe(1);
  expect(removed()).toEqual(['p1']);
  expect(ctx.onConfirm).not.toHaveBeenCalled();
});

test('foto yang selesai selagi dialog masih terbuka masuk daftar dialog (bukan baris)', async () => {
  const onRow = vi.fn(() => true);
  setup({ initialSerial: 'ABC123', onRow });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  defer = true;
  await addPhotos(1);
  await waitFor(() => expect(held).toHaveLength(1));
  held[0]?.();
  await waitFor(() => expect(screen.getByText('1 dari minimal 2 (maks. 5)')).toBeInTheDocument());
  expect(screen.queryByTestId('attachment-pending')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Buang foto 1, serial ini' })).toBeInTheDocument();
  expect(onRow).not.toHaveBeenCalled();
});

test('F7: seret-lepas ke area foto membuka dialog berisi berkas itu', async () => {
  setup({ initialSerial: 'ABC123' });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  const section = screen.getByRole('region', { name: 'Lampiran foto' });
  const zone = section.closest('[data-file-drop-zone]') as HTMLElement;
  expect(zone).not.toBeNull();
  fireEvent.drop(zone, {
    dataTransfer: {
      files: [new File([new Uint8Array(4)], 'seret.jpg', { type: 'image/jpeg' })],
      types: ['Files'],
    },
  });
  expect(await screen.findByRole('button', { name: 'Tambahkan (1)' })).toBeInTheDocument();
});

// ---- Item pair (dua serial per unit): dua langkah "Pasangan serial" lalu "Foto bukti" ----

const PAIR_INFO: StrictInfo = { ...INFO, serialCount: 2 };

test('pair langkah 1: kamera tetap menyala sampai SN 1 dan SN 2 terisi, baru pindah ke langkah 2', async () => {
  const ctx = setup({ info: PAIR_INFO });
  await screen.findByLabelText('Pratinjau kamera');
  expect(screen.getByTestId('strict-steps')).toHaveTextContent('1. Pasangan serial');
  expect(screen.getByText(/Scan atau ketik SN 1 dan SN 2/)).toBeInTheDocument();
  ctx.state.current = ['AAA1'];
  await waitFor(() => expect(screen.getByTestId('pair-slot-1')).toHaveValue('AAA1'));
  // Masih langkah 1: kamera belum dilepas dan belum ada kartu informasi.
  expect(screen.getByText(/Scan atau ketik SN 2/)).toBeInTheDocument();
  expect(ctx.track.stop).not.toHaveBeenCalled();
  expect(screen.queryByTestId('strict-confirm')).not.toBeInTheDocument();
  ctx.state.current = ['AAA2'];
  await screen.findByTestId('strict-confirm');
  expect(screen.getByRole('textbox', { name: 'SN 2' })).toHaveValue('AAA2');
  expect(screen.getByRole('textbox', { name: 'SN 1' })).toHaveValue('AAA1');
  expect(ctx.track.stop).toHaveBeenCalled();
  expect(screen.getByRole('region', { name: 'Informasi item' })).toHaveTextContent(
    'Wajib foto minimal 2 per pasangan serial',
  );
});

test('pair langkah 1: serial yang sama dengan SN 1 atau yang sudah dipakai ditolak dan SN 2 tetap menunggu', async () => {
  const ctx = setup({ info: PAIR_INFO, isKnown: (serial) => serial === 'OLD9' });
  await screen.findByLabelText('Pratinjau kamera');
  ctx.state.current = ['AAA1'];
  await waitFor(() => expect(screen.getByTestId('pair-slot-1')).toHaveValue('AAA1'));
  ctx.state.current = [];
  // Beri waktu agar kamera melihat bingkai kosong (seri berakhir), lalu lewati jendela bacaan ulang supaya
  // penolakan berasal dari aturan pasangan, bukan penjaga bacaan ganda.
  await new Promise((resolve) => setTimeout(resolve, 600));
  ctx.advance(3_001);
  ctx.state.current = ['AAA1'];
  await waitFor(() => expect(screen.getByText(/sama dengan SN 1/)).toBeInTheDocument());
  ctx.state.current = ['OLD9'];
  await waitFor(() => expect(screen.getByText(/sudah ada di draft/)).toBeInTheDocument());
  expect(screen.queryByTestId('strict-confirm')).not.toBeInTheDocument();
  expect(screen.getByTestId('pair-slot-2')).toHaveValue('');
  expect(screen.getByTestId('pair-slot-1')).toHaveValue('AAA1');
});

test('pair langkah 2: SN 2 kosong, sama dengan SN 1, atau sudah dipakai menahan Simpan; cap memuat kedua serial', async () => {
  setup({
    info: PAIR_INFO,
    initialSerial: 'aaa1',
    isKnown: (serial) => serial === 'DUP9',
  });
  await screen.findByRole('textbox', { name: 'SN 1' });
  await addPhotos(2);
  expect(save()).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('Isi SN 2 dulu.');
  const second = () => screen.getByRole('textbox', { name: 'SN 2' });
  fireEvent.change(second(), { target: { value: 'aaa1' } });
  expect(screen.getByRole('status')).toHaveTextContent('SN 2 tidak boleh sama dengan SN 1.');
  fireEvent.change(second(), { target: { value: 'DUP9' } });
  expect(screen.getByRole('status')).toHaveTextContent('SN 2 sudah ada di draft.');
  expect(save()).toBeDisabled();
  fireEvent.change(second(), { target: { value: 'bbb2' } });
  expect(save()).toBeEnabled();
});

test('pair Simpan: onConfirm membawa serial dan serial2 ternormalisasi beserta foto (minimum per pasangan)', async () => {
  const ctx = setup({ info: PAIR_INFO, initialSerial: 'aaa1', initialSerial2: 'aaa2' });
  await screen.findByRole('textbox', { name: 'SN 1' });
  expect(screen.getByRole('textbox', { name: 'SN 2' })).toHaveValue('aaa2');
  await addPhotos(1);
  expect(save()).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('Butuh 1 foto lagi');
  await addPhotos(1);
  expect(save()).toBeEnabled();
  await userEvent.click(save());
  const result = ctx.onConfirm.mock.calls[0]?.[0] as StrictScanResult;
  expect(result.serial).toBe('AAA1');
  expect(result.serial2).toBe('AAA2');
  expect(result.photos.map((photo) => photo.id)).toEqual(['p1', 'p2']);
});

test('item bukan pair tidak menampilkan penanda langkah, SN 2, atau serial2 pada hasil', async () => {
  const ctx = setup({ initialSerial: 'ABC123' });
  await screen.findByRole('textbox', { name: 'Serial Number' });
  expect(screen.queryByTestId('strict-steps')).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'SN 2' })).not.toBeInTheDocument();
  await addPhotos(2);
  await userEvent.click(save());
  expect(ctx.onConfirm.mock.calls[0]?.[0]).not.toHaveProperty('serial2');
});

test('langkah 1: serial dapat diketik manual lalu Lanjut membawa ke Verifikasi tanpa menunggu scan', async () => {
  setup();
  await screen.findByLabelText('Pratinjau kamera');
  const lanjut = () => screen.getByRole('button', { name: 'Lanjut' });
  expect(lanjut()).toBeDisabled();
  await userEvent.type(screen.getByTestId('pair-slot-1'), 'typed-77');
  expect(lanjut()).toBeEnabled();
  await userEvent.click(lanjut());
  await screen.findByTestId('strict-confirm');
  expect(serialField()).toHaveValue('TYPED-77');
});

test('langkah 1 item pair: SN 1 dan SN 2 diketik manual, Lanjut aktif bila keduanya sah dan berbeda', async () => {
  setup({ info: PAIR_INFO });
  await screen.findByLabelText('Pratinjau kamera');
  const lanjut = () => screen.getByRole('button', { name: 'Lanjut' });
  await userEvent.type(screen.getByTestId('pair-slot-1'), 'p1');
  expect(lanjut()).toBeDisabled();
  await userEvent.type(screen.getByTestId('pair-slot-2'), 'p1');
  expect(screen.getByText('SN 2 tidak boleh sama dengan SN 1.')).toBeInTheDocument();
  expect(lanjut()).toBeDisabled();
  await userEvent.clear(screen.getByTestId('pair-slot-2'));
  await userEvent.type(screen.getByTestId('pair-slot-2'), 'p2');
  await userEvent.click(lanjut());
  await screen.findByTestId('strict-confirm');
  expect(screen.getByRole('textbox', { name: 'SN 1' })).toHaveValue('P1');
  expect(screen.getByRole('textbox', { name: 'SN 2' })).toHaveValue('P2');
});

test('Verifikasi: Edit memuat BU dan stiker; hasil Tidak lolos wajib catatan dan ikut onConfirm', async () => {
  apiMock.mockImplementation((id: string) => {
    if (id === 'serials.stickerOptions') {
      return Promise.resolve({
        stickers: [{ id: 's1', name: 'Stiker QC', alias: '', typeName: 'QC', defaultQty: 1 }],
      });
    }
    if (id === 'serials.buOptions') {
      return Promise.resolve({
        businessUnits: [{ id: 'b1', code: 'NET', name: 'Networking' }],
      });
    }
    if (id === 'serialProofs.upload') {
      uploadCounter += 1;
      return Promise.resolve({
        id: `p${uploadCounter}`,
        state: 'draft',
        mime: 'image/webp',
        size: 100,
        width: 10,
        height: 10,
        filename: `bukti-p${uploadCounter}.webp`,
        error: null,
      });
    }
    return Promise.resolve({ id: 'x' });
  });
  const ctx = setup({
    initialSerial: 'v1',
    info: { ...INFO, proofMin: 1, itemId: 'i1', buId: 'b1' },
  });
  await screen.findByTestId('strict-confirm');
  await addPhotos(1);
  await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
  expect(await screen.findByRole('checkbox', { name: 'Stiker QC' })).toBeChecked();
  expect(screen.getByRole('combobox', { name: /Business Unit/ })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('checkbox', { name: 'Stiker QC' }));
  await userEvent.click(screen.getByRole('button', { name: 'Selesai' }));
  await userEvent.click(screen.getByRole('button', { name: 'Tidak lolos' }));
  expect(save()).toBeDisabled();
  await userEvent.type(screen.getByLabelText(/Catatan tidak lolos/), 'LAN mati');
  expect(save()).toBeEnabled();
  await userEvent.click(save());
  const result = ctx.onConfirm.mock.calls[0]?.[0] as StrictScanResult;
  expect(result).toMatchObject({
    buId: 'b1',
    stickers: [],
    verdict: 'fail',
    failNote: 'LAN mati',
  });
});

test('langkah 1: serial terbaca menunggu cek Barang Masuk; bersih = lanjut ke langkah 2', async () => {
  const ctx = setup({ info: { ...INFO, itemId: 'item-1' } });
  await screen.findByLabelText('Pratinjau kamera');
  ctx.state.current = ['ABC123'];
  await waitFor(() => expect(serialField()).toHaveValue('ABC123'));
  expect(apiMock).toHaveBeenCalledWith('arrivals.checkSerials', {
    items: [{ serial: 'ABC123', itemId: 'item-1' }],
  });
});

test('langkah 1: serial salah tipe menurut Barang Masuk langsung ditolak (toast, kolom kosong), tak masuk langkah 2', async () => {
  arrivalBad = ['BAD1'];
  const ctx = setup({ info: { ...INFO, itemId: 'item-1' } });
  await screen.findByLabelText('Pratinjau kamera');
  ctx.state.current = ['BAD1'];
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining('Tipe seharusnya Y'),
      expect.objectContaining({ id: 'arrival-gate-scan-rejected' }),
    ),
  );
  expect(screen.getByLabelText('Pratinjau kamera')).toBeInTheDocument();
  expect(screen.getByLabelText(/Serial \(ketik atau scan\)/)).toHaveValue('');
  expect(screen.queryByRole('textbox', { name: 'Serial Number' })).not.toBeInTheDocument();
  expect(ctx.onConfirm).not.toHaveBeenCalled();
});

test('langkah 1 (Catat Baru): serial yang sudah tercatat tidak diteruskan ke langkah 2', async () => {
  const rejectRecorded = vi.fn(async () => 'Serial ABC123 sudah tercatat');
  const ctx = setup({ info: { ...INFO, rejectRecorded } });
  await screen.findByLabelText('Pratinjau kamera');
  ctx.state.current = ['ABC123'];
  await waitFor(() => expect(rejectRecorded).toHaveBeenCalledWith(['ABC123']));
  await waitFor(() => expect(screen.getByLabelText('Pratinjau kamera')).toBeInTheDocument());
  expect(screen.queryByRole('textbox', { name: 'Serial Number' })).not.toBeInTheDocument();
  expect(ctx.onConfirm).not.toHaveBeenCalled();
});
