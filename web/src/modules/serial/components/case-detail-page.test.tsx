import type { MeDto, SerialReportDetailDto, SerialReportUnitDto } from '@shared/contract';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { renderInRouter } from '@/test/render-in-router';
import { CaseDetailPage } from './case-detail-page';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));
const dropHook = vi.hoisted(() => ({
  options: null as null | { onUploaded(owner: string, item: { id: string }): unknown },
}));
vi.mock('@/components/file-dialog/use-background-uploads', async (importOriginal) => {
  const mod =
    await importOriginal<typeof import('@/components/file-dialog/use-background-uploads')>();
  return {
    ...mod,
    useBackgroundUploads: (options: Parameters<typeof mod.useBackgroundUploads>[0]) => {
      if (options.concurrency === 2) dropHook.options = options;
      return mod.useBackgroundUploads(options);
    },
  };
});
let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));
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

const unit = (over: Partial<SerialReportUnitDto> = {}): SerialReportUnitDto => ({
  caseId: 'c1',
  caseNumber: 'LP/SBY/2611-0001#1',
  serialId: 's1',
  serial: 'ABC123',
  itemId: 'i1',
  itemLabel: 'Cisco C9200',
  status: 'reported',
  custody: 'qc',
  locationId: 'l1',
  locationName: 'Surabaya',
  transitToLocationId: null,
  transitToLocationName: null,
  transitOn: null,
  daysInStatus: 2,
  openedOn: '2026-11-13',
  closedOn: null,
  outcome: null,
  unitNote: 'Port 3 mati',
  unitPhotoIds: [],
  removedAt: null,
  removedBy: '',
  removedReason: '',
  canRemove: true,
  bornFromReport: false,
  updatedAt: '2026-11-13T03:00:00.000Z',
  ...over,
});

const REPORT: SerialReportDetailDto = {
  id: 'rep1',
  number: 'LP/SBY/2611-0001',
  buId: 'b1',
  buCode: 'SBY',
  buName: 'Surabaya',
  openedOn: '2026-11-13',
  closedOn: null,
  isOpen: true,
  durationDays: 3,
  reporter: 'budi@x.com',
  reporterName: 'Budi',
  summary: 'Dua unit bermasalah',
  activeUnitCount: 2,
  totalUnitCount: 3,
  removedUnitCount: 1,
  statusCounts: { reported: 1, at_service: 1 },
  outcomeCounts: { good: 0, broken: 0, removed: 1 },
  photoCount: 0,
  lastActivityAt: '2026-11-14T00:00:00.000Z',
  updatedAt: '2026-11-14T00:00:00.000Z',
  note: 'Masalah pada @ABC123 dan @DEF456.',
  photoIds: [],
  units: [
    unit(),
    unit({
      caseId: 'c2',
      caseNumber: 'LP/SBY/2611-0001#2',
      serialId: 's2',
      serial: 'DEF456',
      status: 'at_service',
      custody: 'service',
      locationName: 'Jakarta Servis',
      canRemove: false,
      lastServiceSummary: {
        occurredOn: '2026-11-14',
        stage: 'diagnosis',
        actorName: 'Sari',
        messageSummary: 'IC power panas',
        photoCount: 1,
      },
    }),
    unit({
      caseId: 'c3',
      caseNumber: 'LP/SBY/2611-0001#3',
      serialId: 's3',
      serial: 'OLD999',
      removedAt: '2026-11-13T08:00:00.000Z',
      removedBy: 'budi@x.com',
      removedReason: 'Salah scan',
      canRemove: false,
    }),
  ],
  timeline: [
    {
      id: 'tl1',
      kind: 'batch',
      seq: 1,
      type: 'report_failure',
      occurredOn: '2026-11-13',
      createdAt: '2026-11-13T03:00:00.000Z',
      actorName: 'Budi',
      actorTeam: 'qc',
      message: 'Masalah pada @ABC123',
      changes: [],
      units: [{ caseId: 'c1', serialId: 's1', serial: 'ABC123', itemLabel: 'Cisco C9200' }],
      photoIds: [],
      proofPhotos: [],
      data: {},
    },
  ],
  canEditReport: true,
  canManageUnits: true,
  canServiceAct: true,
  canQcAct: true,
};

function meFull(): MeDto {
  return {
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
      serial: 'edit',
      serialservice: 'edit',
      serialwh: 'none',
      arrival: 'none',
      countrylock: 'none',
      dashboard: 'none',
      qcform: 'none',
    },
    businessUnits: [
      {
        id: 'b1',
        code: 'SBY',
        name: 'Surabaya',
        status: 'active',
        permissions: {
          item: 'none',
          serial: 'edit',
          serialservice: 'edit',
          serialwh: 'none',
          arrival: 'none',
        },
      },
    ],
    locations: [
      {
        id: 'l1',
        code: 'SBY',
        name: 'Surabaya',
        permissions: { handover: 'none', qc: 'edit', stickerstock: 'none', stock: 'none' },
      },
    ],
  };
}

let currentReport: SerialReportDetailDto;

beforeEach(() => {
  apiMock.mockReset();
  me = meFull();
  currentReport = REPORT;
  apiMock.mockImplementation((id: string) => {
    if (id === 'serialReports.get') return Promise.resolve(currentReport);
    if (id === 'serials.serviceLocations')
      return Promise.resolve({ locations: [{ id: 'l2', code: 'SVC', name: 'Servis' }] });
    if (id === 'serials.locationOptions')
      return Promise.resolve({ locations: [{ id: 'l1', code: 'SBY', name: 'Surabaya' }] });
    if (id === 'serials.buOptions')
      return Promise.resolve({ businessUnits: [{ id: 'b1', code: 'SBY', name: 'Surabaya' }] });
    if (id === 'serialReports.actBatch') return Promise.resolve(currentReport);
    if (id === 'serialReports.serviceBatch') return Promise.resolve(currentReport);
    return Promise.resolve(currentReport);
  });
});

test('menampilkan LP banyak unit, unit dikeluarkan redup, dan klik @SN menyorot baris unit', async () => {
  await renderInRouter(<CaseDetailPage caseId="rep1" onBack={() => undefined} />);
  expect(await screen.findByRole('heading', { name: 'LP/SBY/2611-0001' })).toBeInTheDocument();
  expect(
    within(document.getElementById('report-unit-s1') as HTMLElement).getByText('ABC123'),
  ).toBeInTheDocument();
  expect(
    within(document.getElementById('report-unit-s2') as HTMLElement).getByText('DEF456'),
  ).toBeInTheDocument();
  expect(screen.getByText('Salah scan')).toBeInTheDocument();

  const noteRegion = screen.getByText('Catatan laporan').closest('section') as HTMLElement;
  await userEvent.click(within(noteRegion).getByRole('button', { name: '@DEF456' }));
  expect(document.getElementById('report-unit-s2')).toHaveClass('ring-2');
});

test('catatan Update Servis tampil di kartu catatan laporan dan baris Serial Number, tetapi tak masuk dialog Ubah', async () => {
  currentReport = {
    ...REPORT,
    timeline: [
      ...REPORT.timeline,
      {
        id: 'tl2',
        kind: 'batch',
        seq: 2,
        type: 'service_diagnosis',
        occurredOn: '2026-11-14',
        createdAt: '2026-11-14T03:00:00.000Z',
        actorName: 'Sari',
        actorTeam: 'service',
        message: '',
        changes: [],
        units: [
          {
            caseId: 'c2',
            serialId: 's2',
            serial: 'DEF456',
            itemLabel: 'Cisco C9200',
            stage: 'diagnosis',
            message: 'IC power panas',
          },
        ],
        photoIds: [],
        proofPhotos: [],
        data: { batchId: 'b1' },
      },
    ],
  };
  await renderInRouter(<CaseDetailPage caseId="rep1" onBack={() => undefined} />);
  const services = await screen.findByRole('list', { name: 'Catatan servis' });
  expect(within(services).getByText('Sari')).toBeInTheDocument();
  expect(within(services).getByText('IC power panas')).toBeInTheDocument();
  const row = document.getElementById('report-unit-s2') as HTMLElement;
  expect(within(row).getByText('IC power panas')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Ubah catatan' }));
  expect(await screen.findByRole('textbox')).toHaveValue(REPORT.note);
});

test('mengalihkan bila server mengembalikan redirectedFromCaseId dari caseId anak lama', async () => {
  const onRedirect = vi.fn();
  currentReport = { ...REPORT, redirectedFromCaseId: 'c2', highlightSerialId: 's2' };
  await renderInRouter(
    <CaseDetailPage caseId="c2" onRedirectToReport={onRedirect} onBack={() => undefined} />,
  );
  await waitFor(() => expect(onRedirect).toHaveBeenCalledWith('rep1', 's2'));
});

test('memilih unit memunculkan bar aksi bawah: QC Kirim & Update Servis membuka dialog masing-masing', async () => {
  await renderInRouter(<CaseDetailPage caseId="rep1" onBack={() => undefined} />);
  await screen.findByRole('heading', { name: 'LP/SBY/2611-0001' });

  await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih ABC123' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih DEF456' }));

  const bar = screen.getByRole('region', { name: 'Aksi massal' });
  expect(within(bar).getByText('2 dipilih')).toBeInTheDocument();
  expect(within(bar).getByRole('button', { name: 'Kirim ke servis (1)' })).toBeInTheDocument();
  expect(within(bar).getByRole('button', { name: 'Update Servis (1)' })).toBeInTheDocument();
  expect(within(bar).getByRole('button', { name: 'Keluarkan (1)' })).toBeInTheDocument();

  await userEvent.click(within(bar).getByRole('button', { name: 'Update Servis (1)' }));
  expect(
    await screen.findByRole('heading', { name: 'Update Servis (1 Serial Number)' }),
  ).toBeInTheDocument();
});

test('menu aksi cepat per baris (Aksi cepat DEF456 -> Update Servis), expectedUpdatedAt + dialog tetap terbuka saat gagal, dan unit dikeluarkan boleh dipindai ulang', async () => {
  apiMock.mockImplementation((id: string) => {
    if (id === 'serialReports.get') return Promise.resolve(currentReport);
    if (id === 'serials.serviceLocations')
      return Promise.resolve({ locations: [{ id: 'l2', code: 'SVC', name: 'Servis' }] });
    if (id === 'serials.locationOptions')
      return Promise.resolve({ locations: [{ id: 'l1', code: 'SBY', name: 'Surabaya' }] });
    if (id === 'serials.buOptions')
      return Promise.resolve({ businessUnits: [{ id: 'b1', code: 'SBY', name: 'Surabaya' }] });
    if (id === 'serialReports.updateUnit') return Promise.reject(new Error('Konflik sim'));
    if (id === 'serials.lookupMany') {
      return Promise.resolve({
        found: [
          {
            id: 's3',
            serial: 'OLD999',
            buId: 'b1',
            buCode: 'SBY',
            buName: 'Surabaya',
            itemId: 'i1',
            itemLabel: 'Cisco C9200',
            unitLocationId: 'l1',
            unitLocationLabel: 'Surabaya',
            status: 'good',
            custody: 'qc',
            hasOpenCase: false,
            proofRequired: false,
            proofMin: 0,
            recheckBuIds: ['b1'],
          },
        ],
      });
    }
    return Promise.resolve(currentReport);
  });

  await renderInRouter(<CaseDetailPage caseId="rep1" onBack={() => undefined} />);
  await screen.findByRole('heading', { name: 'LP/SBY/2611-0001' });

  // 1. Aksi cepat per baris membuka dialog Update Servis 1 unit.
  await userEvent.click(screen.getByRole('button', { name: 'Update Servis DEF456' }));
  const svcHeading = await screen.findByRole('heading', {
    name: 'Update Servis (1 Serial Number)',
  });
  expect(svcHeading).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Batal' }));

  // 2. UnitNoteDialog mengirim expectedUpdatedAt dan tetap terbuka jika penyimpanan gagal.
  await userEvent.click(screen.getByRole('button', { name: 'Aksi lainnya ABC123' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Ubah catatan' }));
  const noteEditor = await screen.findByRole('textbox');
  await userEvent.clear(noteEditor);
  await userEvent.type(noteEditor, 'Catatan baru gagal');
  await userEvent.click(screen.getByRole('button', { name: 'Simpan catatan' }));
  await waitFor(() =>
    expect(apiMock.mock.calls.filter((c) => c[0] === 'serialReports.updateUnit')).toHaveLength(1),
  );
  const updateUnitCall = apiMock.mock.calls.find((c) => c[0] === 'serialReports.updateUnit');
  expect(updateUnitCall?.[1]).toMatchObject({
    caseId: 'c1',
    expectedUpdatedAt: REPORT.updatedAt,
    unitNote: 'Catatan baru gagal',
  });
  expect(screen.getByRole('heading', { name: 'Catatan · ABC123' })).toBeInTheDocument();
  expect(noteEditor).toHaveValue('Catatan baru gagal');
  await userEvent.click(screen.getByRole('button', { name: 'Batal' }));

  // 3. Unit dikeluarkan (OLD999) tidak diblokir sebagai duplikat aktif saat dipindai di Tambah unit.
  await userEvent.click(
    screen.getAllByRole('button', { name: 'Tambah Serial Number' })[0] as HTMLElement,
  );
  const scanInput = await screen.findByLabelText('Scan atau ketik Serial Number');
  await userEvent.type(scanInput, 'OLD999{Enter}');
  await waitFor(() =>
    expect(apiMock.mock.calls.some((c) => c[0] === 'serials.lookupMany')).toBe(true),
  );
  expect(screen.queryByText(/Sudah ada di laporan atau daftar Serial Number/)).toBeNull();
});

test('foto seret-lepas: versi laporan basi (CONFLICT) mengulang SEKALI dengan data segar, tanpa foto yatim', async () => {
  const stale = { ...REPORT, updatedAt: '2026-11-14T00:00:00.000Z' };
  const fresh = { ...REPORT, updatedAt: '2026-11-14T00:05:00.000Z' };
  currentReport = stale;
  const updateCalls: { expectedUpdatedAt: string }[] = [];
  apiMock.mockImplementation((id: string, input?: { expectedUpdatedAt: string }) => {
    if (id === 'serialReports.get') return Promise.resolve(currentReport);
    if (id === 'serialReports.updateUnit') {
      updateCalls.push({
        expectedUpdatedAt: (input as { expectedUpdatedAt: string }).expectedUpdatedAt,
      });
      if (updateCalls.length === 1) {
        currentReport = fresh; // pembaruan orang lain masuk lebih dulu
        return Promise.reject(
          new ApiError('CONFLICT', 'Laporan sudah berubah', '-', undefined, { status: 412 }),
        );
      }
      return Promise.resolve(fresh);
    }
    return Promise.resolve(currentReport);
  });
  await renderInRouter(<CaseDetailPage caseId="rep1" onBack={() => undefined} />);
  await screen.findByRole('heading', { name: 'LP/SBY/2611-0001' });
  expect(dropHook.options).not.toBeNull();
  dropHook.options?.onUploaded('c1', { id: 'photo-1' });
  await waitFor(() => expect(updateCalls).toHaveLength(2));
  expect(updateCalls[0]?.expectedUpdatedAt).toBe(stale.updatedAt);
  expect(updateCalls[1]?.expectedUpdatedAt).toBe(fresh.updatedAt);
});

test('ponsel: linimasa di panel Info tanpa tombol terpisah; Ubah laporan outline karena Update Servis yang jadi prioritas', async () => {
  const width = window.innerWidth;
  window.innerWidth = 375;
  try {
    await renderInRouter(<CaseDetailPage caseId="rep1" onBack={() => undefined} />);
    const edit = await screen.findByRole('button', { name: 'Ubah laporan' });
    expect(edit).toHaveAttribute('data-variant', 'outline');
    await userEvent.click(await screen.findByRole('button', { name: 'Info halaman' }));
    const sheet = await screen.findByRole('dialog', { name: 'Info' });
    expect(within(sheet).getByRole('list', { name: 'Linimasa laporan' })).toBeInTheDocument();
    expect(screen.queryByText(/^Linimasa \(/)).toBeNull();
  } finally {
    window.innerWidth = width;
  }
});
