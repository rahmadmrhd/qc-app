import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { PendingFailedUnit, QcReportFormData } from '../lib/qc-form';
import { QcReportDialog } from './qc-report-dialog';

function renderDialog(
  units: readonly PendingFailedUnit[],
  props: {
    initial?: QcReportFormData | null;
    onConfirm?: (data: QcReportFormData) => void;
    onCancel?: () => void;
  } = {},
) {
  const onConfirm = props.onConfirm ?? vi.fn<(data: QcReportFormData) => void>();
  const onCancel = props.onCancel ?? vi.fn<() => void>();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <QcReportDialog
        units={units}
        initial={props.initial}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    </QueryClientProvider>,
  );
  return { onConfirm, onCancel };
}

const sampleUnits: PendingFailedUnit[] = [
  {
    clientId: 'cid-1',
    serial: 'SN-001',
    buId: 'b1',
    buLabel: 'BU1 - Bisnis 1',
    itemLabel: 'Zyra Router',
    testDate: '2026-12-15',
    failNote: 'Port LAN 3 mati',
  },
];

test('dialog laporan wajib: tanpa tombol Lewati, tombol Batal membatalkan, tombol kirim tertahan sampai catatan diisi', async () => {
  const { onConfirm, onCancel } = renderDialog(sampleUnits);
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent(/Laporan rusak wajib untuk 1 unit/);
  expect(within(dialog).queryByRole('button', { name: /Lewati/i })).toBeNull();
  expect(within(dialog).getByText('SN-001')).toBeInTheDocument();
  expect(within(dialog).getByText('Port LAN 3 mati')).toBeInTheDocument();

  const submit = within(dialog).getByRole('button', { name: /Buat laporan & simpan/i });
  expect(submit).toBeDisabled();

  await userEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onConfirm).not.toHaveBeenCalled();
});

test('mengisi catatan laporan dan mengirim mengembalikan note, openedOn, photoIds; menolak tanggal sebelum tanggal uji', async () => {
  const { onConfirm } = renderDialog(sampleUnits);
  const dialog = await screen.findByRole('dialog');
  const note = within(dialog).getByLabelText(/Catatan laporan/);
  const dateInput = within(dialog).getByLabelText(/Tanggal laporan/);
  const submit = within(dialog).getByRole('button', { name: /Buat laporan & simpan/i });

  await userEvent.type(note, 'Hasil QC pagi, 1 unit rusak');
  expect(submit).toBeEnabled();

  // Tanggal laporan sebelum tanggal uji (2026-12-15) ditolak.
  await userEvent.clear(dateInput);
  await userEvent.type(dateInput, '2026-12-10');
  expect(submit).toBeDisabled();
  expect(within(dialog).getByText(/sebelum tanggal uji/i)).toBeInTheDocument();

  await userEvent.clear(dateInput);
  await userEvent.type(dateInput, '2026-12-16');
  expect(submit).toBeEnabled();
  await userEvent.click(submit);

  expect(onConfirm).toHaveBeenCalledWith({
    note: 'Hasil QC pagi, 1 unit rusak',
    openedOn: '2026-12-16',
    photoIds: [],
  });
});

test('menampilkan kedua SN untuk unit pair dan membawa nilai awal saat mengulang', async () => {
  const pairUnits: PendingFailedUnit[] = [
    {
      clientId: 'cid-p',
      serial: 'SN-A',
      serial2: 'SN-B',
      buId: 'b1',
      buLabel: 'BU1',
      itemLabel: 'Pair Item',
      testDate: '2026-12-15',
      failNote: 'Adaptor rusak',
    },
  ];
  renderDialog(pairUnits, {
    initial: { note: 'Isian sebelumnya', openedOn: '2026-12-16', photoIds: [] },
  });
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('SN-A / SN-B')).toBeInTheDocument();
  expect(within(dialog).getByLabelText(/Catatan laporan/)).toHaveValue('Isian sebelumnya');
});
