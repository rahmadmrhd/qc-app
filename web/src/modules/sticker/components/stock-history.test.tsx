import type { StockEntryDto } from '@shared/contract';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { mockMatchMedia } from '@/test/match-media';
import { StockHistory } from './stock-history';

const entries: StockEntryDto[] = [
  {
    id: 'e2',
    stickerId: 's1',
    locationId: 'l-a',
    kind: 'out',
    delta: -20,
    qtyAfter: 130,
    count: null,
    reason: 'Dipakai QC',
    actor: 'budi@gmail.com',
    ts: '2026-11-09T09:00:00.000Z',
    entryCount: 1,
  },
  {
    id: 'e1',
    stickerId: 's1',
    locationId: 'l-b',
    kind: 'in',
    delta: 155,
    qtyAfter: 155,
    count: {
      rows: [
        { sheets: 10, perSheet: 12 },
        { sheets: 3, perSheet: 10 },
      ],
      loose: 5,
    },
    reason: '',
    actor: 'ani@gmail.com',
    ts: '2026-11-08T09:00:00.000Z',
    entryCount: 1,
  },
];

/** Hasil penggabungan 100 entri `serial` oleh satu pelaku pada detik yang sama (dari server). */
const mergedSerial: StockEntryDto = {
  id: 'e300',
  stickerId: 's1',
  locationId: 'l-a',
  kind: 'serial',
  delta: -100,
  qtyAfter: -40,
  count: null,
  reason: '',
  actor: 'citra@gmail.com',
  ts: '2026-11-10T09:00:00.500Z',
  entryCount: 100,
};
const locationNames = new Map([
  ['l-a', 'Jakarta'],
  ['l-b', 'Bandung'],
]);

test('menampilkan jenis, perubahan bertanda, stok sesudah, alasan, dan pelaku', () => {
  render(
    <StockHistory
      entries={entries}
      locationNames={locationNames}
      showLocation
      hasMore={false}
      loadingMore={false}
      onLoadMore={() => undefined}
    />,
  );
  const out = screen.getByRole('row', { name: /Dipakai QC/ });
  expect(within(out).getByText('Keluar')).toBeInTheDocument();
  expect(within(out).getByText('-20')).toBeInTheDocument();
  expect(within(out).getByText('130')).toBeInTheDocument();
  expect(within(out).getByText('Jakarta')).toBeInTheDocument();
  expect(within(out).getByText('budi@gmail.com')).toBeInTheDocument();
  const masuk = screen.getByRole('row', { name: /ani@gmail.com/ });
  expect(within(masuk).getByText('+155')).toBeInTheDocument();
  expect(within(masuk).getByText(/10 × 12/)).toBeInTheDocument();
  expect(within(masuk).getByText(/5 butir/)).toBeInTheDocument();
});

test('entri serial gabungan: label jenis tetap, keterangan "(N entri serial digabung)"; entri tunggal tanpa keterangan', () => {
  render(
    <StockHistory
      entries={[mergedSerial, ...entries]}
      locationNames={locationNames}
      showLocation
      hasMore={false}
      loadingMore={false}
      onLoadMore={() => undefined}
    />,
  );
  const row = screen.getByRole('row', { name: /citra@gmail.com/ });
  expect(within(row).getByText('Dipotong Serial Number')).toBeInTheDocument();
  expect(within(row).getByText('-100')).toBeInTheDocument();
  expect(within(row).getByText('(100 entri serial digabung)')).toBeInTheDocument();
  expect(screen.getAllByText(/entri serial digabung/)).toHaveLength(1);
});

test('kolom Lokasi hanya bila showLocation', () => {
  render(
    <StockHistory
      entries={entries}
      locationNames={locationNames}
      showLocation={false}
      hasMore={false}
      loadingMore={false}
      onLoadMore={() => undefined}
    />,
  );
  expect(screen.queryByRole('columnheader', { name: 'Lokasi' })).toBeNull();
});

test('kosong menampilkan keterangan; tombol muat lebih banyak memakai kursor server', async () => {
  const onLoadMore = vi.fn();
  const { rerender } = render(
    <StockHistory
      entries={[]}
      locationNames={locationNames}
      showLocation
      hasMore={false}
      loadingMore={false}
      onLoadMore={onLoadMore}
    />,
  );
  expect(screen.getByText('Belum ada riwayat.')).toBeInTheDocument();
  rerender(
    <StockHistory
      entries={entries}
      locationNames={locationNames}
      showLocation
      hasMore
      loadingMore={false}
      onLoadMore={onLoadMore}
    />,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Muat lebih banyak' }));
  expect(onLoadMore).toHaveBeenCalledTimes(1);
});

test('desktop: riwayat berupa tabel (tanpa kartu)', () => {
  render(
    <StockHistory
      entries={entries}
      locationNames={locationNames}
      showLocation
      hasMore={false}
      loadingMore={false}
      onLoadMore={() => undefined}
    />,
  );
  expect(screen.getByRole('table')).toBeInTheDocument();
  expect(document.querySelector('[data-slot="mobile-card"]')).toBeNull();
});

test('P6 ponsel: riwayat berupa kartu MobileCard (jenis + waktu, meta berlabel), bukan tabel', async () => {
  window.innerWidth = 360;
  const media = mockMatchMedia(false);
  try {
    const onLoadMore = vi.fn();
    render(
      <StockHistory
        entries={entries}
        locationNames={locationNames}
        showLocation
        hasMore
        loadingMore={false}
        onLoadMore={onLoadMore}
      />,
    );
    expect(screen.queryByRole('table')).toBeNull();
    const cards = document.querySelectorAll('[data-slot="mobile-card"]');
    expect(cards).toHaveLength(2);
    const keluar = within(cards[0] as HTMLElement);
    expect(keluar.getByText('Keluar')).toBeInTheDocument();
    expect(keluar.getByText('Perubahan')).toBeInTheDocument();
    expect(keluar.getByText('-20')).toBeInTheDocument();
    expect(keluar.getByText('Stok sesudah')).toBeInTheDocument();
    expect(keluar.getByText('130')).toBeInTheDocument();
    expect(keluar.getByText('Lokasi')).toBeInTheDocument();
    expect(keluar.getByText('Jakarta')).toBeInTheDocument();
    expect(keluar.getByText('Oleh')).toBeInTheDocument();
    expect(keluar.getByText('budi@gmail.com')).toBeInTheDocument();
    expect(keluar.getByText('Alasan')).toBeInTheDocument();
    expect(keluar.getByText('Dipakai QC')).toBeInTheDocument();
    const masuk = within(cards[1] as HTMLElement);
    expect(masuk.getByText('+155')).toBeInTheDocument();
    expect(masuk.getByText(/10 × 12/)).toBeInTheDocument();
    expect(masuk.queryByText('Alasan')).not.toBeNull(); // hitungan lembar tampil sebagai alasan
    await userEvent.click(screen.getByRole('button', { name: 'Muat lebih banyak' }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  } finally {
    media.restore();
    window.innerWidth = 1024;
  }
});

test('ponsel: kartu serial gabungan memuat keterangan entri digabung pada Alasan', () => {
  window.innerWidth = 360;
  const media = mockMatchMedia(false);
  try {
    render(
      <StockHistory
        entries={[mergedSerial, ...entries]}
        locationNames={locationNames}
        showLocation
        hasMore={false}
        loadingMore={false}
        onLoadMore={() => undefined}
      />,
    );
    const cards = document.querySelectorAll('[data-slot="mobile-card"]');
    expect(cards).toHaveLength(3);
    const serial = within(cards[0] as HTMLElement);
    expect(serial.getByText('Dipotong Serial Number')).toBeInTheDocument();
    expect(serial.getByText('Alasan')).toBeInTheDocument();
    expect(serial.getByText('(100 entri serial digabung)')).toBeInTheDocument();
    expect(screen.getAllByText(/entri serial digabung/)).toHaveLength(1);
  } finally {
    media.restore();
    window.innerWidth = 1024;
  }
});

test('P6 ponsel: kartu tanpa lokasi bila showLocation false; kosong menampilkan keterangan', () => {
  window.innerWidth = 360;
  const media = mockMatchMedia(false);
  try {
    const { rerender } = render(
      <StockHistory
        entries={entries}
        locationNames={locationNames}
        showLocation={false}
        hasMore={false}
        loadingMore={false}
        onLoadMore={() => undefined}
      />,
    );
    expect(screen.queryByText('Lokasi')).toBeNull();
    rerender(
      <StockHistory
        entries={[]}
        locationNames={locationNames}
        showLocation
        hasMore={false}
        loadingMore={false}
        onLoadMore={() => undefined}
      />,
    );
    expect(screen.getByText('Belum ada riwayat.')).toBeInTheDocument();
  } finally {
    media.restore();
    window.innerWidth = 1024;
  }
});

test('desktop: tabel ui/table membungkus dengan scroll berbatas dan header sticky top-0', () => {
  window.innerWidth = 1024;
  const media = mockMatchMedia(true);
  try {
    render(
      <StockHistory
        entries={entries}
        locationNames={locationNames}
        showLocation
        hasMore={false}
        loadingMore={false}
        onLoadMore={() => undefined}
      />,
    );
    const table = screen.getByRole('table');
    const scroller = table.parentElement as HTMLElement;
    expect(scroller.dataset.slot).toBe('table-container');
    expect(scroller.className).toContain('overflow-auto');
    expect(scroller.className).toContain('max-h-[');
    expect(table.className).toContain('border-separate');
    for (const th of screen.getAllByRole('columnheader')) {
      expect(th.className).toContain('sticky');
      expect(th.className).toContain('top-0');
      expect(th.className).toContain('bg-muted');
    }
  } finally {
    media.restore();
  }
});
