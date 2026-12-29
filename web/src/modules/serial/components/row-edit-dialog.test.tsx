import type { SerialItemQcFormDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';
import { pickLink } from '@/test/link-field';
import { makeRow, optionsApi, proofRef, testMe } from '../test-support';
import { ProofSessionHost } from '../test-support-proof';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));
const prepareImageMock = vi.hoisted(() => vi.fn());
vi.mock('@/modules/files/image', () => ({ prepareImage: prepareImageMock }));
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => testMe() }));

import type { StagingRow } from '../lib/draft';
import type { ProofSession } from '../lib/use-proof-uploads';
import { RowEditDialog, type RowEditResult } from './row-edit-dialog';

beforeEach(() => {
  apiMock.mockReset();
  prepareImageMock.mockReset();
  prepareImageMock.mockResolvedValue({
    mime: 'image/webp',
    bytes: new Uint8Array(3),
    width: 10,
    height: 10,
  });
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) =>
    id === 'serialProofs.upload'
      ? Promise.resolve({
          id: 'new1',
          state: 'draft',
          mime: 'image/webp',
          size: 100,
          width: 10,
          height: 10,
          filename: 'bukti-new1.webp',
          error: null,
        })
      : optionsApi(id, input),
  );
});

function renderDialog(
  row: StagingRow = makeRow('AAA111'),
  checkSerial: (serial: string) => string | null = () => null,
  qcDefinition?: SerialItemQcFormDto,
) {
  // Bawaan: induk menerima hasilnya (memanggil `accept`).
  const onApply = vi.fn<(result: RowEditResult, accept: () => boolean) => void>((_, accept) => {
    accept();
  });
  const onClose = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ProofSessionHost>
        {(proof) => (
          <RowEditDialog
            proof={proof}
            row={row}
            checkSerial={checkSerial}
            onClose={onClose}
            onApply={onApply}
            showStamp
            qcDefinition={qcDefinition}
          />
        )}
      </ProofSessionHost>
    </QueryClientProvider>,
  );
  return { onApply, onClose };
}

const removedIds = () =>
  apiMock.mock.calls
    .filter((call) => call[0] === 'serialProofs.remove')
    .map((call) => (call[1] as { id: string }).id);

async function ready() {
  const dialog = await screen.findByRole('dialog', { name: /^Ubah baris/ });
  const apply = within(dialog).getByRole('button', { name: 'Terapkan' });
  await waitFor(() => expect(apply).toBeEnabled());
  return { dialog, apply };
}

test('memuat semua kolom baris dalam satu form dan tidak langsung memfokus input serial', async () => {
  renderDialog(
    makeRow('AAA111', {
      note: 'periksa',
      sample: true,
      proofPhotos: [proofRef('p1')],
    }),
  );
  const { dialog } = await ready();
  expect(within(dialog).getByLabelText('Serial baris')).not.toHaveFocus();
  expect(dialog).toHaveFocus();
  expect(within(dialog).getByLabelText('Serial baris')).toHaveValue('AAA111');
  expect(within(dialog).getByRole('combobox', { name: 'Tipe baris' })).toBeInTheDocument();
  expect(within(dialog).getByRole('combobox', { name: 'Lokasi baris' })).toBeInTheDocument();
  expect(within(dialog).getByLabelText('Tanggal uji baris')).toHaveValue('2026-11-12');
  expect(within(dialog).getByRole('checkbox', { name: 'Sample' })).toBeChecked();
  // Catatan = editor Markdown (Tiptap), bukan kolom teks.
  expect(within(dialog).getByRole('textbox', { name: 'Catatan baris' })).toHaveTextContent(
    'periksa',
  );
  expect(await within(dialog).findByRole('checkbox', { name: 'Stiker A' })).toBeInTheDocument();
  expect(within(dialog).getByText('Foto bukti (1)')).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Tambah foto' })).toBeInTheDocument();
  expect(dialog.querySelector('select')).toBeNull();
});

test('Terapkan membawa nilai yang diubah (serial dinormalisasi)', async () => {
  const commit = vi.fn(() => null);
  const { onApply } = renderDialog(makeRow('AAA111'), commit);
  const { dialog, apply } = await ready();
  const serial = within(dialog).getByLabelText('Serial baris');
  await userEvent.clear(serial);
  await userEvent.type(serial, 'bbb222');
  await userEvent.clear(within(dialog).getByLabelText('Catatan baris'));
  await userEvent.type(within(dialog).getByLabelText('Catatan baris'), ' baru ');
  await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Sample' }));
  await userEvent.click(apply);
  expect(commit).toHaveBeenCalledWith('BBB222');
  expect(onApply).toHaveBeenCalledOnce();
  expect(onApply.mock.calls[0]?.[0]).toMatchObject({
    serial: 'BBB222',
    note: 'baru',
    sample: true,
    testDate: '2026-11-12',
    item: { itemId: 'i1', buId: 'b1' },
    location: { id: 'l1' },
    stickers: [{ stickerId: 's1', name: 'Stiker A', qty: 1 }],
  });
});

test('serial duplikat ditolak: pesan tampil dan tidak diterapkan', async () => {
  const { onApply } = renderDialog(makeRow('AAA111'), () => 'Serial sudah ada di tabel');
  const { dialog, apply } = await ready();
  const serial = within(dialog).getByLabelText('Serial baris');
  await userEvent.clear(serial);
  await userEvent.type(serial, 'bbb222');
  await userEvent.click(apply);
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Serial sudah ada di tabel');
  expect(onApply).not.toHaveBeenCalled();
});

test('serial tidak diubah tidak memanggil checkSerial', async () => {
  const commit = vi.fn(() => 'harusnya tidak dipanggil');
  const { onApply } = renderDialog(makeRow('AAA111'), commit);
  const { apply } = await ready();
  await userEvent.click(apply);
  expect(commit).not.toHaveBeenCalled();
  expect(onApply).toHaveBeenCalledOnce();
});

test('mengganti item mengosongkan pilihan stiker lama lalu memakai bawaan item baru', async () => {
  const { onApply } = renderDialog(
    makeRow('AAA111', { stickers: [{ stickerId: 's1', name: 'Stiker A', qty: 3 }] }),
  );
  const { dialog, apply } = await ready();
  await pickLink(within(dialog), 'Tipe baris', 'Aruba 2930');
  await within(dialog).findByRole('checkbox', { name: 'Stiker C' });
  await waitFor(() => expect(apply).toBeEnabled());
  await userEvent.click(apply);
  expect(onApply.mock.calls[0]?.[0].stickers).toEqual([
    { stickerId: 's3', name: 'Stiker C', qty: 1 },
  ]);
});

test('tanggal uji dikosongkan menonaktifkan Terapkan', async () => {
  renderDialog();
  const { dialog, apply } = await ready();
  await userEvent.clear(within(dialog).getByLabelText('Tanggal uji baris'));
  expect(apply).toBeDisabled();
});

test('membuang foto lama baru menghapusnya di server saat Terapkan; Batal tidak menghapus', async () => {
  const row = makeRow('AAA111', { proofPhotos: [proofRef('p1'), proofRef('p2')] });
  const { onApply } = renderDialog(row);
  const { dialog, apply } = await ready();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Buang foto 1, AAA111' }));
  expect(within(dialog).getByText('Foto bukti (1)')).toBeInTheDocument();
  expect(removedIds()).toEqual([]);
  await userEvent.click(apply);
  expect(removedIds()).toEqual(['p1']);
  expect(onApply.mock.calls[0]?.[0].proofPhotos.map((photo) => photo.id)).toEqual(['p2']);
});

test('Terapkan ditolak induk (gerbang): foto yang dibuang tidak dihapus di server, juga setelah Batal', async () => {
  const { onApply } = renderDialog(makeRow('AAA111', { proofPhotos: [proofRef('p1')] }));
  onApply.mockImplementation(() => {});
  const { dialog, apply } = await ready();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Buang foto 1, AAA111' }));
  await userEvent.click(apply);
  expect(onApply).toHaveBeenCalledOnce();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));
  expect(removedIds()).toEqual([]);
});

test('Batal setelah membuang foto lama tidak menghapus apa pun di server', async () => {
  const row = makeRow('AAA111', { proofPhotos: [proofRef('p1')] });
  const { onApply, onClose } = renderDialog(row);
  const { dialog } = await ready();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Buang foto 1, AAA111' }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(onApply).not.toHaveBeenCalled();
  expect(removedIds()).toEqual([]);
});

test('batas foto per entri menonaktifkan Tambah foto', async () => {
  const row = makeRow('AAA111', {
    proofPhotos: ['p1', 'p2', 'p3', 'p4', 'p5'].map(proofRef),
  });
  renderDialog(row);
  const { dialog } = await ready();
  expect(within(dialog).getByRole('button', { name: 'Tambah foto' })).toBeDisabled();
  expect(within(dialog).getByText('Batas 5 foto tercapai.')).toBeInTheDocument();
});

async function addOnePhoto(dialog: HTMLElement) {
  await userEvent.click(within(dialog).getByRole('button', { name: 'Tambah foto' }));
  const input = document.body.querySelector(
    'input[type="file"]:not([capture])',
  ) as HTMLInputElement;
  fireEvent.change(input, {
    target: { files: [new File([new Uint8Array(4)], 'foto.jpg', { type: 'image/jpeg' })] },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Tambahkan (1)' }));
  await waitFor(() => expect(within(dialog).getByText('Foto bukti (1)')).toBeInTheDocument());
}

test('StrictMode: foto yang ditambahkan lalu dibatalkan dibuang di server', async () => {
  const onClose = vi.fn();
  render(
    <StrictMode>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ProofSessionHost>
          {(proof) => (
            <RowEditDialog
              proof={proof}
              row={makeRow('AAA111')}
              checkSerial={() => null}
              onClose={onClose}
              onApply={vi.fn()}
            />
          )}
        </ProofSessionHost>
      </QueryClientProvider>
    </StrictMode>,
  );
  const { dialog } = await ready();
  await addOnePhoto(dialog);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(removedIds()).toEqual(['new1']);
});

test('StrictMode: foto yang ditambahkan lalu diterapkan tidak dibuang', async () => {
  const onApply = vi.fn();
  render(
    <StrictMode>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ProofSessionHost>
          {(proof) => (
            <RowEditDialog
              proof={proof}
              row={makeRow('AAA111')}
              checkSerial={() => null}
              onClose={vi.fn()}
              onApply={onApply}
            />
          )}
        </ProofSessionHost>
      </QueryClientProvider>
    </StrictMode>,
  );
  const { dialog, apply } = await ready();
  await addOnePhoto(dialog);
  await userEvent.click(apply);
  expect(onApply.mock.calls[0]?.[0].proofPhotos.map((photo: { id: string }) => photo.id)).toEqual([
    'new1',
  ]);
  expect(removedIds()).toEqual([]);
});

test('membuka lalu Terapkan tanpa menyentuh catatan mengembalikan catatan persis seperti semula (tanpa normalisasi diam-diam)', async () => {
  // Catatan lama teks biasa: baris baru tunggal, garis bawah, tanda bintang, spasi di ujung.
  const original = '  baris satu\nbaris dua_x_ *y*  \n';
  const { onApply } = renderDialog(makeRow('AAA111', { note: original }));
  const { dialog, apply } = await ready();
  // Ubah kolom lain agar jelas yang diterapkan hanya itu.
  await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Sample' }));
  await userEvent.click(apply);
  expect(onApply).toHaveBeenCalledOnce();
  expect(onApply.mock.calls[0]?.[0].note).toBe(original);
});

test('catatan yang disunting pengguna tetap dipangkas', async () => {
  const { onApply } = renderDialog(makeRow('AAA111', { note: 'lama' }));
  const { dialog, apply } = await ready();
  await userEvent.type(within(dialog).getByLabelText('Catatan baris'), ' tambah ');
  await userEvent.click(apply);
  expect(onApply.mock.calls[0]?.[0].note).toBe(onApply.mock.calls[0]?.[0].note.trim());
  expect(onApply.mock.calls[0]?.[0].note).toContain('tambah');
});

test('baris hasil inject Country Lock: field serial terkunci dan serial tetap saat Terapkan', async () => {
  const { onApply } = renderDialog(makeRow('AAA111', { source: 'countrylock' }));
  const { dialog, apply } = await ready();
  const serial = within(dialog).getByLabelText('Serial baris');
  expect(serial).toBeDisabled();
  expect(
    within(dialog).getByText('Serial dari perangkat, tidak dapat diubah.'),
  ).toBeInTheDocument();
  await userEvent.click(apply);
  expect(onApply).toHaveBeenCalledWith(
    expect.objectContaining({ serial: 'AAA111' }),
    expect.any(Function),
  );
});

test('baris manual: field serial tetap dapat diubah', async () => {
  renderDialog(makeRow('AAA111'));
  const { dialog } = await ready();
  expect(within(dialog).getByLabelText('Serial baris')).toBeEnabled();
});

/** Membuat unggahan foto menggantung sampai dilepas; mencatat yang dibatalkan lewat AbortSignal. */
function holdUploads() {
  const state = { release: [] as Array<() => void>, aborted: 0 };
  apiMock.mockImplementation(
    (id: string, input: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
      if (id !== 'serialProofs.upload') return optionsApi(id, input);
      return new Promise((resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          state.aborted += 1;
          reject(new DOMException('Dibatalkan', 'AbortError'));
        });
        state.release.push(() =>
          resolve({
            id: 'late1',
            state: 'draft',
            mime: 'image/webp',
            size: 100,
            width: 10,
            height: 10,
            filename: 'bukti-late1.webp',
            error: null,
          }),
        );
      });
    },
  );
  return state;
}

test('foto baru diunggah di latar: kartu progres tampil, Terapkan menunggu, lalu foto masuk daftar dan terapkan', async () => {
  const held = holdUploads();
  const { onApply } = renderDialog();
  const { dialog, apply } = await ready();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Tambah foto' }));
  const input = document.body.querySelector(
    'input[type="file"]:not([capture])',
  ) as HTMLInputElement;
  fireEvent.change(input, {
    target: { files: [new File([new Uint8Array(4)], 'foto.jpg', { type: 'image/jpeg' })] },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Tambahkan (1)' }));
  expect(await within(dialog).findByTestId('attachment-pending')).toBeInTheDocument();
  expect(within(dialog).getByText('Menunggu 1 foto selesai diunggah')).toBeInTheDocument();
  expect(apply).toBeDisabled();
  await waitFor(() => expect(held.release).toHaveLength(1));
  held.release[0]?.();
  await waitFor(() => expect(within(dialog).getByText('Foto bukti (1)')).toBeInTheDocument());
  await waitFor(() => expect(apply).toBeEnabled());
  expect(within(dialog).queryByTestId('attachment-pending')).not.toBeInTheDocument();
  await userEvent.click(apply);
  expect(onApply.mock.calls[0]?.[0].proofPhotos.map((photo) => photo.id)).toEqual(['late1']);
  expect(removedIds()).toEqual([]);
});

test('Batal saat foto baru masih diunggah membatalkan unggahannya', async () => {
  const held = holdUploads();
  const { onClose, onApply } = renderDialog();
  const { dialog } = await ready();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Tambah foto' }));
  const input = document.body.querySelector(
    'input[type="file"]:not([capture])',
  ) as HTMLInputElement;
  fireEvent.change(input, {
    target: { files: [new File([new Uint8Array(4)], 'foto.jpg', { type: 'image/jpeg' })] },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Tambahkan (1)' }));
  await waitFor(() => expect(held.release).toHaveLength(1));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(held.aborted).toBe(1);
  expect(onApply).not.toHaveBeenCalled();
});

test('foto bukti memakai tampilan lampiran bersama (daftar bernama serial baris)', async () => {
  renderDialog(makeRow('AAA111', { proofPhotos: [proofRef('p1')] }));
  const { dialog } = await ready();
  expect(within(dialog).getByRole('list', { name: 'Lampiran AAA111' })).toBeInTheDocument();
});

/** Render dengan baris yang dapat diubah dari luar (meniru halaman yang menempelkan foto selesai ke baris). */
function renderLive(initial: StagingRow) {
  const onApply = vi.fn<(result: RowEditResult) => void>();
  const handle: {
    session: ProofSession | null;
    setRow: (row: StagingRow) => void;
  } = { session: null, setRow: () => undefined };
  function Live() {
    const [row, setRow] = useState(initial);
    handle.setRow = setRow;
    return (
      <ProofSessionHost onRow={() => true}>
        {(proof) => {
          handle.session = proof;
          return (
            <RowEditDialog
              proof={proof}
              row={row}
              checkSerial={() => null}
              onClose={vi.fn()}
              onApply={onApply}
              showStamp
            />
          );
        }}
      </ProofSessionHost>
    );
  }
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Live />
    </QueryClientProvider>,
  );
  return { onApply, handle };
}

const queuedFile = (name: string) => ({
  key: name,
  name,
  file: new File([new Uint8Array(4)], `${name}.jpg`, { type: 'image/jpeg' }),
});

test('F3: foto baris yang selesai di latar selagi dialog terbuka tidak hilang saat Terapkan', async () => {
  const held = holdUploads();
  const row = makeRow('AAA111');
  const { onApply, handle } = renderLive(row);
  const { dialog, apply } = await ready();
  // Unggahan milik BARIS (bukan dialog) masih berjalan: tampil di dialog dan menahan Terapkan.
  act(() => handle.session?.uploads.forOwner(row.clientId).add([queuedFile('latar')]));
  expect(await within(dialog).findByTestId('attachment-pending')).toBeInTheDocument();
  await waitFor(() => expect(apply).toBeDisabled());
  await waitFor(() => expect(held.release).toHaveLength(1));
  held.release[0]?.();
  // Halaman menempelkan foto selesai ke baris (prop baris berubah selagi dialog terbuka).
  await waitFor(() => expect(within(dialog).queryByTestId('attachment-pending')).toBeNull());
  act(() => handle.setRow({ ...row, proofPhotos: [proofRef('late1')] }));
  await waitFor(() => expect(within(dialog).getByText('Foto bukti (1)')).toBeInTheDocument());
  await waitFor(() => expect(apply).toBeEnabled());
  await userEvent.click(apply);
  expect(onApply.mock.calls[0]?.[0].proofPhotos.map((photo) => photo.id)).toEqual(['late1']);
  expect(removedIds()).toEqual([]);
});

test('F3: unggahan gagal milik baris menahan Terapkan (tidak dibuang diam-diam) sampai dibuang', async () => {
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) =>
    id === 'serialProofs.upload'
      ? Promise.reject(new Error('Server menolak'))
      : optionsApi(id, input),
  );
  const row = makeRow('AAA111');
  const { handle } = renderLive(row);
  const { dialog, apply } = await ready();
  act(() => handle.session?.uploads.forOwner(row.clientId).add([queuedFile('gagal')]));
  expect(await within(dialog).findByText('Server menolak')).toBeInTheDocument();
  expect(apply).toBeDisabled();
  expect(within(dialog).getByText(/Ada foto yang gagal diunggah/)).toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole('button', { name: /^Buang / }));
  await waitFor(() => expect(apply).toBeEnabled());
});

test('F3: unggahan gagal milik dialog juga menahan Terapkan (tidak dibuang diam-diam)', async () => {
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) =>
    id === 'serialProofs.upload'
      ? Promise.reject(new Error('Server menolak'))
      : optionsApi(id, input),
  );
  renderDialog();
  const { dialog, apply } = await ready();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Tambah foto' }));
  const input = document.body.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, {
    target: { files: [new File([new Uint8Array(4)], 'foto.jpg', { type: 'image/jpeg' })] },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Tambahkan (1)' }));
  expect(await within(dialog).findByText('Server menolak')).toBeInTheDocument();
  expect(apply).toBeDisabled();
});

test('F7: seret-lepas ke area foto membuka dialog berisi berkas itu', async () => {
  renderDialog();
  const { dialog } = await ready();
  const zone = dialog.querySelector('[data-file-drop-zone]') as HTMLElement;
  fireEvent.drop(zone, {
    dataTransfer: {
      files: [new File([new Uint8Array(4)], 'seret.jpg', { type: 'image/jpeg' })],
      types: ['Files'],
    },
  });
  expect(await screen.findByRole('button', { name: 'Tambahkan (1)' })).toBeInTheDocument();
});

test('P6: dialog Ubah baris layar penuh di ponsel; lebar desktop tetap', async () => {
  renderDialog();
  const { dialog } = await ready();
  expect(dialog).toHaveAttribute('data-size', 'full-on-phone');
  expect(dialog.className).toContain('max-md:data-[size=full-on-phone]:h-[var(--vvh,100dvh)]');
  expect(dialog.className).toContain(
    'max-md:data-[size=full-on-phone]:pt-[env(safe-area-inset-top)]',
  );
  expect(dialog.className).toContain('sm:max-w-lg');
});

test('unit berpasangan: field Serial ke-2 tampil dan diterapkan; kedua nomor sama ditolak', async () => {
  const commit = vi.fn(() => null);
  const { onApply } = renderDialog(
    makeRow('AAA111', { serialCount: 2, serial2: '' } as Partial<StagingRow>),
    commit,
  );
  const { dialog, apply } = await ready();
  const second = within(dialog).getByLabelText('Serial ke-2');
  await userEvent.type(second, 'aaa111');
  await userEvent.click(apply);
  expect(
    await within(dialog).findByText('Kedua serial dalam satu unit tidak boleh sama'),
  ).toBeInTheDocument();
  expect(onApply).not.toHaveBeenCalled();
  await userEvent.clear(second);
  await userEvent.type(second, 'bbb222');
  await userEvent.click(apply);
  expect(commit).toHaveBeenCalledWith('AAA111', 'BBB222');
  expect(onApply).toHaveBeenCalledWith(
    expect.objectContaining({ serial2: 'BBB222' }),
    expect.any(Function),
  );
});

test('ganti item pair ke item bernomor satu dengan SN 2 terisi: konfirmasi; Batal menahan item, Kosongkan mengosongkan SN 2', async () => {
  const { onApply } = renderDialog(
    makeRow('AAA111', { serialCount: 2, serial2: 'BBB222' } as Partial<StagingRow>),
  );
  const { dialog, apply } = await ready();
  await pickLink(screen, 'Tipe baris', 'Aruba 2930');
  const confirm = await screen.findByRole('alertdialog', { name: 'Kosongkan SN 2 pada 1 baris?' });
  await userEvent.click(within(confirm).getByRole('button', { name: 'Batal' }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect((within(dialog).getByLabelText('Serial ke-2') as HTMLInputElement).value).toBe('BBB222');

  await pickLink(screen, 'Tipe baris', 'Aruba 2930');
  await userEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Kosongkan' }),
  );
  expect(within(dialog).queryByLabelText('Serial ke-2')).toBeNull();
  await userEvent.click(apply);
  const result = onApply.mock.calls[0]?.[0];
  expect(result?.item.itemId).toBe('i2');
  expect(result?.serial2).toBeUndefined();
});

test('tanpa SN 2 terisi, ganti ke item bernomor satu tidak meminta konfirmasi', async () => {
  renderDialog(makeRow('AAA111', { serialCount: 2, serial2: '' } as Partial<StagingRow>));
  await ready();
  await pickLink(screen, 'Tipe baris', 'Aruba 2930');
  expect(screen.queryByRole('alertdialog')).toBeNull();
});

test('mengosongkan pilihan Item pada baris pair ber-SN 2 tidak meminta konfirmasi; memilih item bernomor satu sesudahnya tetap meminta', async () => {
  renderDialog(makeRow('AAA111', { serialCount: 2, serial2: 'BBB222' } as Partial<StagingRow>));
  await ready();
  await userEvent.click(screen.getByRole('button', { name: 'Kosongkan Tipe baris' }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  await pickLink(screen, 'Tipe baris', 'Aruba 2930');
  expect(
    await screen.findByRole('alertdialog', { name: 'Kosongkan SN 2 pada 1 baris?' }),
  ).toBeInTheDocument();
});

const TEST_QC_DEF: SerialItemQcFormDto = {
  formId: 'f1',
  name: 'QC Router',
  versionId: 'v1',
  version: 1,
  fields: [
    {
      key: 'k1',
      type: 'text',
      label: 'Cek fisik',
      help: '',
      required: true,
      unit: '',
      options: [],
    },
  ],
};

const TEST_QC_FORM = {
  formId: 'f1',
  versionId: 'v1',
  version: 1,
  formName: 'QC Router',
  answers: { k1: 'Baik' },
  verdict: 'pass' as const,
  failNote: '',
};

test('O12: baris berform menahan Terapkan selama definisi form pending lalu aktif setelah definisi termuat', async () => {
  let resolveItems: ((value: unknown) => void) | null = null;
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serials.itemOptions' && Array.isArray(input.itemIds)) {
      return new Promise((resolve) => {
        resolveItems = resolve;
      });
    }
    return optionsApi(id, input);
  });

  const { onApply } = renderDialog(
    makeRow('AAA111', { qcForm: TEST_QC_FORM, qcFormRequired: true }),
  );
  const dialog = await screen.findByRole('dialog', { name: /^Ubah baris/ });
  // Stiker sudah termuat, tetapi definisi form masih pending -> Terapkan WAJIB nonaktif.
  await within(dialog).findByRole('checkbox', { name: 'Stiker A' });
  const apply = within(dialog).getByRole('button', { name: 'Terapkan' });
  expect(apply).toBeDisabled();
  expect(within(dialog).getByText(/Memuat definisi Form QC/)).toBeInTheDocument();

  act(() =>
    resolveItems?.({
      items: [
        {
          id: 'i1',
          label: 'Cisco C9200',
          buIds: ['b1'],
          buOptions: [{ id: 'b1', code: 'BU1', name: 'Business Unit 1' }],
          qcForm: TEST_QC_DEF,
        },
      ],
      nextCursor: null,
    }),
  );

  await waitFor(() => expect(apply).toBeEnabled());
  await userEvent.click(apply);
  expect(onApply).toHaveBeenCalledWith(
    expect.objectContaining({ qcForm: TEST_QC_FORM, qcFormRequired: true }),
    expect.any(Function),
  );
});

test('O12: baris berform atau qcFormRequired menahan Terapkan saat definisi gagal dimuat dan dapat dicoba lagi', async () => {
  let failOnce = true;
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serials.itemOptions' && Array.isArray(input.itemIds)) {
      if (failOnce) {
        failOnce = false;
        return Promise.reject(new Error('Jaringan putus'));
      }
      return Promise.resolve({
        items: [
          {
            id: 'i1',
            label: 'Cisco C9200',
            buIds: ['b1'],
            buOptions: [{ id: 'b1', code: 'BU1', name: 'Business Unit 1' }],
            qcForm: TEST_QC_DEF,
          },
        ],
        nextCursor: null,
      });
    }
    return optionsApi(id, input);
  });

  const { onApply } = renderDialog(
    makeRow('AAA111', { qcForm: TEST_QC_FORM, qcFormRequired: true }),
  );
  const dialog = await screen.findByRole('dialog', { name: /^Ubah baris/ });
  await within(dialog).findByRole('checkbox', { name: 'Stiker A' });
  expect(await within(dialog).findByText(/Definisi Form QC gagal dimuat/)).toBeInTheDocument();
  const apply = within(dialog).getByRole('button', { name: 'Terapkan' });
  expect(apply).toBeDisabled();

  // Coba lagi berhasil -> definisi tersedia, Terapkan aktif, qcForm lama utuh.
  await userEvent.click(within(dialog).getByRole('button', { name: 'Coba lagi' }));
  await waitFor(() => expect(apply).toBeEnabled());
  await userEvent.click(apply);
  expect(onApply).toHaveBeenCalledWith(
    expect.objectContaining({ qcForm: TEST_QC_FORM, qcFormRequired: true }),
    expect.any(Function),
  );
});

test('O12: baris berform yang form-nya sudah nonaktif/dilepas di server (tanpa needsFormRefill) tidak membuang qcForm lama saat Terapkan', async () => {
  const { onApply } = renderDialog(makeRow('AAA111', { qcForm: TEST_QC_FORM }));
  const { apply } = await ready();
  await userEvent.click(apply);
  expect(onApply).toHaveBeenCalledWith(
    expect.objectContaining({ qcForm: TEST_QC_FORM }),
    expect.any(Function),
  );
});

test('O12: bila qcDefinition sudah tersedia (mis. dari cache/lookupMany), Terapkan langsung aktif tanpa menunggu itemOptions', async () => {
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serials.itemOptions' && Array.isArray(input.itemIds)) {
      return Promise.reject(new Error('Tidak seharusnya dipanggil'));
    }
    return optionsApi(id, input);
  });
  const { onApply } = renderDialog(
    makeRow('AAA111', { qcForm: TEST_QC_FORM, qcFormRequired: true }),
    () => null,
    TEST_QC_DEF,
  );
  const { apply } = await ready();
  await userEvent.click(apply);
  expect(onApply).toHaveBeenCalledWith(
    expect.objectContaining({ qcForm: TEST_QC_FORM, qcFormRequired: true }),
    expect.any(Function),
  );
});

test('O5: baris cek ulang pada item nonaktif/di luar BU memakai definisi existing.qcForm dari lookupMany', async () => {
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serials.itemOptions' && Array.isArray(input.itemIds)) {
      return Promise.resolve({ items: [], nextCursor: null });
    }
    return optionsApi(id, input);
  });
  const { onApply } = renderDialog(
    makeRow('HID001', {
      itemId: 'i-hidden',
      itemLabel: 'Tipe Nonaktif',
      mode: 'recheck',
      stickers: [],
      qcForm: TEST_QC_FORM,
      qcFormRequired: true,
      existing: {
        id: 'sn-hid',
        itemId: 'i-hidden',
        itemLabel: 'Tipe Nonaktif',
        buId: 'b1',
        buCode: 'BU1',
        buName: 'Business Unit 1',
        status: 'good',
        hasOpenCase: false,
        recheckBuIds: ['b1'],
        proofMin: 0,
        qcForm: TEST_QC_DEF,
      },
    }),
  );
  const { dialog, apply } = await ready();
  expect(within(dialog).getByText('Form QC: QC Router v1')).toBeInTheDocument();
  await userEvent.click(apply);
  expect(onApply).toHaveBeenCalledWith(
    expect.objectContaining({ qcForm: TEST_QC_FORM, qcFormRequired: true }),
    expect.any(Function),
  );
});
