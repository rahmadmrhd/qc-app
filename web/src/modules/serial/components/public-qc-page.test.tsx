import type { SerialQcPublicDto } from '@shared/serial-qc-public';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { ANONYMOUS_SESSION, initSession, markAuthenticated } from '@/modules/auth/session';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));

import { INVALID_LINK_TITLE, PublicQcPage } from './public-qc-page';

const TOKEN = 'Vx3k9Qm2pZ7aLw0Rbn4HsT';

const DTO: SerialQcPublicDto = {
  resultId: 'res-1',
  formName: 'QC Router Wi-Fi 6',
  fields: [
    {
      key: 's1',
      type: 'section',
      label: 'Fisik',
      help: '',
      required: false,
      unit: '',
      options: [],
    },
    { key: 'body', type: 'text', label: 'Bodi', help: '', required: true, unit: '', options: [] },
    {
      key: 'led',
      type: 'passfail',
      label: 'Lampu LED',
      help: '',
      required: true,
      unit: '',
      options: [],
    },
    {
      key: 'speed',
      type: 'number',
      label: 'Kecepatan',
      help: '',
      required: false,
      unit: 'Mbps',
      options: [],
    },
    {
      key: 'acc',
      type: 'multi',
      label: 'Aksesori',
      help: '',
      required: false,
      unit: '',
      options: ['kabel', 'adaptor'],
    },
    {
      key: 'note',
      type: 'text',
      label: 'Catatan',
      help: '',
      required: false,
      unit: '',
      options: [],
    },
  ],
  answers: {
    body: 'Mulus <script>x</script>',
    led: 'Lulus',
    speed: '940',
    acc: ['kabel', 'adaptor'],
  },
  verdict: 'pass',
  serials: ['ZX30P-00418'],
  itemLabel: 'Zyra AX3000 Pro',
  testDate: '2026-12-17',
  photos: [
    { id: 'ph-1', label: 'Tampak depan' },
    { id: 'ph-2', label: 'Label SN' },
  ],
  pdfAvailable: true,
  hasLogo: false,
};

let fetchMock: ReturnType<typeof vi.fn>;
const onOpenSerial = vi.fn();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function renderPage(token = TOKEN) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PublicQcPage token={token} onOpenSerial={onOpenSerial} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  initSession(ANONYMOUS_SESSION);
  apiMock.mockReset();
  onOpenSerial.mockReset();
  fetchMock = vi.fn(async () => jsonResponse(DTO));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  initSession(ANONYMOUS_SESSION);
  vi.unstubAllGlobals();
});

test('menampilkan 1 SN, lencana, ringkasan, tabel jawaban, galeri foto lazy (klik buka penuh), dan tombol masuk tanpa sesi', async () => {
  renderPage();
  const heading = await screen.findByRole('heading', { name: 'ZX30P-00418' });
  expect(within(heading.closest('header') as HTMLElement).getByText('Lolos')).toBeInTheDocument();
  expect(screen.getByText(/Zyra AX3000 Pro/)).toBeInTheDocument();
  expect(screen.getByText(/17 Des 2026/)).toBeInTheDocument();
  // Data internal tak tampil bagi pelanggan: pemeriksa, versi form, dan keterangan "Data terbatas".
  expect(screen.queryByText(/oleh |versi |Data terbatas/)).toBeNull();
  expect(screen.getByText('QC Router Wi-Fi 6')).toBeInTheDocument();

  const table = screen.getByRole('table', { name: 'Jawaban form QC' });
  expect(within(table).getByRole('rowheader', { name: 'Bodi' })).toHaveClass('text-foreground');
  expect(within(table).getByText('Mulus <script>x</script>')).toBeInTheDocument();
  expect(table.querySelector('script')).toBeNull();
  expect(within(table).getByText('Lulus')).toHaveClass('text-success-text');
  expect(within(table).getByText('940 Mbps')).toBeInTheDocument();
  expect(within(table).getByText('kabel, adaptor')).toBeInTheDocument();
  expect(within(table).getByText('-')).toBeInTheDocument();

  // Galeri foto bukti memakai URL bertoken, loading="lazy", referrerPolicy="no-referrer", dan klik membuka dialog penuh.
  const gallery = screen.getByRole('region', { name: 'Foto bukti' });
  const imgs = gallery.querySelectorAll('img');
  expect(imgs).toHaveLength(2);
  expect(imgs[0]?.getAttribute('src')).toBe(`/api/public/qc-results/${TOKEN}/files/ph-1`);
  expect(imgs[0]?.getAttribute('loading')).toBe('lazy');
  expect(imgs[0]?.getAttribute('referrerpolicy')).toBe('no-referrer');

  await userEvent.click(
    screen.getByRole('button', { name: 'Buka foto Tampak depan ukuran penuh' }),
  );
  const dialog = await screen.findByRole('dialog', { name: 'Tampak depan' });
  expect(dialog.querySelector('img')?.getAttribute('src')).toBe(
    `/api/public/qc-results/${TOKEN}/files/ph-1`,
  );
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  // Pengunjung tanpa sesi: tidak memanggil API berizin, melihat tautan masuk ke /login.
  const loginLink = screen.getByRole('link', { name: 'Masuk untuk detail lengkap' });
  expect(loginLink).toHaveAttribute('href', '/login');
  expect(apiMock).not.toHaveBeenCalled();
  expect(onOpenSerial).not.toHaveBeenCalled();
});

test('unit pair (2 SN) dan verdict Tidak lolos + catatan tidak lolos tampil; tanpa foto galeri disembunyikan', async () => {
  fetchMock.mockResolvedValue(
    jsonResponse({
      ...DTO,
      serials: ['SN-PAIR-1', 'SN-PAIR-2'],
      verdict: 'fail',
      failNote: 'Port 2 mati',
      photos: [],
    }),
  );
  renderPage();
  expect(await screen.findByRole('heading', { name: 'SN-PAIR-1 / SN-PAIR-2' })).toBeInTheDocument();
  expect(screen.getByText('Tidak lolos')).toBeInTheDocument();
  const note = screen.getByRole('note');
  expect(note).toHaveTextContent('Catatan tidak lolos');
  expect(note).toHaveTextContent('Port 2 mati');
  expect(screen.queryByRole('region', { name: 'Foto bukti' })).toBeNull();
});

test('memuat lewat fetch tanpa kredensial/cache/Referer; memasang dan melepas meta noindex + no-referrer', async () => {
  const { unmount } = renderPage();
  await screen.findByRole('heading', { name: 'ZX30P-00418' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe(`/api/public/qc-results/${TOKEN}`);
  expect(init.cache).toBe('no-store');
  expect(init.credentials).toBe('omit');
  expect(init.referrerPolicy).toBe('no-referrer');
  expect(
    document.head.querySelector('meta[name="referrer"][content="no-referrer"]'),
  ).not.toBeNull();
  expect(document.head.querySelector('meta[name="robots"][content="noindex"]')).not.toBeNull();
  unmount();
  expect(document.head.querySelector('meta[name="referrer"]')).toBeNull();
  expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
});

test.each([404, 429])(
  'status %s menampilkan satu pesan seragam tanpa data hasil',
  async (status) => {
    fetchMock.mockResolvedValue(
      jsonResponse({ code: status === 429 ? 'FORBIDDEN' : 'NOT_FOUND', title: 'x' }, status),
    );
    renderPage();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(INVALID_LINK_TITLE);
    expect(screen.queryByRole('button', { name: 'Coba lagi' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'ZX30P-00418' })).toBeNull();
  },
);

test('galat jaringan atau 5xx tampil sebagai gagal memuat dengan tombol Coba lagi', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('putus'));
  renderPage();
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Hasil QC belum bisa dimuat');
  await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
  expect(await screen.findByRole('heading', { name: 'ZX30P-00418' })).toBeInTheDocument();
});

test('pengguna sudah punya sesi dan berizin: memanggil serialQcResults.get lalu langsung pindah ke detail Serial tanpa kilasan isi', async () => {
  markAuthenticated('rina@gmail.com');
  apiMock.mockResolvedValue({ id: 'res-1', serialId: 's-42' });
  renderPage();
  await waitFor(() => expect(apiMock).toHaveBeenCalledWith('serialQcResults.get', { id: 'res-1' }));
  await waitFor(() => expect(onOpenSerial).toHaveBeenCalledWith('s-42'));
  expect(screen.queryByRole('heading', { name: 'ZX30P-00418' })).toBeNull();
});

test.each([
  ['FORBIDDEN', 403],
  ['NOT_FOUND', 404],
] as const)(
  'pengguna sudah punya sesi tetapi %s (%s): tetap di halaman publik tanpa tombol masuk',
  async (code, status) => {
    markAuthenticated('other@gmail.com');
    apiMock.mockRejectedValue(new ApiError(code, 'ditolak', '-', undefined, { status }));
    renderPage();
    expect(await screen.findByRole('heading', { name: 'ZX30P-00418' })).toBeInTheDocument();
    expect(apiMock).toHaveBeenCalledWith('serialQcResults.get', { id: 'res-1' });
    expect(onOpenSerial).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: 'Masuk untuk detail lengkap' })).toBeNull();
  },
);

test('tombol Unduh PDF tampil hanya saat pdfAvailable dan mengunduh lewat rute publik tanpa kredensial', async () => {
  const createUrl = vi.fn(() => 'blob:public-pdf');
  const revokeUrl = vi.fn();
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revokeUrl }),
  );
  const downloads: string[] = [];
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.download);
  });
  fetchMock
    .mockResolvedValueOnce(jsonResponse({ ...DTO, pdfAvailable: true }))
    .mockResolvedValueOnce(
      new Response(new Uint8Array([37, 80, 68, 70]), {
        status: 200,
        headers: {
          'content-type': 'application/pdf',
          'content-disposition': 'attachment; filename="qc-ZX30P-00418.pdf"',
        },
      }),
    );

  const first = renderPage();
  const button = await screen.findByRole('button', { name: 'Unduh PDF' });
  await userEvent.click(button);
  await waitFor(() => expect(downloads).toEqual(['qc-ZX30P-00418.pdf']));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const [pdfUrl, pdfInit] = fetchMock.mock.calls[1] as [string, RequestInit];
  expect(pdfUrl).toBe(`/api/public/qc-results/${TOKEN}/pdf`);
  expect(pdfInit.cache).toBe('no-store');
  expect(pdfInit.credentials).toBe('omit');
  expect(pdfInit.referrerPolicy).toBe('no-referrer');
  expect(revokeUrl).toHaveBeenCalledWith('blob:public-pdf');
  first.unmount();

  // Bila pdfAvailable false: tombol Unduh PDF tidak tampil.
  fetchMock.mockResolvedValueOnce(jsonResponse({ ...DTO, pdfAvailable: false }));
  const second = renderPage();
  await screen.findByRole('heading', { name: 'ZX30P-00418' });
  expect(screen.queryByRole('button', { name: 'Unduh PDF' })).toBeNull();
  second.unmount();

  // Bila unduhan PDF gagal (404): tampil pesan galat tanpa mengarahkan halaman.
  fetchMock
    .mockResolvedValueOnce(jsonResponse({ ...DTO, pdfAvailable: true }))
    .mockResolvedValueOnce(jsonResponse({ code: 'NOT_FOUND' }, 404));
  renderPage();
  await userEvent.click(await screen.findByRole('button', { name: 'Unduh PDF' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'PDF tidak tersedia atau tautan sudah tidak berlaku.',
  );
  click.mockRestore();
});

test('G14(a): tombol Cetak tampil hanya saat pdfAvailable dan mencetak PDF publik lewat iframe', async () => {
  const createUrl = vi.fn(() => 'blob:public-print-pdf');
  const revokeUrl = vi.fn();
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revokeUrl }),
  );
  fetchMock
    .mockResolvedValueOnce(jsonResponse({ ...DTO, pdfAvailable: true }))
    .mockResolvedValueOnce(
      new Response(new Uint8Array([37, 80, 68, 70]), {
        status: 200,
        headers: { 'content-type': 'application/pdf' },
      }),
    );

  const first = renderPage();
  const printBtn = await screen.findByRole('button', { name: 'Cetak' });
  await userEvent.click(printBtn);
  await waitFor(() => expect(createUrl).toHaveBeenCalledTimes(1));
  const iframe = document.querySelector('iframe[src="blob:public-print-pdf"]') as HTMLIFrameElement;
  expect(iframe).not.toBeNull();
  const printSpy = vi.fn();
  Object.defineProperty(iframe, 'contentWindow', {
    configurable: true,
    value: {
      focus: vi.fn(),
      print: printSpy,
      addEventListener: vi.fn(),
    },
  });
  iframe.dispatchEvent(new Event('load'));
  expect(printSpy).toHaveBeenCalledTimes(1);
  const [pdfUrl, pdfInit] = fetchMock.mock.calls[1] as [string, RequestInit];
  expect(pdfUrl).toBe(`/api/public/qc-results/${TOKEN}/pdf`);
  expect(pdfInit.credentials).toBe('omit');
  expect(pdfInit.referrerPolicy).toBe('no-referrer');
  iframe.remove();
  first.unmount();

  // Bila pdfAvailable false: tombol Cetak tidak tampil.
  fetchMock.mockResolvedValueOnce(jsonResponse({ ...DTO, pdfAvailable: false }));
  const second = renderPage();
  await screen.findByRole('heading', { name: 'ZX30P-00418' });
  expect(screen.queryByRole('button', { name: 'Cetak' })).toBeNull();
  second.unmount();

  // Bila gagal mengambil PDF: tampil pesan galat.
  fetchMock
    .mockResolvedValueOnce(jsonResponse({ ...DTO, pdfAvailable: true }))
    .mockResolvedValueOnce(jsonResponse({ code: 'NOT_FOUND' }, 404));
  renderPage();
  await userEvent.click(await screen.findByRole('button', { name: 'Cetak' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'PDF tidak tersedia atau tautan sudah tidak berlaku.',
  );
});

test('K2: menampilkan BU (buLabel) dan lokasi (locationLabel) di ringkasan, dan menyembunyikannya bila kosong', async () => {
  fetchMock.mockResolvedValueOnce(
    jsonResponse({
      ...DTO,
      buLabel: 'NET - Networking',
      locationLabel: 'Gudang Jakarta',
    }),
  );
  const first = renderPage();
  await screen.findByRole('heading', { name: 'ZX30P-00418' });
  expect(screen.getByText('NET - Networking')).toBeInTheDocument();
  expect(screen.getByText('Gudang Jakarta')).toBeInTheDocument();
  first.unmount();

  fetchMock.mockResolvedValueOnce(jsonResponse({ ...DTO, buLabel: '', locationLabel: '' }));
  const second = renderPage();
  await screen.findByRole('heading', { name: 'ZX30P-00418' });
  expect(screen.queryByText('BU:')).toBeNull();
  expect(screen.queryByText('Lokasi:')).toBeNull();
  second.unmount();

  // F1: cek ulang yang memindahkan BU menampilkan BU asal → tujuan.
  fetchMock.mockResolvedValueOnce(
    jsonResponse({
      ...DTO,
      buLabel: 'B - Beta',
      buMove: { from: 'A - Alfa', to: 'B - Beta' },
      locationLabel: 'Gudang Surabaya',
    }),
  );
  renderPage();
  await screen.findByRole('heading', { name: 'ZX30P-00418' });
  expect(screen.getByText('A - Alfa → B - Beta')).toBeInTheDocument();
  expect(screen.getByText('Gudang Surabaya')).toBeInTheDocument();
});
