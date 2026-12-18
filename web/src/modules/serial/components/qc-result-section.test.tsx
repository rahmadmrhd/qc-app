import type { SerialDto, SerialQcResultDto, SerialQcResultSummaryDto } from '@shared/contract';
import type { QcFormField } from '@shared/qc-form';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { testMe } from '../test-support';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => testMe() }));
vi.mock('@/modules/files/queries', () => ({ useFileUrl: () => ({ url: null, isLoading: false }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { toast } from 'sonner';
import { QC_PDF_POLL_MS, QcResultDialog, QcResultSection } from './qc-result-section';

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

const FIELDS: QcFormField[] = [
  field('s1', { type: 'section', label: 'Fisik' }),
  field('body', { label: 'Bodi' }),
  field('pf', { type: 'passfail', label: 'Lampu LED' }),
  field('pf2', { type: 'passfail', label: 'Port LAN' }),
  field('s2', { type: 'section', label: 'Fungsi' }),
  field('speed', { type: 'number', label: 'Kecepatan', unit: 'Mbps' }),
  field('tags', { type: 'multi', label: 'Aksesori', options: ['kabel', 'adaptor'] }),
  field('empty', { label: 'Catatan visual' }),
  field('when', { type: 'date', label: 'Tanggal cek' }),
];

function summary(over: Partial<SerialQcResultSummaryDto> = {}): SerialQcResultSummaryDto {
  const pdfState = over.pdfState ?? 'ready';
  return {
    id: 'r1',
    versionId: 'v1',
    formName: 'QC Router Wi-Fi 6',
    version: 4,
    verdict: 'pass',
    failNote: '',
    answers: {
      body: 'Mulus <b>tanpa</b> goresan',
      pf: 'Lulus',
      pf2: 'Gagal',
      speed: '940',
      tags: ['kabel', 'adaptor'],
      when: '2026-12-17',
    },
    fields: FIELDS,
    pdfState,
    pdfAvailable: over.pdfAvailable ?? pdfState === 'ready',
    publicUrl: 'https://qc.test/hasil-qc/Vx3k9Qm2pZ7aLw0Rbn4HsT',
    createdAt: '2026-12-17T07:02:00.000Z',
    createdBy: 'Rina',
    ...over,
  };
}

function serialWith(qcResult: SerialQcResultSummaryDto | undefined): SerialDto {
  return {
    id: 's1',
    serial: 'ZX30P-00418',
    buId: 'b1',
    buHistory: [],
    ...(qcResult ? { qcResult } : {}),
  } as unknown as SerialDto;
}

function wrap(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

let client: QueryClient;
beforeEach(() => {
  apiMock.mockReset();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  vi.useRealTimers();
});

function renderSection(result: SerialQcResultSummaryDto | undefined, regenerate?: object) {
  const Wrapper = wrap(client);
  return render(
    <Wrapper>
      <QcResultSection
        serial={serialWith(result)}
        {...(regenerate ? { regenerate: regenerate as never } : {})}
      />
    </Wrapper>,
  );
}

test('tanpa hasil QC bagian tidak dirender', () => {
  const { container } = renderSection(undefined);
  expect(container).toBeEmptyDOMElement();
});

test('menampilkan nama form, versi, lencana Lolos, dan tabel jawaban berurut menurut fields', () => {
  renderSection(summary());
  expect(screen.getByRole('heading', { name: 'Hasil QC' })).toBeInTheDocument();
  expect(screen.getByText('QC Router Wi-Fi 6')).toBeInTheDocument();
  expect(screen.getByText(/versi 4/)).toBeInTheDocument();
  expect(screen.getByText('Lolos')).toBeInTheDocument();
  expect(screen.queryByText('Catatan tidak lolos')).not.toBeInTheDocument();

  const table = screen.getByRole('table', { name: 'Jawaban form QC' });
  const rows = within(table).getAllByRole('row');
  const texts = rows.map((row) => row.textContent);
  expect(texts).toEqual([
    'Fisik',
    'BodiMulus <b>tanpa</b> goresan',
    'Lampu LEDLulus',
    'Port LANGagal',
    'Fungsi',
    'Kecepatan940 Mbps',
    'Aksesorikabel, adaptor',
    'Catatan visual-',
    expect.stringMatching(/^Tanggal cek.*2026/),
  ]);
  // Judul seksi = baris judul, markup di jawaban tetap teks.
  expect(within(table).getByText('Fisik').tagName).toBe('TH');
  expect(table.querySelector('b')).toBeNull();
  // Lulus/Gagal berwarna lewat token `-text`.
  expect(within(table).getByText('Lulus')).toHaveClass('text-success-text');
  expect(within(table).getByText('Gagal')).toHaveClass('text-destructive-text');
});

test('Tidak lolos: lencana destructive dan catatan tampil', () => {
  renderSection(summary({ verdict: 'fail', failNote: 'Port 2 mati\nbaris dua' }));
  expect(screen.getByText('Tidak lolos')).toBeInTheDocument();
  expect(screen.queryByText('Lolos')).not.toBeInTheDocument();
  const note = screen.getByRole('note');
  expect(note).toHaveTextContent('Catatan tidak lolos');
  expect(note).toHaveTextContent('Port 2 mati');
});

test('tautan publik: baris dengan tombol Salin; tanpa publicUrl disembunyikan', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  const first = renderSection(summary());
  expect(screen.getByText('https://qc.test/hasil-qc/Vx3k9Qm2pZ7aLw0Rbn4HsT')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Salin tautan publik' }));
  expect(writeText).toHaveBeenCalledWith('https://qc.test/hasil-qc/Vx3k9Qm2pZ7aLw0Rbn4HsT');
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Tautan publik disalin'));
  first.unmount();

  const { publicUrl: _omit, ...withoutLink } = summary();
  renderSection(withoutLink);
  expect(screen.queryByText(/Tautan publik/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Salin tautan publik' })).not.toBeInTheDocument();
});

test('PDF siap: tidak ada polling dan tidak ada tombol Buat ulang', () => {
  vi.useFakeTimers();
  renderSection(summary({ pdfState: 'ready' }));
  expect(screen.getByText(/Siap dicetak/)).toBeInTheDocument();
  act(() => {
    vi.advanceTimersByTime(QC_PDF_POLL_MS * 3);
  });
  expect(apiMock).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /Buat ulang PDF/ })).not.toBeInTheDocument();
});

test('PDF pending: "Sedang dibuat" dan detail serial disegarkan tiap 5 detik', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  apiMock.mockResolvedValue({});
  renderSection(summary({ pdfState: 'pending' }));
  expect(screen.getByRole('status')).toHaveTextContent('Sedang dibuat');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(QC_PDF_POLL_MS + 50);
  });
  expect(apiMock).toHaveBeenCalledWith('serials.get', { id: 's1' });
});

test('PDF gagal: pesan dan tombol Buat ulang bila diizinkan', async () => {
  const run = vi.fn();
  const first = renderSection(summary({ pdfState: 'failed' }), {
    available: true,
    busy: false,
    run,
  });
  expect(screen.getByRole('alert')).toHaveTextContent('PDF gagal dibuat');
  await userEvent.click(screen.getByRole('button', { name: 'Buat ulang PDF' }));
  expect(run).toHaveBeenCalledOnce();
  first.unmount();

  renderSection(summary({ pdfState: 'failed' }), { available: false, busy: false, run });
  expect(screen.getByRole('alert')).toHaveTextContent('PDF gagal dibuat');
  expect(screen.queryByRole('button', { name: 'Buat ulang PDF' })).not.toBeInTheDocument();
});

function fullResult(over: Partial<SerialQcResultDto> = {}): SerialQcResultDto {
  return {
    ...summary({ id: 'old', formName: 'Form Lama', version: 2, pdfState: 'ready' }),
    serialId: 's1',
    serials: ['ZX30P-00418'],
    itemLabel: 'Zyra AX3000',
    testDate: '2026-12-10',
    revoked: false,
    photos: [{ id: 'f1', label: 'Tampak depan' }],
    ...over,
  };
}

test('dialog hasil lama memuat serialQcResults.get lewat id hasil itu dan mengunduh PDF-nya', async () => {
  const bytes = new Uint8Array([37, 80, 68, 70]);
  apiMock.mockImplementation((id: string) => {
    if (id === 'serialQcResults.get') return Promise.resolve(fullResult());
    if (id === 'serialQcResults.pdf') {
      return Promise.resolve({
        id: 'old',
        mime: 'application/pdf',
        bytes,
        filename: 'qc-ZX30P-00418.pdf',
      });
    }
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
  const createUrl = vi.fn(() => 'blob:x');
  const revokeUrl = vi.fn();
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revokeUrl }),
  );
  const clicked: string[] = [];
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked.push(this.download);
  });
  const Wrapper = wrap(client);
  render(
    <Wrapper>
      <QcResultDialog serial={serialWith(undefined)} resultId="old" onClose={() => undefined} />
    </Wrapper>,
  );
  expect(await screen.findByText('Form Lama')).toBeInTheDocument();
  expect(apiMock).toHaveBeenCalledWith('serialQcResults.get', { id: 'old' });
  expect(screen.getByText('Tampak depan')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Unduh PDF' }));
  await waitFor(() => expect(clicked).toEqual(['qc-ZX30P-00418.pdf']));
  expect(apiMock).toHaveBeenCalledWith('serialQcResults.pdf', { id: 'old' });
  expect(revokeUrl).toHaveBeenCalled();
  click.mockRestore();
  vi.unstubAllGlobals();
});

test('PDF pending dengan pdfAvailable true menampilkan "Sedang dibuat ulang" dan Cetak/Unduh di dialog tetap aktif', async () => {
  apiMock.mockResolvedValue({});
  const section = renderSection(summary({ pdfState: 'pending', pdfAvailable: true }));
  expect(screen.getByRole('status')).toHaveTextContent('Sedang dibuat ulang');
  expect(screen.getByText(/PDF sebelumnya masih bisa dicetak dan diunduh/)).toBeInTheDocument();
  section.unmount();

  apiMock.mockResolvedValue(fullResult({ pdfState: 'pending', pdfAvailable: true }));
  const Wrapper = wrap(client);
  render(
    <Wrapper>
      <QcResultDialog serial={serialWith(undefined)} resultId="old" onClose={() => undefined} />
    </Wrapper>,
  );
  await screen.findByText('Form Lama');
  expect(screen.getByRole('button', { name: 'Cetak hasil QC' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Unduh PDF' })).toBeEnabled();
  expect(screen.getByRole('status')).toHaveTextContent('Sedang dibuat ulang');
});

test('dialog: Cetak dan Unduh nonaktif dengan alasan terlihat selama PDF belum tersedia', async () => {
  apiMock.mockResolvedValue(fullResult({ pdfState: 'pending', pdfAvailable: false }));
  const Wrapper = wrap(client);
  render(
    <Wrapper>
      <QcResultDialog serial={serialWith(undefined)} resultId="old" onClose={() => undefined} />
    </Wrapper>,
  );
  await screen.findByText('Form Lama');
  expect(screen.getByRole('button', { name: 'Cetak hasil QC' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Unduh PDF' })).toBeDisabled();
  expect(screen.getAllByText('PDF masih dibuat, tunggu sebentar').length).toBeGreaterThan(0);
});
