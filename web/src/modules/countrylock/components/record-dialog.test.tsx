import type { MeDto } from '@shared/contract';
import type { DesktopCatalogDto } from '@shared/desktop-catalog';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import type { StagingRow } from '@/modules/serial/lib/draft';
import { makeRow, optionsApi, testMe } from '@/modules/serial/test-support';
import { pickLink } from '@/test/link-field';
import { mockMatchMedia } from '@/test/match-media';

const apiMock = vi.hoisted(() => vi.fn());
const prepareImageMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));
vi.mock('@/modules/files/image', () => ({ prepareImage: prepareImageMock }));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn(), loading: vi.fn() },
}));

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));

import { RecordDialog } from './record-dialog';

type Held = { ok: () => void; fail: (message: string) => void };
let uploads: Held[] = [];
let aborted = 0;
let media: ReturnType<typeof mockMatchMedia>;

beforeEach(() => {
  localStorage.clear();
  uploads = [];
  aborted = 0;
  media = mockMatchMedia(true);
  me = testMe();
  prepareImageMock.mockReset();
  prepareImageMock.mockResolvedValue({
    mime: 'image/webp',
    bytes: new Uint8Array(3),
    width: 10,
    height: 10,
  });
  apiMock.mockImplementation(
    (id: string, input: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
      if (id !== 'serialProofs.upload') return optionsApi(id, input);
      return new Promise((resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          aborted += 1;
          reject(new DOMException('Dibatalkan', 'AbortError'));
        });
        uploads.push({
          ok: () =>
            resolve({
              id: `up${uploads.length}`,
              state: 'draft',
              mime: 'image/webp',
              size: 100,
              width: 10,
              height: 10,
              filename: 'bukti.webp',
              error: null,
            }),
          fail: (message) => reject(new Error(message)),
        });
      });
    },
  );
});

afterEach(() => {
  onlineManager.setOnline(true);
  media.restore();
  vi.restoreAllMocks();
  apiMock.mockReset();
});

/** Seperti halaman Country Lock: dialog dibuka/ditutup, tabel draft milik induk dan bertahan setelah ditutup. */
function Host({ onClosed }: { onClosed?: () => void }) {
  const [open, setOpen] = useState(true);
  const [rows, setRows] = useState<StagingRow[]>([makeRow('AAA111')]);
  return (
    <>
      <p data-testid="state">{open ? 'terbuka' : 'tertutup'}</p>
      <p data-testid="rows">{rows.length}</p>
      <RecordDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) onClosed?.();
        }}
        draft={{ rows, replace: setRows }}
      />
    </>
  );
}

function renderHost(onClosed?: () => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Host {...(onClosed ? { onClosed } : {})} />
    </QueryClientProvider>,
  );
}

async function addPhoto() {
  await userEvent.click(await screen.findByRole('button', { name: /^Foto \(\d+\), AAA111$/ }));
  const picker = await screen.findByRole('alertdialog', { name: 'Foto bukti' });
  const input = picker.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, {
    target: { files: [new File([new Uint8Array(4)], 'f.jpg', { type: 'image/jpeg' })] },
  });
  await userEvent.click(await screen.findByRole('button', { name: /^Tambahkan \(1\)/ }));
  await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Foto bukti' })).toBeNull());
  await waitFor(() => expect(uploads).toHaveLength(1));
}

const recordDialog = () => screen.getByRole('dialog', { name: 'Catat Serial Number' });
const confirmDialog = () => screen.queryByRole('alertdialog', { name: 'Tutup dan buang foto?' });

test('tanpa unggahan berjalan/gagal: Esc menutup langsung tanpa konfirmasi', async () => {
  renderHost();
  await screen.findByRole('dialog', { name: 'Catat Serial Number' });
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('tertutup'));
  expect(confirmDialog()).toBeNull();
});

test('ada unggahan berjalan: tombol X meminta konfirmasi; "Tetap di sini" menjaga dialog dan unggahan', async () => {
  renderHost();
  await addPhoto();
  await userEvent.click(within(recordDialog()).getByRole('button', { name: /^(Close|Tutup)/ }));
  expect(
    await screen.findByRole('alertdialog', { name: 'Tutup dan buang foto?' }),
  ).toBeInTheDocument();
  expect(screen.getByTestId('state')).toHaveTextContent('terbuka');
  await userEvent.click(screen.getByRole('button', { name: 'Tetap di sini' }));
  await waitFor(() => expect(confirmDialog()).toBeNull());
  expect(screen.getByTestId('state')).toHaveTextContent('terbuka');
  expect(aborted).toBe(0);
  // Unggahan masih jalan dan bisa selesai.
  await act(async () => uploads[0]?.ok());
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Foto (1), AAA111' })).toBeInTheDocument(),
  );
});

test('ada unggahan berjalan: Esc juga meminta konfirmasi; "Tutup dan buang foto" menutup dan membatalkan unggahan', async () => {
  const onClosed = vi.fn();
  renderHost(onClosed);
  await addPhoto();
  await userEvent.keyboard('{Escape}');
  expect(
    await screen.findByRole('alertdialog', { name: 'Tutup dan buang foto?' }),
  ).toBeInTheDocument();
  expect(onClosed).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Tutup dan buang foto' }));
  await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('tertutup'));
  expect(onClosed).toHaveBeenCalledOnce();
  // Pemilik hook dilepas: unggahan dibatalkan; draf baris tidak dibuang.
  expect(aborted).toBe(1);
  expect(screen.getByTestId('rows')).toHaveTextContent('1');
});

test('unggahan gagal juga menahan penutupan', async () => {
  renderHost();
  await addPhoto();
  await act(async () => uploads[0]?.fail('Server menolak'));
  expect(await screen.findByText('Server menolak')).toBeInTheDocument();
  await userEvent.keyboard('{Escape}');
  expect(
    await screen.findByRole('alertdialog', { name: 'Tutup dan buang foto?' }),
  ).toBeInTheDocument();
  expect(screen.getByTestId('state')).toHaveTextContent('terbuka');
});

test('setelah unggahan selesai, dialog menutup biasa lagi', async () => {
  renderHost();
  await addPhoto();
  await act(async () => uploads[0]?.ok());
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Foto (1), AAA111' })).toBeInTheDocument(),
  );
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('tertutup'));
  expect(confirmDialog()).toBeNull();
});

test('P6: dialog Catat Serial Country Lock layar penuh di ponsel; tinggi tetap desktop', async () => {
  renderHost();
  const dialog = await screen.findByRole('dialog', { name: 'Catat Serial Number' });
  expect(dialog).toHaveAttribute('data-size', 'full-on-phone');
  expect(dialog.className).toContain('max-md:data-[size=full-on-phone]:h-[var(--vvh,100dvh)]');
  expect(dialog.className).toContain(
    'max-md:data-[size=full-on-phone]:pt-[env(safe-area-inset-top)]',
  );
  expect(dialog.className).toContain('h-[calc(100dvh-2rem)]');
});

const OFFLINE_CATALOG: DesktopCatalogDto = {
  version: 1,
  items: [
    {
      id: 'i-cl-form',
      brand: 'Ubiquiti',
      model: 'AF-5XHD',
      aliases: [],
      qcFormId: 'form-1',
      businessUnits: [{ id: 'b1', code: 'DEF', name: 'BU Bawaan' }],
      stickerIds: [],
      stickerPhotos: [],
    },
  ],
  businessUnits: [{ id: 'b1', code: 'DEF', name: 'BU Bawaan' }],
  locations: [{ id: 'l1', code: 'QC-A', name: 'QC A' }],
  qcForms: [
    {
      id: 'form-1',
      name: 'Form Uji AF',
      versionId: 'ver-1',
      version: 3,
      fields: [
        {
          key: 'k_visual',
          type: 'text',
          label: 'Cek fisik',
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

test('offline dengan katalog tersinkron: Tipe berform memakai QcFormDialog dan menyimpan qcForm ke draft', async () => {
  apiMock.mockImplementation(() =>
    Promise.reject(new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-')),
  );
  let latestRows: StagingRow[] = [];
  function OfflineHost() {
    const [rows, setRows] = useState<StagingRow[]>([]);
    latestRows = rows;
    return (
      <RecordDialog
        open
        onOpenChange={() => undefined}
        draft={{ rows, replace: setRows }}
        catalog={OFFLINE_CATALOG}
      />
    );
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <OfflineHost />
    </QueryClientProvider>,
  );

  const dialog = await screen.findByRole('dialog', { name: 'Catat Serial Number' });
  await pickLink(screen, 'Tipe', 'Ubiquiti AF-5XHD');
  // Satu-satunya lokasi di katalog (QC-A) terisi dan terkunci otomatis oleh RecordPage.
  const scan = within(dialog).getByLabelText('Scan atau tempel serial (satu per baris)');
  await waitFor(() => expect(scan).toBeEnabled());
  await userEvent.type(scan, 'OFFLINE01{Enter}');

  const formDialog = await screen.findByRole('dialog', { name: /Catat Serial Number · OFFLINE01/ });
  expect(within(formDialog).getByText('Form Uji AF v3')).toBeInTheDocument();
  await userEvent.type(within(formDialog).getByLabelText(/Cek fisik/), 'Mulus');
  // Langkah 1 (Form QC) -> 2 (Verifikasi: foto bukti, stiker, hasil)
  await userEvent.click(within(formDialog).getByRole('button', { name: 'Lanjut' }));
  await userEvent.click(within(formDialog).getByRole('button', { name: 'Tambahkan ke draft' }));

  await waitFor(() => expect(latestRows).toHaveLength(1));
  expect(latestRows[0]).toMatchObject({
    serial: 'OFFLINE01',
    itemId: 'i-cl-form',
    qcForm: {
      versionId: 'ver-1',
      version: 3,
      formName: 'Form Uji AF',
      answers: { k_visual: 'Mulus' },
      verdict: 'pass',
      failNote: '',
    },
  });
});

test('offline tanpa katalog tersinkron: Tipe berform tidak tersedia sehingga tidak dapat dicatat', async () => {
  apiMock.mockImplementation(() =>
    Promise.reject(new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-')),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RecordDialog
        open
        onOpenChange={() => undefined}
        draft={{ rows: [], replace: () => undefined }}
        catalog={null}
      />
    </QueryClientProvider>,
  );

  const dialog = await screen.findByRole('dialog', { name: 'Catat Serial Number' });
  await userEvent.click(within(dialog).getByRole('combobox', { name: 'Tipe' }));
  expect(screen.queryByRole('option', { name: 'Ubiquiti AF-5XHD' })).toBeNull();
  expect(within(dialog).getByLabelText('Scan atau tempel serial (satu per baris)')).toBeDisabled();
});

test('G3: onlineManager offline tidak menggantung lookupMany sehingga dialog Form QC tetap terbuka', async () => {
  onlineManager.setOnline(false);
  apiMock.mockImplementation(() =>
    Promise.reject(new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-')),
  );
  let latestRows: StagingRow[] = [];
  function OfflineHost() {
    const [rows, setRows] = useState<StagingRow[]>([]);
    latestRows = rows;
    return (
      <RecordDialog
        open
        onOpenChange={() => undefined}
        draft={{ rows, replace: setRows }}
        catalog={OFFLINE_CATALOG}
      />
    );
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <OfflineHost />
    </QueryClientProvider>,
  );

  const dialog = await screen.findByRole('dialog', { name: 'Catat Serial Number' });
  await pickLink(screen, 'Tipe', 'Ubiquiti AF-5XHD');
  const scan = within(dialog).getByLabelText('Scan atau tempel serial (satu per baris)');
  await waitFor(() => expect(scan).toBeEnabled());
  await userEvent.type(scan, 'OFFNET01{Enter}');

  const formDialog = await screen.findByRole('dialog', { name: /Catat Serial Number · OFFNET01/ });
  expect(within(formDialog).getByText('Form Uji AF v3')).toBeInTheDocument();
  await userEvent.type(within(formDialog).getByLabelText(/Cek fisik/), 'Baik');
  await userEvent.click(within(formDialog).getByRole('button', { name: 'Lanjut' }));
  await userEvent.click(within(formDialog).getByRole('button', { name: 'Tambahkan ke draft' }));

  await waitFor(() => expect(latestRows).toHaveLength(1));
  expect(latestRows[0]?.serial).toBe('OFFNET01');
});

test('K4: offline dengan Tipe wajib foto di katalog menerapkan proofMin (menahan Simpan bila foto kurang dan menahan langkah foto di dialog)', async () => {
  onlineManager.setOnline(false);
  apiMock.mockImplementation((id: string) => {
    if (id === 'serials.lookupMany') return Promise.resolve({ found: [] });
    return Promise.reject(new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-'));
  });
  const baseItem = OFFLINE_CATALOG.items[0];
  if (!baseItem) throw new Error('item contoh hilang');
  const catalogWithProof: DesktopCatalogDto = {
    ...OFFLINE_CATALOG,
    items: [
      {
        ...baseItem,
        id: 'i-proof',
        model: 'AF-Proof',
        proofRequired: true,
        proofMin: 2,
      },
    ],
  };
  const injectedRow = makeRow('CLPROOF1', {
    clientId: 'cid-cl-proof',
    itemId: 'i-proof',
    itemLabel: 'Ubiquiti AF-Proof',
    source: 'countrylock',
    qcForm: {
      formId: 'form-1',
      versionId: 'ver-1',
      version: 3,
      formName: 'Form Uji AF',
      answers: { k_visual: 'Mulus' },
      verdict: 'pass',
      failNote: '',
    },
  });
  function ProofOfflineHost() {
    const [rows, setRows] = useState<StagingRow[]>([injectedRow]);
    return (
      <RecordDialog
        open
        onOpenChange={() => undefined}
        draft={{ rows, replace: setRows }}
        catalog={catalogWithProof}
      />
    );
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ProofOfflineHost />
    </QueryClientProvider>,
  );

  const dialog = await screen.findByRole('dialog', { name: 'Catat Serial Number' });
  // Katalog offline memperbarui `proofMin` baris menjadi 2 -> kolom Hasil menampilkan butuh 2 foto.
  expect(await within(dialog).findByText(/Butuh 2 foto/)).toBeInTheDocument();
  // Menekan Simpan menahan pengiriman karena foto kurang (tidak memanggil saveBatch).
  await userEvent.click(within(dialog).getByRole('button', { name: /^Simpan 1 serial/ }));
  expect(
    await within(dialog).findByText(/1 baris belum lengkap atau tidak bisa dicek ulang/),
  ).toBeInTheDocument();
  expect(apiMock).not.toHaveBeenCalledWith('serials.saveBatch', expect.anything());

  // Scan baru pada Tipe wajib foto + berform di mode offline juga menahan langkah Foto bukti.
  await pickLink(screen, 'Tipe', 'Ubiquiti AF-Proof');
  const scan = within(dialog).getByLabelText('Scan atau tempel serial (satu per baris)');
  await waitFor(() => expect(scan).toBeEnabled());
  await userEvent.type(scan, 'PROOFSCAN1{Enter}');
  const formDialog = await screen.findByRole('dialog', {
    name: /Catat Serial Number · PROOFSCAN1/,
  });
  await userEvent.type(within(formDialog).getByLabelText(/Cek fisik/), 'Baik');
  await userEvent.click(within(formDialog).getByRole('button', { name: 'Lanjut' }));
  expect(within(formDialog).getByText(/Wajib foto minimal 2/)).toBeInTheDocument();
  expect(within(formDialog).getByRole('button', { name: 'Tambahkan ke draft' })).toBeDisabled();
});

test('ubah baris (satu dialog): Terapkan ditahan selama foto diunggah, lalu foto menempel di baris', async () => {
  const onClose = vi.fn();
  let latest: StagingRow[] = [];
  function EditHost() {
    const [rows, setRows] = useState<StagingRow[]>([makeRow('AAA111')]);
    latest = rows;
    return (
      <RecordDialog
        open
        editId={rows[0]?.clientId ?? null}
        onOpenChange={onClose}
        draft={{ rows, replace: setRows }}
      />
    );
  }
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <EditHost />
    </QueryClientProvider>,
  );
  const dialog = await screen.findByRole('dialog', { name: /Ubah baris/ });
  const apply = within(dialog).getByRole('button', { name: 'Terapkan' });
  await waitFor(() => expect(apply).toBeEnabled());
  await userEvent.click(within(dialog).getByRole('button', { name: 'Tambah foto' }));
  const picker = await screen.findByRole('alertdialog', { name: 'Foto bukti' });
  fireEvent.change(picker.querySelector('input[type="file"]') as HTMLInputElement, {
    target: { files: [new File([new Uint8Array(4)], 'f.jpg', { type: 'image/jpeg' })] },
  });
  await userEvent.click(await screen.findByRole('button', { name: /^Tambahkan \(1\)/ }));
  await waitFor(() => expect(uploads).toHaveLength(1));
  expect(apply).toBeDisabled();
  await act(async () => uploads[0]?.ok());
  await waitFor(() => expect(apply).toBeEnabled());
  await userEvent.click(apply);
  expect(latest[0]?.proofPhotos).toHaveLength(1);
  expect(onClose).toHaveBeenCalledWith(false);
  expect(aborted).toBe(0);
});
