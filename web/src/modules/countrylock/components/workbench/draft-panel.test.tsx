import type { DesktopCatalogDto } from '@shared/desktop-catalog';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { StagingRow } from '@/modules/serial/lib/draft';
import { markSending } from '@/modules/serial/lib/saved-rows';
import { makeRow } from '@/modules/serial/test-support';
import { mockMatchMedia } from '@/test/match-media';
import { DraftPanel } from './draft-panel';

let media: ReturnType<typeof mockMatchMedia>;
beforeEach(() => {
  media = mockMatchMedia(true);
});
afterEach(() => media.restore());

const row = (clientId: string, serial: string, patch: Partial<StagingRow> = {}) =>
  makeRow(serial, {
    clientId,
    itemLabel: 'RB750',
    buLabel: 'BU1',
    locationLabel: 'Jakarta',
    source: 'countrylock',
    ...patch,
  });

let latest: StagingRow[] = [];
function setup(initial: StagingRow[], catalog: DesktopCatalogDto | null = null) {
  function Host() {
    const [rows, setRows] = useState(initial);
    latest = rows;
    return (
      <DraftPanel
        draft={{ rows, replace: setRows }}
        catalog={catalog}
        canRecord={false}
        note="Masuk dulu untuk mencatat."
        onRecord={() => undefined}
      />
    );
  }
  render(<Host />);
}

const TWO = () => [row('a', 'AAA111'), row('b', 'BBB222', { itemLabel: 'LiteBeam' })];
const search = () => screen.getByRole('searchbox', { name: 'Cari di draft' });

test('tanpa izin: tabel draft yang sama, hanya-baca; tanpa Catat dan tanpa Detail', () => {
  setup(TWO());
  expect(screen.getByRole('table')).toHaveTextContent('Lokasi dan tanggal uji');
  expect(screen.queryByRole('button', { name: 'Catat Serial Number' })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Detail/ })).toBeNull();
  expect(screen.getByLabelText('Tanggal uji AAA111')).toBeDisabled();
});

test('hasil inject gagal ditandai "Perlu dicek ulang"', () => {
  setup([
    row('a', 'AAA111', {
      inject: { at: '2026-12-30T00:00:00.000Z', outcome: 'failed', country: '' } as never,
    }),
  ]);
  expect(screen.getByText('Perlu dicek ulang')).toBeInTheDocument();
});

test('pencarian menyaring serial (juga MAC berpemisah) atau Tipe', async () => {
  setup(TWO());
  await userEvent.type(search(), 'litebeam');
  expect(screen.queryByText('AAA111')).toBeNull();
  expect(screen.getByText('BBB222')).toBeInTheDocument();
  await userEvent.clear(search());
  await userEvent.type(search(), 'aa:a1');
  expect(screen.getByText('AAA111')).toBeInTheDocument();
  expect(screen.queryByText('BBB222')).toBeNull();
  await userEvent.type(search(), 'zzz');
  expect(screen.getByText('Tidak ada serial yang cocok.')).toBeInTheDocument();
});

test('pilih semua dan hapus massal hanya atas baris yang tampil', async () => {
  setup(TWO());
  await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih baris AAA111' }));
  await userEvent.type(search(), 'bbb');
  // Baris yang tersaring keluar tidak ikut terpilih.
  expect(latest.map((r) => r.selected)).toEqual([false, false]);
  await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih semua baris' }));
  expect(latest.map((r) => r.selected)).toEqual([false, true]);
  await userEvent.click(
    within(screen.getByRole('region', { name: 'Aksi baris terpilih' })).getByRole('button', {
      name: 'Hapus',
    }),
  );
  await userEvent.click(screen.getByRole('button', { name: 'Hapus 1 baris' }));
  expect(latest.map((r) => r.serial)).toEqual(['AAA111']);
});

test('draft panjang: 100 baris dulu; pencarian mencakup semuanya', async () => {
  setup(Array.from({ length: 150 }, (_, i) => row(`r${i}`, `SN${i}X`)));
  expect(screen.queryByText('SN149X')).toBeNull();
  await userEvent.type(search(), 'SN149');
  expect(screen.getByText('SN149X')).toBeInTheDocument();
  await userEvent.clear(search());
  await userEvent.click(screen.getByRole('button', { name: 'Tampilkan lagi (50 baris lain)' }));
  expect(screen.getByText('SN149X')).toBeInTheDocument();
}, 30_000);

test('Tipe berform di katalog: ditandai belum diisi', () => {
  setup([row('a', 'AAA111', { itemId: 'i1' })], {
    items: [{ id: 'i1', qcFormId: 'f1', proofRequired: false, proofMin: 0 }],
    qcForms: [{ id: 'f1', name: 'Form', versionId: 'v1', version: 1, fields: [] }],
  } as never);
  expect(screen.getByText('Form belum diisi')).toBeInTheDocument();
  expect(screen.getByText('Lengkapi Form QC')).toBeInTheDocument();
});

test('baris yang masih dikirim tidak bisa dihapus dari daftar hanya-baca', async () => {
  setup(TWO());
  await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih semua baris' }));
  await userEvent.click(
    within(screen.getByRole('region', { name: 'Aksi baris terpilih' })).getByRole('button', {
      name: 'Hapus',
    }),
  );
  // Kiriman mulai selagi dialog konfirmasi terbuka.
  let release = () => {};
  act(() => {
    release = markSending(['a']);
  });
  await userEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: /^Hapus/ }),
  );
  expect(latest.map((r) => r.serial)).toEqual(['AAA111']);
  // Pilihan lama pada baris terkunci tidak memunculkan bar aksi yang tak melakukan apa-apa.
  expect(screen.queryByRole('region', { name: 'Aksi baris terpilih' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Hapus AAA111' })).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: 'Pilih baris AAA111' })).toBeDisabled();
  expect(screen.getByText(/Sedang dikirim/)).toBeInTheDocument();
  act(() => release());
  expect(screen.getByRole('button', { name: 'Hapus AAA111' })).toBeEnabled();
});

test('baris terpilih yang terkunci lalu tersaring keluar: tidak merender tanpa henti, dilepas sesudah kunci lepas', async () => {
  setup([row('a', 'AAA111', { selected: true }), row('b', 'BBB222')]);
  let release = () => {};
  act(() => {
    release = markSending(['a']);
  });
  await userEvent.type(search(), 'BBB');
  const before = latest;
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
  expect(latest).toBe(before);
  act(() => release());
  expect(latest.every((r) => !r.selected)).toBe(true);
});
