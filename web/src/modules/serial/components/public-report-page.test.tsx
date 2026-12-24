import type { SerialPublicReportDto } from '@shared/serial-public';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));

import { PublicReportPage } from './public-report-page';

const TOKEN = 'v2.rep1.sig_abc-123';

const REPORT: SerialPublicReportDto = {
  reportId: 'rep1',
  number: 'LP/SBY/2611-0001',
  buCode: 'BU1',
  buName: 'Satu',
  openedOn: '2026-11-13',
  closedOn: '2026-11-14',
  isOpen: false,
  outcome: 'broken',
  reporterName: 'Budi',
  expiresOn: '2027-01-13',
  viewerCanOpen: false,
  note: 'Dua unit bermasalah: @ABC123 mati total, @DEF456 hang.',
  photoIds: ['11111111-1111-4222-8333-444455556666'],
  units: [
    {
      caseId: 'c1',
      serialId: 's1',
      serial: 'ABC123',
      itemLabel: 'Cisco C9200',
      locationName: 'Surabaya',
      testDate: '2026-11-10',
      sample: false,
      status: 'broken',
      custody: 'service',
      closedOn: '2026-11-14',
      outcome: 'broken',
      unitNote: 'Port 3 hangus',
      unitPhotoIds: ['22222222-1111-4222-8333-444455556666'],
    },
    {
      caseId: 'c2',
      serialId: 's2',
      serial: 'DEF456',
      itemLabel: 'Cisco C9200',
      locationName: 'Surabaya',
      testDate: '2026-11-10',
      sample: false,
      status: 'good',
      custody: 'qc',
      closedOn: '2026-11-14',
      outcome: 'good',
      unitNote: '',
      unitPhotoIds: [],
      lastServiceSummary: {
        occurredOn: '2026-11-14',
        stage: 'done',
        actorName: 'Sari',
        messageSummary: 'Selesai uji',
        photoCount: 2,
      },
    },
  ],
  serialId: 's1',
  caseId: 'c1',
  unit: {
    serial: 'ABC123',
    itemLabel: 'Cisco C9200',
    buCode: 'BU1',
    buName: 'Satu',
    locationName: 'Surabaya',
    testDate: '2026-11-10',
    sample: false,
    status: 'broken',
  },
  events: [
    {
      id: 'ev1',
      kind: 'unit',
      seq: 5,
      type: 'send',
      occurredOn: '2026-11-13',
      actorName: 'Budi',
      actorTeam: 'qc',
      message: 'Dikirim ke servis',
      leg: 'to_service',
      fromLocationName: 'Surabaya',
      toLocationName: 'Jakarta Servis',
      shipmentNote: 'JNE-77',
      changes: [{ field: 'status', from: 'Lolos', to: 'Dilaporkan' }],
    },
    {
      id: 'ev2',
      kind: 'batch',
      seq: 9,
      type: 'declare_broken',
      occurredOn: '2026-11-14',
      actorName: 'Sari',
      actorTeam: 'service',
      message: 'Mainboard rusak. Lihat [panduan](https://contoh.example/panduan)',
      changes: [],
      unitNotes: [
        {
          serial: 'ABC123',
          itemLabel: 'Cisco C9200',
          stage: 'broken',
          message: 'PCB hangus',
          photoIds: ['33333333-1111-4222-8333-444455556666'],
        },
      ],
    },
  ],
};

let fetchMock: ReturnType<typeof vi.fn>;
const onOpenSerial = vi.fn();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PublicReportPage token={TOKEN} onOpenSerial={onOpenSerial} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  apiMock.mockReset();
  onOpenSerial.mockReset();
  fetchMock = vi.fn(async () => jsonResponse(REPORT));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('menampilkan nomor LP, banyak unit, galeri foto bertoken, mention @SN, dan linimasa tanpa input form', async () => {
  renderPage();
  const heading = await screen.findByRole('heading', { name: 'LP/SBY/2611-0001' });
  expect(
    within(heading.closest('header') as HTMLElement).getByText('Rusak', {
      selector: '[data-slot="badge"]',
    }),
  ).toBeInTheDocument();
  expect(screen.getByText(/Tautan ini berlaku sampai 13 Jan 2027/)).toBeInTheDocument();

  const unitRegion = screen.getByRole('region', { name: 'Daftar unit' });
  expect(within(unitRegion).getByText('ABC123')).toBeInTheDocument();
  expect(within(unitRegion).getByText('DEF456')).toBeInTheDocument();
  expect(within(unitRegion).getByText('Port 3 hangus')).toBeInTheDocument();
  // Stage servis dilokalkan ke bahasa Indonesia (bukan raw 'done') + rute lokasi & resi tampil.
  expect(within(unitRegion).getByText(/Selesai \(kembali ke QC\)/)).toBeInTheDocument();
  expect(within(unitRegion).getByText(/2 foto/)).toBeInTheDocument();
  expect(screen.queryByText(/:\s*done\b/)).toBeNull();
  const timelineRegion = screen.getByRole('region', { name: 'Linimasa laporan' });
  expect(within(timelineRegion).getByText('Surabaya → Jakarta Servis')).toBeInTheDocument();
  expect(within(timelineRegion).getByText('Catatan pengiriman: JNE-77')).toBeInTheDocument();

  // Klik sebutan @DEF456 menyorot kartu unit DEF456.
  const noteSection = screen.getByRole('region', { name: 'Catatan laporan' });
  const mentionBtn = within(noteSection).getByRole('button', { name: '@DEF456' });
  await userEvent.click(mentionBtn);
  expect(document.getElementById('pub-unit-s2')).toHaveClass('ring-2');

  // Foto galeri global, unit, dan servis memakai rute bertoken tanpa API berizin.
  const imgs = document.querySelectorAll('img');
  expect(imgs.length).toBeGreaterThanOrEqual(3);
  for (const img of imgs) {
    expect(img.getAttribute('src')).toMatch(
      new RegExp(`^/api/public/serial-reports/${TOKEN}/files/`),
    );
  }
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(apiMock).not.toHaveBeenCalled();
});

test('memuat lewat fetch biasa ke rute publik: tanpa cache dan tanpa Referer', async () => {
  renderPage();
  await screen.findByRole('heading', { name: 'LP/SBY/2611-0001' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe(`/api/public/serial-reports/${TOKEN}`);
  expect(init.cache).toBe('no-store');
  expect(init.referrerPolicy).toBe('no-referrer');
});

test('tautan luar di linimasa memakai noreferrer; meta referrer no-referrer dipasang dan dilepas', async () => {
  const { unmount } = renderPage();
  await screen.findByRole('heading', { name: 'LP/SBY/2611-0001' });
  const link = screen.getByRole('link', { name: 'panduan' });
  expect(link.getAttribute('rel')).toContain('noreferrer');
  expect(
    document.head.querySelector('meta[name="referrer"][content="no-referrer"]'),
  ).not.toBeNull();
  unmount();
  expect(document.head.querySelector('meta[name="referrer"]')).toBeNull();
});

test('pemegang tautan berizin (viewerCanOpen) dialihkan ke reportId LP tanpa menampilkan isi', async () => {
  fetchMock.mockResolvedValue(jsonResponse({ ...REPORT, viewerCanOpen: true }));
  renderPage();
  await waitFor(() => expect(onOpenSerial).toHaveBeenCalledWith('s1', 'rep1'));
  expect(screen.queryByRole('heading', { name: 'LP/SBY/2611-0001' })).toBeNull();
});

test('tanpa viewerCanOpen tidak ada pengalihan', async () => {
  renderPage();
  await screen.findByRole('heading', { name: 'LP/SBY/2611-0001' });
  expect(onOpenSerial).not.toHaveBeenCalled();
});

test.each([404, 429])(
  'status %s = satu pesan seragam: tautan tidak berlaku atau kedaluwarsa',
  async (status) => {
    fetchMock.mockResolvedValue(
      jsonResponse({ code: status === 429 ? 'FORBIDDEN' : 'NOT_FOUND', title: 'x' }, status),
    );
    renderPage();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Tautan tidak berlaku atau sudah kedaluwarsa');
    expect(screen.queryByRole('heading', { name: /LP\// })).toBeNull();
  },
);

test('galat jaringan atau 5xx tampil sebagai gagal memuat dengan Coba lagi', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('putus'));
  renderPage();
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Laporan belum bisa dimuat');
  await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
  expect(await screen.findByRole('heading', { name: 'LP/SBY/2611-0001' })).toBeInTheDocument();
});

test('laporan masih terbuka menampilkan informasi masa berlaku selama terbuka hingga 60 hari', async () => {
  fetchMock.mockResolvedValue(
    jsonResponse({
      ...REPORT,
      isOpen: true,
      closedOn: null,
      outcome: null,
      expiresOn: null,
      units: [
        {
          ...(REPORT.units[0] as SerialPublicReportDto['units'][number]),
          status: 'at_service',
          closedOn: null,
          outcome: null,
        },
      ],
    }),
  );
  renderPage();
  expect(await screen.findByText('Masih terbuka')).toBeInTheDocument();
  expect(
    screen.getByText(/tetap berlaku selama laporan terbuka hingga 60 hari/i),
  ).toBeInTheDocument();
});

test('G6: kartu batch menampilkan perubahan per unit dari unitNotes[].changes di bawah masing-masing serial', async () => {
  fetchMock.mockResolvedValue(
    jsonResponse({
      ...REPORT,
      events: [
        {
          id: 'ev-batch-1',
          kind: 'batch',
          seq: 10,
          type: 'recheck_pass',
          occurredOn: '2026-11-14',
          actorName: 'Budi',
          actorTeam: 'qc',
          message: 'Lolos bersama',
          changes: [{ field: 'status', from: 'Menunggu cek ulang', to: 'Lolos' }],
          unitNotes: [
            {
              serial: 'ABC123',
              itemLabel: 'Cisco C9200',
              message: '',
              photoIds: [],
              changes: [{ field: 'sticker', from: 'Stiker A 1', to: 'Stiker A 2' }],
            },
            {
              serial: 'DEF456',
              itemLabel: 'Cisco C9200',
              message: '',
              photoIds: [],
              changes: [{ field: 'sticker', from: 'Stiker B 0', to: 'Stiker B 1' }],
            },
          ],
        },
      ],
    }),
  );
  renderPage();
  const timelineRegion = await screen.findByRole('region', { name: 'Linimasa laporan' });
  expect(within(timelineRegion).getByText(/Stiker A 1 → Stiker A 2/)).toBeInTheDocument();
  expect(within(timelineRegion).getByText(/Stiker B 0 → Stiker B 1/)).toBeInTheDocument();
});
