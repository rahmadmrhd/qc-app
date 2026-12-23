import type { SerialReportUnitDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { pickSelect } from '@/test/link-field';
import { ReportServiceBatchDialog } from './report-service-batch-dialog';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));
vi.mock('@/modules/markdown/wysiwyg-editor', () => ({
  WysiwygEditor: (props: {
    id: string;
    value: string;
    onChange: (value: string) => void;
    labelledBy?: string;
  }) => (
    <textarea
      id={props.id}
      aria-labelledby={props.labelledBy}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ),
}));

const u = (
  id: string,
  sn: string,
  status: SerialReportUnitDto['status'],
  custody: SerialReportUnitDto['custody'],
): SerialReportUnitDto => ({
  caseId: `c-${id}`,
  caseNumber: `LP/SBY/2611-0001#${id}`,
  serialId: id,
  serial: sn,
  itemId: 'i1',
  itemLabel: 'Cisco C9200',
  status,
  custody,
  locationId: 'l1',
  locationName: 'Servis',
  transitToLocationId: null,
  transitToLocationName: null,
  transitOn: custody === 'transit' ? '2026-11-12' : null,
  daysInStatus: 1,
  openedOn: '2026-11-12',
  closedOn: null,
  outcome: null,
  unitNote: '',
  unitPhotoIds: [],
  removedAt: null,
  removedBy: '',
  removedReason: '',
  canRemove: false,
  bornFromReport: false,
  updatedAt: '2026-11-12T03:00:00.000Z',
});

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockResolvedValue({ id: 'rep1', units: [] });
});

test('Update Servis: menerima status campuran + auto terima transit, Terapkan ke semua, dan konfirmasi Rusak', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <ReportServiceBatchDialog
        open
        onOpenChange={onOpenChange}
        reportId="rep1"
        units={[u('s1', 'SN-1', 'at_service', 'transit'), u('s2', 'SN-2', 'diagnosis', 'service')]}
      />
    </QueryClientProvider>,
  );

  expect(screen.getByText(/otomatis dicatat diterima/i)).toBeInTheDocument();
  await pickSelect(screen, 'Terapkan tahap ke semua', 'Rusak (final)');

  // Wajib catatan saat ada Rusak.
  const submit = screen.getByRole('button', { name: 'Simpan & nyatakan rusak' });
  expect(submit).toBeDisabled();

  await userEvent.type(
    screen.getByRole('textbox', { name: /Catatan bersama/ }),
    'PCB terbakar semua',
  );
  expect(submit).toBeEnabled();
  await userEvent.click(submit);

  // Dialog konfirmasi final sebelum kirim.
  await userEvent.click(await screen.findByRole('button', { name: 'Ya, nyatakan rusak' }));
  await waitFor(() =>
    expect(apiMock.mock.calls.filter((c) => c[0] === 'serialReports.serviceBatch')).toHaveLength(1),
  );
  const serviceCall = apiMock.mock.calls.find((c) => c[0] === 'serialReports.serviceBatch');
  expect(serviceCall).toBeDefined();
  const payload = serviceCall?.[1] as {
    rows: { serialId: string; stage: string }[];
    message: string;
  };
  expect(payload.message).toBe('PCB terbakar semua');
  expect(payload.rows).toEqual([
    { serialId: 's1', stage: 'broken', message: '', photoIds: [] },
    { serialId: 's2', stage: 'broken', message: '', photoIds: [] },
  ]);
});

test('Update Servis: melepas seluruh baris menampilkan peringatan kosong dan menonaktifkan kirim', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ReportServiceBatchDialog
        open
        onOpenChange={() => undefined}
        reportId="rep1"
        units={[u('s1', 'SN-1', 'at_service', 'service')]}
      />
    </QueryClientProvider>,
  );

  await userEvent.click(screen.getByRole('button', { name: 'Keluarkan SN-1 dari daftar' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Minimal satu unit harus ada di daftar');
  expect(screen.getByRole('button', { name: 'Simpan update servis' })).toBeDisabled();
});

test('catatan servis sebelumnya tampil hanya-baca di baris Serial Number', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReportServiceBatchDialog
        open
        onOpenChange={() => undefined}
        reportId="rep1"
        units={[
          {
            ...u('s1', 'SN-1', 'diagnosis', 'service'),
            lastServiceSummary: {
              occurredOn: '2026-11-13',
              stage: 'diagnosis',
              actorName: 'Sari',
              messageSummary: 'IC panas',
              message: 'IC panas',
              photoCount: 0,
            },
          },
        ]}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByText('Servis sebelumnya')).toBeInTheDocument();
  expect(screen.getByText('IC panas')).toBeInTheDocument();
});
