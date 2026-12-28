import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { StagingRow } from '@/modules/serial/lib/draft';
import { makeRow } from '@/modules/serial/test-support';
import { DraftTable } from './draft-table';

const row = (clientId: string, serial: string, patch: Partial<StagingRow> = {}) =>
  makeRow(serial, {
    clientId,
    itemLabel: 'RB750',
    buLabel: 'BU1',
    locationLabel: 'Jakarta',
    source: 'countrylock',
    ...patch,
  });

const ROWS = [row('1', 'SN0001'), row('2', 'SN0002')];
const TWO = [row('a', 'AAA111'), row('b', 'BBB222', { itemLabel: 'LiteBeam' })];
const recheckSecond = (entry: StagingRow) => entry.clientId === '2';
const none = () => false;

test('baris needsRecheck=true menampilkan badge "Perlu dicek ulang" berwarna beda dari status centang biasa', () => {
  render(
    <DraftTable
      rows={ROWS}
      needsRecheck={recheckSecond}
      canRecord={true}
      note=""
      onRecord={vi.fn()}
      onEdit={vi.fn()}
      onRemove={vi.fn()}
    />,
  );
  const rows = screen.getAllByRole('row').slice(1); // lewati header
  expect(rows[0]).toHaveTextContent('Tersimpan');
  expect(rows[0]).not.toHaveTextContent('Perlu dicek ulang');
  expect(rows[1]).toHaveTextContent('Perlu dicek ulang');
  const normalBadge = screen.getByText('Tersimpan');
  const recheckBadge = screen.getByText('Perlu dicek ulang');
  expect(normalBadge.getAttribute('data-color')).not.toBe(recheckBadge.getAttribute('data-color'));
});

test('tombol "Catat Serial Number" hanya bila canRecord', () => {
  render(
    <DraftTable
      rows={ROWS}
      needsRecheck={none}
      canRecord={false}
      note=""
      onRecord={vi.fn()}
      onEdit={vi.fn()}
      onRemove={vi.fn()}
    />,
  );
  expect(screen.queryByRole('button', { name: 'Catat Serial Number' })).toBeNull();
});

test('canRecord=true: klik tombol memanggil onRecord', async () => {
  const onRecord = vi.fn();
  render(
    <DraftTable
      rows={ROWS}
      needsRecheck={none}
      canRecord={true}
      note=""
      onRecord={onRecord}
      onEdit={vi.fn()}
      onRemove={vi.fn()}
    />,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Catat Serial Number' }));
  expect(onRecord).toHaveBeenCalledTimes(1);
});

test('tanpa baris: pesan kosong, bukan tabel kosong', () => {
  render(
    <DraftTable
      rows={[]}
      needsRecheck={none}
      canRecord={true}
      note=""
      onRecord={vi.fn()}
      onEdit={vi.fn()}
      onRemove={vi.fn()}
    />,
  );
  expect(screen.getByText('Belum ada serial di draft.')).toBeInTheDocument();
  expect(screen.queryByRole('table')).toBeNull();
});

test('kolom Business Unit dan Lokasi tampil (diport dari DraftSummary lama, regresi Task 9)', () => {
  render(
    <DraftTable
      rows={ROWS}
      needsRecheck={none}
      canRecord={true}
      note=""
      onRecord={vi.fn()}
      onEdit={vi.fn()}
      onRemove={vi.fn()}
    />,
  );
  const rows = screen.getAllByRole('row').slice(1);
  expect(rows[0]).toHaveTextContent('BU1');
  expect(rows[0]).toHaveTextContent('Jakarta');
});

test('note tampil sebagai status beralasan di bawah judul', () => {
  render(
    <DraftTable
      rows={[]}
      needsRecheck={none}
      canRecord={false}
      note="Masuk dulu untuk mencatat ke Daftar Serial Number. Hasil inject disimpan di komputer ini."
      onRecord={vi.fn()}
      onEdit={vi.fn()}
      onRemove={vi.fn()}
    />,
  );
  expect(screen.getByRole('status')).toHaveTextContent(/Masuk dulu untuk mencatat/);
});

function renderTwo(canRecord = true) {
  const onEdit = vi.fn();
  const onRemove = vi.fn();
  render(
    <DraftTable
      rows={TWO}
      needsRecheck={none}
      canRecord={canRecord}
      note=""
      onRecord={vi.fn()}
      onEdit={onEdit}
      onRemove={onRemove}
    />,
  );
  return { onEdit, onRemove };
}

test('pencarian menyaring menurut serial (juga MAC berpemisah) atau kolom lain', async () => {
  renderTwo();
  const search = screen.getByRole('searchbox', { name: 'Cari di draft' });
  await userEvent.type(search, 'litebeam');
  expect(screen.queryByText('AAA111')).toBeNull();
  expect(screen.getByText('BBB222')).toBeInTheDocument();
  await userEvent.clear(search);
  await userEvent.type(search, 'aa:a1');
  expect(screen.getByText('AAA111')).toBeInTheDocument();
  expect(screen.queryByText('BBB222')).toBeNull();
  await userEvent.type(search, 'zzz');
  expect(screen.getByText('Tidak ada serial yang cocok.')).toBeInTheDocument();
});

test('Ubah mengirim id baris; Hapus meminta konfirmasi dulu', async () => {
  const { onEdit, onRemove } = renderTwo();
  await userEvent.click(screen.getByRole('button', { name: 'Ubah BBB222' }));
  expect(onEdit).toHaveBeenCalledWith('b');
  await userEvent.click(screen.getByRole('button', { name: 'Hapus AAA111' }));
  expect(onRemove).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Batal' }));
  expect(onRemove).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Hapus AAA111' }));
  await userEvent.click(screen.getByRole('button', { name: 'Hapus 1 baris' }));
  expect(onRemove).toHaveBeenCalledWith('a');
});

test('tanpa izin mencatat: Ubah tidak ditawarkan, Hapus tetap ada', () => {
  renderTwo(false);
  expect(screen.queryByRole('button', { name: /^Ubah/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Hapus AAA111' })).toBeInTheDocument();
});

test('draft panjang: 100 baris dulu, sisanya lewat tombol; pencarian mencakup semua baris', async () => {
  const rows = Array.from({ length: 150 }, (_, i) => row(`r${i}`, `SN${i}X`));
  render(
    <DraftTable
      rows={rows}
      needsRecheck={none}
      canRecord={false}
      note=""
      onRecord={vi.fn()}
      onEdit={vi.fn()}
      onRemove={vi.fn()}
    />,
  );
  expect(screen.queryByText('SN149X')).toBeNull();
  await userEvent.type(screen.getByRole('searchbox', { name: 'Cari di draft' }), 'SN149');
  expect(screen.getByText('SN149X')).toBeInTheDocument();
  await userEvent.clear(screen.getByRole('searchbox', { name: 'Cari di draft' }));
  await userEvent.click(screen.getByRole('button', { name: 'Tampilkan lagi (50 baris lain)' }));
  expect(screen.getByText('SN149X')).toBeInTheDocument();
});

test('Tipe berform dan wajib foto di katalog: tidak ditulis Tersimpan atau Lolos', () => {
  render(
    <DraftTable
      rows={[row('a', 'AAA111', { itemId: 'i1' })]}
      needsRecheck={none}
      catalogItems={[
        {
          id: 'i1',
          brand: 'Ubiquiti',
          model: 'AF',
          aliases: [],
          qcFormId: 'form-1',
          businessUnits: [],
          stickerIds: [],
          stickerPhotos: [],
        },
      ]}
      canRecord={false}
      note=""
      onRecord={vi.fn()}
      onEdit={vi.fn()}
      onRemove={vi.fn()}
    />,
  );
  const [, line] = screen.getAllByRole('row');
  expect(line).toHaveTextContent('Lengkapi Form QC');
  expect(line).not.toHaveTextContent('Tersimpan');
  expect(line).not.toHaveTextContent('Lolos');
});
