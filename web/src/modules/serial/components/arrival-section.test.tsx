import { arrivalMismatchMessage } from '@shared/arrival';
import type { SerialArrivalDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { ClipboardResultDialog } from '@/modules/serialwh/components/clipboard-result-dialog';
import { renderInRouter } from '@/test/render-in-router';
import { addSerials, type StagingRow } from '../lib/draft';
import { ArrivalSection } from './arrival-section';
import { StagingCards } from './staging-cards';
import { StagingTable } from './staging-table';

const ARRIVAL: SerialArrivalDto = {
  entryId: 'arr-1',
  number: 'BM/UNF/2612-0003',
  arrivedOn: '2026-12-18',
  poNumber: 'CO1021215',
  brandName: 'Ubiquiti',
  buLabel: 'UNF - Ubiquiti',
  cartonId: 'CK2609103DC3',
  sku: 'LBE-M5-23',
  itemId: 'i1',
  itemName: 'LBE-M5-23',
  canOpen: true,
  others: [
    {
      entryId: 'arr-0',
      number: 'BM/UNF/2611-0001',
      arrivedOn: '2026-11-02',
      itemName: 'LBE-M5-23',
    },
  ],
};

test('arrival null atau undefined tidak merender kartu Kedatangan', async () => {
  const { container } = await renderInRouter(<ArrivalSection arrival={null} serialItemId="i1" />);
  expect(container.querySelector('section')).toBeNull();
  expect(screen.queryByRole('region', { name: 'Kedatangan' })).toBeNull();
});

test('arrival terisi dengan tipe sama: nomor entry tautan saat canOpen true, info lengkap, lencana Sesuai kedatangan, dan riwayat lipat', async () => {
  await renderInRouter(<ArrivalSection arrival={ARRIVAL} serialItemId="i1" />);
  const section = screen.getByRole('region', { name: 'Kedatangan' });
  expect(within(section).getByRole('link', { name: 'BM/UNF/2612-0003' })).toHaveAttribute(
    'href',
    '/serial/barang-masuk/arr-1',
  );
  expect(within(section).getByText('18 Des 2026')).toBeInTheDocument();
  expect(within(section).getByText('CO1021215')).toBeInTheDocument();
  expect(within(section).getByText('Ubiquiti')).toBeInTheDocument();
  expect(within(section).getByText('UNF - Ubiquiti')).toBeInTheDocument();
  expect(within(section).getByText('CK2609103DC3')).toBeInTheDocument();
  expect(within(section).getByText('LBE-M5-23')).toBeInTheDocument();
  expect(within(section).getByText('Sesuai kedatangan')).toBeInTheDocument();
  expect(within(section).queryByText('Tipe berbeda dari kedatangan')).toBeNull();

  // Tata letak 1 kolom di ponsel (`grid-cols-1`), 2 kolom di layar lebih lebar (`sm:grid-cols-2`).
  const dl = section.querySelector('dl');
  expect(dl?.className).toContain('grid-cols-1');

  // Baris lipat entry lebih lama.
  const toggle = within(section).getByRole('button', {
    name: 'Juga tercatat di 1 entry lebih lama',
  });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(within(section).queryByText('BM/UNF/2611-0001')).toBeNull();

  await userEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(within(section).getByText('BM/UNF/2611-0001')).toBeInTheDocument();
  expect(within(section).getByText('2 Nov 2026')).toBeInTheDocument();
});

test('arrival dengan itemId berbeda dari serial menampilkan lencana peringatan dan keterangan tipe kedatangan', async () => {
  await renderInRouter(<ArrivalSection arrival={ARRIVAL} serialItemId="i-lain" />);
  const section = screen.getByRole('region', { name: 'Kedatangan' });
  expect(within(section).queryByText('Sesuai kedatangan')).toBeNull();
  expect(within(section).getByText('Tipe berbeda dari kedatangan')).toBeInTheDocument();
  expect(within(section).getByText('Kedatangan mencatat: LBE-M5-23')).toBeInTheDocument();
});

test('arrival dengan canOpen false menampilkan nomor entry sebagai teks biasa tanpa tautan dan No PO kosong sebagai "—"', async () => {
  await renderInRouter(
    <ArrivalSection
      arrival={{ ...ARRIVAL, canOpen: false, poNumber: '', others: [] }}
      serialItemId="i1"
    />,
  );
  const section = screen.getByRole('region', { name: 'Kedatangan' });
  expect(within(section).getByText('BM/UNF/2612-0003')).toBeInTheDocument();
  expect(within(section).queryByRole('link', { name: 'BM/UNF/2612-0003' })).toBeNull();
  expect(within(section).getByText('—')).toBeInTheDocument();
  expect(within(section).queryByRole('button', { name: /entry lebih lama/ })).toBeNull();
});

function invalidRowWithMessage(message: string): StagingRow {
  const [row] = addSerials(
    [],
    'BP26060403945',
    {
      itemId: 'i1',
      itemLabel: 'U7-Pro-XG',
      buId: 'b1',
      buLabel: 'UNF - Ubiquiti',
      testDate: '2026-12-18',
      locationId: 'l1',
      locationLabel: 'Gudang QC',
      sample: false,
      note: '',
    },
    () => 'row-1',
    () => '2026-12-18T10:00:00.000Z',
  ).rows;
  if (!row) throw new Error('seed');
  return { ...row, result: 'invalid', message };
}

test('Catat Serial (tabel & kartu): pesan penolakan gerbang tampil utuh dan baris bertanda destructive', () => {
  const message = arrivalMismatchMessage('BP26060403945', 'U7-Pro-XG', {
    itemName: 'RD-5G30-LW',
    entryNumber: 'BM/UNF/2612-0003',
    cartonId: 'CZ2607901218',
  });
  const row = invalidRowWithMessage(message);
  const noop = vi.fn();

  const { unmount } = render(
    <QueryClientProvider client={new QueryClient()}>
      <StagingTable
        rows={[row]}
        onSelect={noop}
        onSelectAll={noop}
        onSelectMany={noop}
        onEdit={noop}
        onCommitSerial={() => null}
        onOpenDetail={noop}
        onRemove={noop}
        uploadEntries={[]}
        onUploadFiles={noop}
        onRetryUpload={noop}
        onCancelUpload={noop}
      />
    </QueryClientProvider>,
  );
  const tr = document.querySelector('tr[data-result="invalid"]') as HTMLElement;
  expect(tr).not.toBeNull();
  const cell = within(tr).getByText(message);
  // Warna destructive ada di sel tabel; teks dipotong 2 baris (line-clamp), isi penuh tetap di DOM + tooltip.
  expect(cell.closest('td')?.className).toContain('text-destructive-text');
  expect(cell.className).not.toContain('truncate');
  unmount();

  render(
    <StagingCards
      rows={[row]}
      onSelect={noop}
      onSelectAll={noop}
      onSelectMany={noop}
      onOpenDetail={noop}
    />,
  );
  const card = document.querySelector('[data-result="invalid"]') as HTMLElement;
  expect(card).not.toBeNull();
  const badge = within(card).getByText(message);
  expect(badge.className).toContain('text-destructive-text');
  expect(badge.className).not.toContain('truncate');
});

test('Catat Serial Gudang: alasan penolakan gerbang tampil utuh di daftar dilewati', () => {
  const reason = arrivalMismatchMessage('BP26060403945', 'U7-Pro-XG', {
    itemName: 'RD-5G30-LW',
    entryNumber: 'BM/UNF/2612-0003',
    cartonId: 'CZ2607901218',
  });
  render(
    <ClipboardResultDialog
      open
      onOpenChange={() => undefined}
      text=""
      count={0}
      skipped={[{ serial: 'BP26060403945', reason }]}
    />,
  );
  const list = screen.getByTestId('skipped-list');
  expect(within(list).getByText('Dilewati (1)')).toBeInTheDocument();
  expect(
    within(list).getByText(new RegExp(reason.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))),
  ).toBeInTheDocument();
});
