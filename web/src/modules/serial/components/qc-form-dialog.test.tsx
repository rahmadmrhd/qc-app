import type { SerialExistingDto, SerialItemQcFormDto } from '@shared/contract';
import type { QcFormField } from '@shared/qc-form';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { StagingQcForm } from '../lib/qc-form';
import { ProofSessionHost } from '../test-support-proof';
import { QcFormDialog, type QcFormDialogResult } from './qc-form-dialog';

const apiMock = vi.hoisted(() => vi.fn());
const prepareImageMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));
vi.mock('@/modules/files/image', () => ({ prepareImage: prepareImageMock }));

function field(key: string, extra: Partial<QcFormField> = {}): QcFormField {
  return {
    key,
    type: 'text',
    label: key,
    help: '',
    required: false,
    unit: '',
    options: [],
    ...extra,
  };
}

const DEFINITION: SerialItemQcFormDto = {
  formId: 'f1',
  name: 'QC Router',
  versionId: 'v5',
  version: 5,
  fields: [
    field('a', { label: 'Kondisi fisik', required: true }),
    field('b', { label: 'Catatan tambahan' }),
  ],
};

const ITEM = {
  itemId: 'i1',
  itemLabel: 'Zyra AX3000',
  buId: 'b1',
  buLabel: 'NET - Networking',
  locationLabel: 'Gudang Jakarta',
};

let uploads = 0;

beforeEach(() => {
  uploads = 0;
  prepareImageMock.mockReset();
  prepareImageMock.mockResolvedValue({
    mime: 'image/webp',
    bytes: new Uint8Array(3),
    width: 10,
    height: 10,
  });
  apiMock.mockReset();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serials.stickerOptions') {
      return Promise.resolve({
        stickers: [
          {
            id: 's1',
            name: 'Stiker QC Lulus',
            alias: '',
            typeName: 'QC',
            defaultQty: 1,
          },
        ],
      });
    }
    if (id === 'serialProofs.upload') {
      uploads += 1;
      return Promise.resolve({
        id: `p${uploads}`,
        state: 'draft',
        mime: 'image/webp',
        size: 100,
        width: 10,
        height: 10,
        filename: `bukti-p${uploads}.webp`,
        error: null,
      });
    }
    if (id === 'serialProofs.remove') return Promise.resolve({ id: String(input.id) });
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

interface SetupOptions {
  serials?: string[];
  proofMin?: number;
  mode?: 'full' | 'edit';
  initial?: StagingQcForm;
  recheckSeed?: SerialExistingDto['qcResult'];
  formChangedNotice?: string;
  definition?: SerialItemQcFormDto;
  initialStickers?: ReadonlyMap<string, number> | null;
  initialStickerNames?: ReadonlyMap<string, string>;
}

function setup(options: SetupOptions = {}) {
  const onDone = vi.fn((_result: QcFormDialogResult) => undefined);
  const onCancel = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const common = {
    item: ITEM,
    serials: options.serials ?? ['ZX-001'],
    definition: options.definition ?? DEFINITION,
    initial: options.initial,
    recheckSeed: options.recheckSeed,
    formChangedNotice: options.formChangedNotice,
    proofMin: options.proofMin ?? 0,
    onDone,
    onCancel,
  };
  render(
    <QueryClientProvider client={client}>
      <ProofSessionHost>
        {(proof) =>
          options.mode === 'edit' ? (
            <QcFormDialog {...common} mode="edit" />
          ) : (
            <QcFormDialog
              {...common}
              proof={proof}
              ownerId="owner-1"
              initialStickers={options.initialStickers}
              initialStickerNames={options.initialStickerNames}
            />
          )
        }
      </ProofSessionHost>
    </QueryClientProvider>,
  );
  return { onDone, onCancel };
}

const next = () =>
  screen.getByRole('button', { name: /^(Lanjut|Tambahkan ke draft|Simpan isian)$/ });

async function fillRequired() {
  await userEvent.type(screen.getByLabelText(/Kondisi fisik/), 'baik');
}

let fileCounter = 0;
async function addPhotos(count: number) {
  await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
  const files = Array.from({ length: count }, () => {
    fileCounter += 1;
    return new File([new Uint8Array(4)], `foto-${fileCounter}.jpg`, { type: 'image/jpeg' });
  });
  fireEvent.change(screen.getByTestId('proof-upload-input'), { target: { files } });
  await screen.findByRole('alertdialog', { name: 'Foto bukti' });
  await userEvent.click(await screen.findByRole('button', { name: `Tambahkan (${count})` }));
  await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Foto bukti' })).toBeNull());
}

test('empat langkah berurutan; judul memuat nomor, Tipe, dan versi form', () => {
  setup();
  const steps = screen.getByRole('list', { name: 'Langkah' });
  expect(
    within(steps)
      .getAllByRole('listitem')
      .map((item) => item.textContent),
  ).toEqual(['1Form QC', '2Foto bukti', '3Stiker', '4Hasil']);
  expect(screen.getByRole('dialog')).toHaveTextContent('Catat Serial Number · ZX-001');
  expect(screen.getByRole('dialog')).toHaveTextContent('Zyra AX3000');
  expect(screen.getByRole('dialog')).toHaveTextContent('QC Router v5');
});

test('Lanjut ditahan sampai isian wajib terisi', async () => {
  setup();
  expect(next()).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('"Kondisi fisik" wajib diisi');
  await fillRequired();
  expect(next()).toBeEnabled();
});

test('Tipe wajib foto menahan Lanjut sampai proofMin terpenuhi', async () => {
  setup({ proofMin: 2 });
  await fillRequired();
  await userEvent.click(next());
  expect(screen.getByText(/Wajib foto minimal 2/)).toBeInTheDocument();
  expect(next()).toBeDisabled();
  await addPhotos(1);
  expect(screen.getByRole('status')).toHaveTextContent('Butuh 1 foto lagi');
  expect(next()).toBeDisabled();
  await addPhotos(1);
  await waitFor(() => expect(next()).toBeEnabled());
});

test('Tipe tanpa wajib foto: foto opsional dan boleh dilewati', async () => {
  setup({ proofMin: 0 });
  await fillRequired();
  await userEvent.click(next());
  expect(screen.getByText('Foto bukti opsional untuk Tipe ini')).toBeInTheDocument();
  expect(next()).toBeEnabled();
});

test('Tidak lolos wajib catatan; Tambahkan ke draft membawa form, foto, dan stiker', async () => {
  const { onDone } = setup({ proofMin: 1 });
  await fillRequired();
  await userEvent.click(next());
  await addPhotos(1);
  await waitFor(() => expect(next()).toBeEnabled());
  await userEvent.click(next());
  // Langkah Stiker: daftar stiker yang berlaku dimuat dari server.
  expect(await screen.findByRole('checkbox', { name: 'Stiker QC Lulus' })).toBeChecked();
  await userEvent.click(next());
  // Hasil
  await userEvent.click(screen.getByRole('button', { name: 'Tidak lolos' }));
  expect(next()).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('Catatan tidak lolos wajib diisi');
  expect(screen.getByText('Laporan rusak dibuat saat Anda menyimpan seluruh draft.')).toBeVisible();
  await userEvent.type(screen.getByLabelText(/Catatan tidak lolos/), '  Port LAN 3 mati ');
  expect(next()).toBeEnabled();
  await userEvent.click(screen.getByRole('button', { name: 'Tambahkan ke draft' }));
  expect(onDone).toHaveBeenCalledTimes(1);
  const result = onDone.mock.calls[0]?.[0] as QcFormDialogResult;
  expect(result.qcForm).toEqual({
    formId: 'f1',
    versionId: 'v5',
    version: 5,
    formName: 'QC Router',
    answers: { a: 'baik' },
    verdict: 'fail',
    failNote: 'Port LAN 3 mati',
  });
  expect(result.photos.map((photo) => photo.id)).toEqual(['p1']);
  // Stiker tidak disentuh = bawaan semua yang berlaku.
  expect(result.stickers).toBeNull();
});

test('Lolos tidak membawa catatan; stiker yang diubah menjadi pilihan eksplisit', async () => {
  const { onDone } = setup();
  await fillRequired();
  await userEvent.click(next());
  await userEvent.click(next());
  await userEvent.click(await screen.findByRole('checkbox', { name: 'Stiker QC Lulus' }));
  await userEvent.click(next());
  await userEvent.click(screen.getByRole('button', { name: 'Tambahkan ke draft' }));
  const result = onDone.mock.calls[0]?.[0] as QcFormDialogResult;
  expect(result.qcForm.verdict).toBe('pass');
  expect(result.qcForm.failNote).toBe('');
  expect(result.stickers).toEqual([]);
});

test('pair: dua nomor dalam satu dialog dan satu form', () => {
  setup({ serials: ['NX-1', 'NX-2'] });
  expect(screen.getByRole('dialog')).toHaveTextContent('Catat Serial Number · NX-1 + NX-2');
  expect(screen.getByText(/satu form untuk satu pasangan/)).toBeInTheDocument();
});

test('mode ubah: hanya Form QC dan Hasil, jawaban awal terisi, hasil tanpa foto/stiker', async () => {
  const { onDone } = setup({
    mode: 'edit',
    initial: {
      versionId: 'v5',
      version: 5,
      formName: 'QC Router',
      answers: { a: 'baik' },
      verdict: 'pass',
      failNote: '',
    },
  });
  const steps = screen.getByRole('list', { name: 'Langkah' });
  expect(
    within(steps)
      .getAllByRole('listitem')
      .map((item) => item.textContent),
  ).toEqual(['1Form QC', '2Hasil']);
  expect(screen.getByLabelText(/Kondisi fisik/)).toHaveValue('baik');
  await userEvent.click(next());
  await userEvent.click(screen.getByRole('button', { name: 'Simpan isian' }));
  expect(onDone).toHaveBeenCalledTimes(1);
  const edited = onDone.mock.calls[0]?.[0] as QcFormDialogResult;
  expect(edited.photos).toEqual([]);
});

test('hasil versi lama diubah terhadap definisi terbaru: jawaban untuk isian yang hilang dibuang diam-diam', async () => {
  const { onDone } = setup({
    mode: 'edit',
    initial: {
      versionId: 'v4',
      version: 4,
      formName: 'QC Router',
      answers: { a: 'baik', gone: 'x' },
      verdict: 'pass',
      failNote: '',
    },
  });
  await userEvent.click(next());
  await userEvent.click(screen.getByRole('button', { name: 'Simpan isian' }));
  const result = onDone.mock.calls[0]?.[0] as QcFormDialogResult;
  expect(result.qcForm.versionId).toBe('v5');
  expect(result.qcForm.answers).toEqual({ a: 'baik' });
});

test('Batal pada langkah pertama tanpa foto langsung menutup', async () => {
  const { onCancel } = setup();
  await userEvent.click(screen.getByRole('button', { name: 'Batal' }));
  expect(onCancel).toHaveBeenCalledTimes(1);
});

test('Batal setelah menambah foto meminta konfirmasi, lalu membuang foto di server', async () => {
  const { onCancel } = setup({ proofMin: 1 });
  await fillRequired();
  await userEvent.click(next());
  await addPhotos(1);
  await userEvent.click(screen.getByRole('button', { name: 'Kembali' }));
  await userEvent.click(screen.getByRole('button', { name: 'Batal' }));
  const confirm = await screen.findByRole('alertdialog', { name: 'Buang foto?' });
  await userEvent.click(within(confirm).getByRole('button', { name: 'Buang' }));
  expect(onCancel).toHaveBeenCalledTimes(1);
});

test('cek ulang (recheckSeed): jawaban terbawa diberi penanda "dari cek terakhir", isian gugur diumumkan lewat Alert, dan nilai bawaan verdict adalah Lolos', async () => {
  const { onDone } = setup({
    mode: 'edit',
    recheckSeed: {
      versionId: 'v4',
      version: 4,
      answers: { a: 'mulus', lama: 'hilang' },
      fields: [
        field('a', { label: 'Kondisi fisik', required: true }),
        field('lama', { label: 'Cek antena lama' }),
      ],
      verdict: 'fail',
    },
  });
  expect(screen.getByLabelText(/Kondisi fisik/)).toHaveValue('mulus');
  expect(screen.getByText('dari cek terakhir')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent(/Cek antena lama/);
  // Mengubah nilai menghapus penanda "dari cek terakhir" pada field itu.
  await userEvent.type(screen.getByLabelText(/Kondisi fisik/), ' ok');
  expect(screen.queryByText('dari cek terakhir')).not.toBeInTheDocument();

  // Langkah Hasil: verdict bawaan adalah "Lolos" (tidak membawa "Tidak lolos" dari hasil lama).
  await userEvent.click(next());
  expect(screen.getByRole('button', { name: 'Lolos' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Tidak lolos' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  expect(next()).toBeEnabled();

  await userEvent.click(next());
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(onDone.mock.calls[0]?.[0]?.qcForm).toMatchObject({
    versionId: 'v5',
    answers: { a: 'mulus ok' },
    verdict: 'pass',
    failNote: '',
  });
});

test('lockedVerdict mengunci hasil sesuai aksi cek ulang (pass tanpa catatan; fail wajib catatan tanpa pesan draft)', async () => {
  const onDonePass = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const first = render(
    <QueryClientProvider client={client}>
      <QcFormDialog
        mode="edit"
        item={ITEM}
        serials={['ZX-001']}
        definition={DEFINITION}
        lockedVerdict="pass"
        titlePrefix="Cek ulang"
        proofMin={0}
        onDone={onDonePass}
        onCancel={() => undefined}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByRole('dialog')).toHaveTextContent('Cek ulang · ZX-001');
  await fillRequired();
  await userEvent.click(next());
  expect(screen.getByRole('button', { name: 'Lolos' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Lolos' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Tidak lolos' })).toBeDisabled();
  await userEvent.click(next());
  expect(onDonePass).toHaveBeenCalledTimes(1);
  expect(onDonePass.mock.calls[0]?.[0]?.qcForm).toMatchObject({ verdict: 'pass', failNote: '' });
  first.unmount();

  const onDoneFail = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <QcFormDialog
        mode="edit"
        item={ITEM}
        serials={['ZX-002']}
        definition={DEFINITION}
        lockedVerdict="fail"
        titlePrefix="Cek ulang"
        proofMin={0}
        onDone={onDoneFail}
        onCancel={() => undefined}
      />
    </QueryClientProvider>,
  );
  await fillRequired();
  await userEvent.click(next());
  expect(screen.getByRole('button', { name: 'Tidak lolos' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Tidak lolos' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(screen.queryByText(/menyimpan seluruh draft/)).toBeNull();
  expect(next()).toBeDisabled();
  await userEvent.type(screen.getByLabelText(/Catatan tidak lolos/), 'Port 1 mati');
  expect(next()).toBeEnabled();
  await userEvent.click(next());
  expect(onDoneFail).toHaveBeenCalledTimes(1);
  expect(onDoneFail.mock.calls[0]?.[0]?.qcForm).toMatchObject({
    verdict: 'fail',
    failNote: 'Port 1 mati',
  });
});

test('formChangedNotice menampilkan peringatan perubahan form di langkah Form QC', () => {
  setup({
    mode: 'edit',
    formChangedNotice: 'Form QC berubah sejak berkas dibuat.',
    initial: {
      formId: 'f1',
      versionId: 'v5',
      version: 5,
      formName: 'QC Router',
      answers: { a: 'baik' },
      verdict: 'pass',
      failNote: '',
    },
  });
  expect(screen.getByRole('alert')).toHaveTextContent('Form QC berubah sejak berkas dibuat.');
});

test('G14(c): tidak ada pembungkus overflow-y-auto bersarang di dalam DialogContent', () => {
  setup();
  const dialog = screen.getByRole('dialog');
  expect(dialog.querySelector('[data-slot="dialog-scroll"] .overflow-y-auto')).toBeNull();
});

test('G14(e): bila initialStickers ada tetapi daftar stiker gagal/belum dimuat, pilihan awal dipertahankan (bukan [])', async () => {
  apiMock.mockImplementation((id: string) => {
    if (id === 'serials.stickerOptions') return Promise.reject(new Error('Jaringan putus'));
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
  const { onDone } = setup({
    initialStickers: new Map([['s1', 2]]),
    initialStickerNames: new Map([['s1', 'Stiker QC Lulus']]),
  });
  await fillRequired();
  await userEvent.click(next()); // Foto bukti
  await userEvent.click(next()); // Stiker (gagal dimuat)
  await userEvent.click(next()); // Hasil
  await userEvent.click(screen.getByRole('button', { name: 'Tambahkan ke draft' }));
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(onDone.mock.calls[0]?.[0]?.stickers).toEqual([
    { stickerId: 's1', name: 'Stiker QC Lulus', qty: 2 },
  ]);
});
