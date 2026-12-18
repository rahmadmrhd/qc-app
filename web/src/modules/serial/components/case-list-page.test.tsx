import type { MeDto, SerialReportSummaryDto } from '@shared/contract';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { closeFilterChip, pickLink, pickSelect } from '@/test/link-field';
import type { mockMatchMedia } from '@/test/match-media';
import { renderInRouter } from '@/test/render-in-router';
import { type CaseSearch, caseSearchSchema, reportFilterOfSearch } from '../lib/case-filter';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));

import { CaseListPage } from './case-list-page';

const row = (over: Partial<SerialReportSummaryDto> = {}): SerialReportSummaryDto => ({
  id: 'rep1',
  number: 'LP/SBY/2611-0001',
  buId: 'b1',
  buCode: 'BU1',
  buName: 'Satu',
  openedOn: '2026-11-13',
  closedOn: null,
  isOpen: true,
  durationDays: 3,
  reporter: 'budi@x.com',
  reporterName: 'Budi',
  summary: 'Port 3 mati',
  activeUnitCount: 3,
  totalUnitCount: 3,
  removedUnitCount: 0,
  statusCounts: { reported: 2, at_service: 1 },
  outcomeCounts: { good: 0, broken: 0, removed: 0 },
  photoCount: 2,
  lastActivityAt: '2026-11-14T00:00:00.000Z',
  updatedAt: '2026-11-14T00:00:00.000Z',
  ...over,
});

const PAGE_1 = [
  row(),
  row({
    id: 'rep2',
    number: 'LP/SBY/2611-0004',
    closedOn: '2026-11-15',
    isOpen: false,
    durationDays: 4,
    activeUnitCount: 0,
    totalUnitCount: 3,
    removedUnitCount: 1,
    photoCount: 0,
    statusCounts: { good: 1, broken: 1 },
    outcomeCounts: { good: 1, broken: 1, removed: 1 },
    summary: '',
  }),
];

function Harness({
  initial = {},
  onReport,
}: {
  initial?: Record<string, unknown>;
  onReport?: () => void;
}) {
  const [search, setSearch] = useState<CaseSearch>(caseSearchSchema.parse(initial));
  return (
    <CaseListPage
      search={search}
      onSearchChange={(patch) => setSearch((prev) => ({ ...prev, ...patch }))}
      onReport={onReport}
    />
  );
}

function renderPage(initial?: Record<string, unknown>, onReport?: () => void) {
  return renderInRouter(
    <Harness {...(initial ? { initial } : {})} {...(onReport ? { onReport } : {})} />,
  );
}

let media: ReturnType<typeof mockMatchMedia> | undefined;
afterEach(() => {
  media?.restore();
  media = undefined;
  window.innerWidth = 1024;
});

async function openChip(label: string) {
  await userEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}(:|$)`) }));
}

const listCalls = () => apiMock.mock.calls.filter((call) => call[0] === 'serialReports.list');
const lastInput = () => listCalls().at(-1)?.[1] as Record<string, unknown>;

beforeEach(() => {
  apiMock.mockReset();
  me = {
    email: 'a@gmail.com',
    name: 'A',
    isSuperAdmin: false,
    sharedAccount: false,
    canManageSerialSettings: false,
    permissions: {
      access: 'none',
      item: 'none',
      qrcode: 'none',
      handover: 'none',
      qc: 'none',
      stock: 'none',
      sticker: 'none',
      stickerstock: 'none',
      serial: 'none',
      serialservice: 'view',
      serialwh: 'none',
      arrival: 'none',
      countrylock: 'none',
      dashboard: 'none',
      qcform: 'none',
    },
    businessUnits: [
      {
        id: 'b1',
        code: 'BU1',
        name: 'Satu',
        status: 'active',
        permissions: {
          item: 'none',
          serial: 'none',
          serialservice: 'view',
          serialwh: 'none',
          arrival: 'none',
        },
      },
      {
        id: 'b2',
        code: 'BU2',
        name: 'Dua',
        status: 'active',
        permissions: {
          item: 'none',
          serial: 'none',
          serialservice: 'view',
          serialwh: 'none',
          arrival: 'none',
        },
      },
    ],
    locations: [],
  };
  apiMock.mockImplementation((id: string, input: { cursor?: string }) => {
    if (id === 'serialReports.list') {
      return Promise.resolve(
        input.cursor
          ? {
              items: [row({ id: 'rep3', number: 'LP/SBY/2611-0002' })],
              nextCursor: null,
            }
          : { items: PAGE_1, nextCursor: 'k1' },
      );
    }
    if (id === 'serialCases.list') {
      return Promise.resolve({
        items: [
          {
            id: 'case-1',
            reportId: 'rep1',
            serialId: 's1',
            number: 'LP/SBY/2611-0001#1',
            serial: 'SN-U1',
            itemLabel: 'Cisco C9200',
            buId: 'b1',
            buCode: 'BU1',
            buName: 'Satu',
            locationName: 'Surabaya',
            custody: 'qc',
            status: 'reported',
            openedOn: '2026-11-13',
            closedOn: null,
            durationDays: 3,
            daysInStatus: 2,
            summary: 'Unit 1 rusak',
            unitNote: 'Catatan u1',
            removedAt: null,
            removedReason: '',
          },
        ],
        nextCursor: null,
      });
    }
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
});

test('merender kolom laporan banyak unit (1 baris per LP) dengan jumlah unit, sebaran status, dan hasil', async () => {
  await renderPage();
  expect(await screen.findByText('LP/SBY/2611-0001')).toBeInTheDocument();
  expect(lastInput()).toEqual({});

  const rows = screen.getAllByRole('row');
  const first = rows[1] as HTMLElement;
  expect(within(first).getByText('3 Serial Number')).toBeInTheDocument();
  expect(within(first).getByText('2 foto')).toBeInTheDocument();
  expect(within(first).getByText('BU1 - Satu')).toBeInTheDocument();
  expect(within(first).getByText('Laporan aktif')).toBeInTheDocument();
  expect(within(first).getByText('Berjalan 3 hari')).toBeInTheDocument();
  expect(within(first).getByText('Budi')).toBeInTheDocument();
  expect(within(first).getByText('Port 3 mati')).toBeInTheDocument();

  const second = rows[2] as HTMLElement;
  expect(within(second).getByText('2 Serial Number')).toBeInTheDocument();
  expect(within(second).getByText('1 dikeluarkan')).toBeInTheDocument();
  expect(within(second).getByText('Selesai (1 Lolos · 1 Rusak)')).toBeInTheDocument();
  expect(within(second).getByText('Selesai dalam 4 hari')).toBeInTheDocument();

  for (const header of [
    'Nomor LP',
    'Serial Number',
    'BU',
    'Status',
    'Durasi',
    'Pelapor',
    'Ringkasan',
  ]) {
    expect(screen.getByRole('columnheader', { name: header })).toBeInTheDocument();
  }
});

test('pencarian q, filter Status, filter BU, dan filter Status unit mengirim parameter yang tepat', async () => {
  await renderPage();
  await screen.findByText('LP/SBY/2611-0001');

  await openChip('Status');
  await pickSelect(screen, 'Filter status laporan', 'Laporan aktif');
  closeFilterChip();
  await waitFor(() => expect(lastInput()).toEqual({ status: 'active' }));

  await openChip('BU');
  await pickLink(screen, 'Filter BU', 'BU2 - Dua');
  closeFilterChip();
  await waitFor(() => expect(lastInput()).toEqual({ status: 'active', buIds: ['b2'] }));

  await openChip('Status Serial Number');
  await pickLink(screen, 'Filter status Serial Number', 'Di servis');
  closeFilterChip();
  await waitFor(() =>
    expect(lastInput()).toEqual({ status: 'active', buIds: ['b2'], statuses: ['at_service'] }),
  );

  await userEvent.type(screen.getByRole('searchbox'), 'LP/SBY');
  await waitFor(() =>
    expect(lastInput()).toEqual({
      status: 'active',
      buIds: ['b2'],
      statuses: ['at_service'],
      query: 'LP/SBY',
    }),
  );
});

test('tombol Muat lagi memuat halaman berikutnya lewat cursor dan nomor LP membuka detail laporan', async () => {
  const onReport = vi.fn();
  const { router } = await renderPage({}, onReport);
  await screen.findByText('LP/SBY/2611-0001');

  expect(screen.getByRole('button', { name: 'Lapor Rusak' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Muat lebih banyak' }));
  expect(await screen.findByText('LP/SBY/2611-0002')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('link', { name: 'LP/SBY/2611-0004' }));
  expect(router.state.location.pathname).toBe('/serial/reports/rep2');
});

test('reportFilterOfSearch menerima param lama bu=... dan membuang nilai tidak valid', () => {
  expect(reportFilterOfSearch(caseSearchSchema.parse({ bu: 'b1', status: 'bad' }))).toEqual({
    buIds: ['b1'],
  });
  expect(
    reportFilterOfSearch(caseSearchSchema.parse({ statuses: ['reported', 'invalid'] })),
  ).toEqual({});
});

test('toggle Per unit memuat serialCases.list dan mengarahkan tautan dengan parameter highlight', async () => {
  const { router } = await renderPage();
  await screen.findByText('LP/SBY/2611-0001');

  await userEvent.click(screen.getByRole('button', { name: 'Per unit' }));
  expect(await screen.findByText('SN-U1')).toBeInTheDocument();
  expect(apiMock.mock.calls.some((c) => c[0] === 'serialCases.list')).toBe(true);

  await userEvent.click(screen.getByRole('link', { name: 'SN-U1' }));
  expect(router.state.location.pathname).toBe('/serial/reports/rep1');
  expect(router.state.location.searchStr).toContain('highlight=s1');
});
