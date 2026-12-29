import type { MeDto, SerialDto, SerialQcResultSummaryDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ViewAction } from '@/components/page/view-page';
import { testMe } from '../test-support';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { toast } from 'sonner';
import {
  downloadQcPdf,
  mergeQcActions,
  pdfBlockReason,
  printPdfBlob,
  useQcResultActions,
} from './use-qc-result-actions';

function makeSerial(over: Partial<SerialDto> = {}): SerialDto {
  return {
    id: 's1',
    serial: 'ZX30P-00418',
    buId: 'b1',
    buHistory: [{ buId: 'b1', buCode: 'BU1', firstAt: '2026-11-01', leftAt: '' }],
    ...over,
  } as unknown as SerialDto;
}

function makeResult(over: Partial<SerialQcResultSummaryDto> = {}): SerialQcResultSummaryDto {
  const pdfState = over.pdfState ?? 'ready';
  return {
    id: 'res-1',
    versionId: 'v1',
    formName: 'QC Router',
    version: 1,
    verdict: 'pass',
    failNote: '',
    answers: {},
    fields: [],
    pdfState,
    pdfAvailable: over.pdfAvailable ?? pdfState === 'ready',
    publicUrl: 'https://qc.test/hasil-qc/Vx3k9Qm2pZ7aLw0Rbn4HsT',
    createdAt: '2026-12-17T07:02:00.000Z',
    createdBy: 'Rina',
    ...over,
  };
}

function makeMe(level: 'view' | 'edit' | 'manage', buId = 'b1'): MeDto {
  const base = testMe();
  return {
    ...base,
    permissions: { ...base.permissions, serial: level },
    businessUnits: [
      {
        id: buId,
        code: 'BU1',
        name: 'Satu',
        status: 'active',
        permissions: {
          item: 'none',
          serial: level,
          serialservice: 'none',
          serialwh: 'none',
          arrival: 'none',
        },
      },
    ],
  };
}

function Harness({
  me,
  serial,
  result,
}: {
  me: MeDto;
  serial: SerialDto;
  result: SerialQcResultSummaryDto | undefined;
}) {
  const actions = useQcResultActions({ me, serial, result });
  return (
    <div>
      {actions.items
        .filter((item) => !item.hidden)
        .map((item) => (
          <div key={item.id}>
            <button type="button" disabled={item.disabled} onClick={item.onSelect}>
              {item.label}
            </button>
            {item.disabledReason ? <span>{item.disabledReason}</span> : null}
          </div>
        ))}
      {actions.dialog}
    </div>
  );
}

function renderHarness(
  me: MeDto,
  serial: SerialDto = makeSerial(),
  result: SerialQcResultSummaryDto | undefined = makeResult(),
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(
    <Wrapper>
      <Harness me={me} serial={serial} result={result} />
    </Wrapper>,
  );
}

beforeEach(() => {
  apiMock.mockReset();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('printPdfBlob mencetak lewat iframe tersembunyi dan membebaskan object URL pada afterprint', () => {
  const createUrl = vi.fn(() => 'blob:qc-pdf');
  const revokeUrl = vi.fn();
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revokeUrl }),
  );
  printPdfBlob(new Blob(['%PDF-1.4'], { type: 'application/pdf' }));
  const frame = document.body.querySelector('iframe') as HTMLIFrameElement;
  expect(frame).not.toBeNull();
  expect(frame.getAttribute('aria-hidden')).toBe('true');
  expect(frame.src).toBe('blob:qc-pdf');

  let afterPrint: (() => void) | undefined;
  const print = vi.fn();
  const focus = vi.fn();
  Object.defineProperty(frame, 'contentWindow', {
    value: {
      focus,
      print,
      addEventListener: (name: string, fn: () => void) => {
        if (name === 'afterprint') afterPrint = fn;
      },
    },
    configurable: true,
  });
  frame.dispatchEvent(new Event('load'));
  expect(focus).toHaveBeenCalledOnce();
  expect(print).toHaveBeenCalledOnce();
  expect(revokeUrl).not.toHaveBeenCalled();

  afterPrint?.();
  expect(revokeUrl).toHaveBeenCalledWith('blob:qc-pdf');
  expect(document.body.querySelector('iframe')).toBeNull();
});

test('printPdfBlob fallback membuka tab baru bila contentWindow.print gagal lalu membebaskan object URL', () => {
  vi.useFakeTimers();
  const createUrl = vi.fn(() => 'blob:qc-fallback');
  const revokeUrl = vi.fn();
  const open = vi.fn(() => ({}));
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revokeUrl }),
  );
  vi.stubGlobal('open', open);

  printPdfBlob(new Blob(['%PDF-1.4'], { type: 'application/pdf' }));
  const frame = document.body.querySelector('iframe') as HTMLIFrameElement;
  Object.defineProperty(frame, 'contentWindow', {
    value: {
      focus: vi.fn(),
      print: () => {
        throw new Error('blocked');
      },
      addEventListener: vi.fn(),
    },
    configurable: true,
  });
  frame.dispatchEvent(new Event('load'));
  expect(open).toHaveBeenCalledWith('blob:qc-fallback', '_blank');
  expect(document.body.querySelector('iframe')).toBeNull();
  expect(revokeUrl).not.toHaveBeenCalled();

  act(() => {
    vi.advanceTimersByTime(60_000);
  });
  expect(revokeUrl).toHaveBeenCalledWith('blob:qc-fallback');
});

test('downloadQcPdf memakai nama server atau cadangan qc-<SN>.pdf dan membebaskan object URL', async () => {
  const bytes = new Uint8Array([37, 80, 68, 70]);
  apiMock.mockResolvedValueOnce({ id: 'res-1', mime: 'application/pdf', bytes, filename: '' });
  const createUrl = vi.fn(() => 'blob:dl');
  const revokeUrl = vi.fn();
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revokeUrl }),
  );
  const downloads: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.download);
  });
  await downloadQcPdf('res-1', 'SN-999');
  expect(apiMock).toHaveBeenCalledWith('serialQcResults.pdf', { id: 'res-1' });
  expect(downloads).toEqual(['qc-SN-999.pdf']);
  expect(revokeUrl).toHaveBeenCalledWith('blob:dl');
});

test('hak akses: view dan edit hanya Cetak/Unduh; manage BU kini boleh Buat ulang; manage semua BU boleh Cabut dengan konfirmasi', async () => {
  // serial: view
  const first = renderHarness(makeMe('view'));
  expect(screen.getByRole('button', { name: 'Cetak hasil QC' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Unduh PDF' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Buat ulang PDF' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Cabut tautan publik' })).toBeNull();
  first.unmount();

  // serial: edit pada BU yang sama -> tanpa Buat ulang dan tanpa Cabut
  const editor = renderHarness(makeMe('edit', 'b1'));
  expect(screen.getByRole('button', { name: 'Cetak hasil QC' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Unduh PDF' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Buat ulang PDF' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Cabut tautan publik' })).toBeNull();
  editor.unmount();

  // serial: manage pada BU berbeda -> tanpa Buat ulang
  const otherBu = renderHarness(makeMe('manage', 'b2'));
  expect(screen.queryByRole('button', { name: 'Buat ulang PDF' })).toBeNull();
  otherBu.unmount();

  // serial: manage pada BU saat ini saja (riwayat ada BU lain b2) -> boleh Buat ulang, tanpa Cabut
  apiMock.mockResolvedValue({ id: 'res-1', serialId: 's1' });
  const movedSerial = makeSerial({
    buId: 'b1',
    buHistory: [
      { buId: 'b2', buCode: 'BU2', firstAt: '2026-10-01', leftAt: '2026-11-01' },
      { buId: 'b1', buCode: 'BU1', firstAt: '2026-11-01', leftAt: '' },
    ],
  });
  const currentMgr = renderHarness(makeMe('manage', 'b1'), movedSerial);
  expect(screen.queryByRole('button', { name: 'Cabut tautan publik' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Buat ulang PDF' }));
  await waitFor(() =>
    expect(apiMock).toHaveBeenCalledWith('serialQcResults.regenerate', { id: 'res-1' }),
  );
  expect(toast.success).toHaveBeenCalledWith(
    'PDF sedang dibuat ulang. Tautan dan QR yang sama tetap berlaku.',
  );
  currentMgr.unmount();

  // serial: manage pada semua BU riwayat -> Cabut tautan membuka konfirmasi yang menyebut tautan lama tak berfungsi lagi
  apiMock.mockResolvedValue({ id: 'res-1', serialId: 's1' });
  const manager = renderHarness(makeMe('manage', 'b1'));
  expect(screen.getByRole('button', { name: 'Buat ulang PDF' })).toBeEnabled();
  await userEvent.click(screen.getByRole('button', { name: 'Cabut tautan publik' }));
  const dialog = await screen.findByRole('alertdialog');
  expect(dialog).toHaveTextContent(/Tautan lama.*tidak akan berfungsi lagi/);
  await userEvent.click(screen.getByRole('button', { name: 'Cabut tautan' }));
  await waitFor(() =>
    expect(apiMock).toHaveBeenCalledWith('serialQcResults.revoke', { id: 'res-1' }),
  );
  expect(toast.success).toHaveBeenCalledWith('Tautan publik dicabut');
  manager.unmount();

  // Tanpa publicUrl (sudah dicabut): tombol Cabut tersembunyi
  const { publicUrl: _omit, ...revoked } = makeResult();
  renderHarness(makeMe('manage', 'b1'), makeSerial(), revoked);
  expect(screen.queryByRole('button', { name: 'Cabut tautan publik' })).toBeNull();
});

test('pdfAvailable menentukan aktifnya Cetak dan Unduh; pending/failed tetap aktif bila PDF lama masih tersedia', () => {
  expect(pdfBlockReason('ready', true)).toBeUndefined();
  expect(pdfBlockReason('pending', true)).toBeUndefined();
  expect(pdfBlockReason('failed', true)).toBeUndefined();
  expect(pdfBlockReason('pending', false)).toBe('PDF masih dibuat, tunggu sebentar');
  expect(pdfBlockReason('failed', false)).toBe('PDF gagal dibuat, buat ulang dulu');

  const unavailable = renderHarness(
    makeMe('view'),
    makeSerial(),
    makeResult({ pdfState: 'failed', pdfAvailable: false }),
  );
  expect(screen.getByRole('button', { name: 'Cetak hasil QC' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Unduh PDF' })).toBeDisabled();
  expect(screen.getAllByText('PDF gagal dibuat, buat ulang dulu')).toHaveLength(2);
  unavailable.unmount();

  // Sedang dibuat ulang tetapi PDF lama masih ada (pdfAvailable: true): Cetak & Unduh tetap aktif.
  const regenerating = renderHarness(
    makeMe('view'),
    makeSerial(),
    makeResult({ pdfState: 'pending', pdfAvailable: true }),
  );
  expect(screen.getByRole('button', { name: 'Cetak hasil QC' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Unduh PDF' })).toBeEnabled();
  regenerating.unmount();

  // Gagal dibuat ulang tetapi PDF lama masih ada (pdfAvailable: true): Cetak & Unduh tetap aktif.
  renderHarness(
    makeMe('view'),
    makeSerial(),
    makeResult({ pdfState: 'failed', pdfAvailable: true }),
  );
  expect(screen.getByRole('button', { name: 'Cetak hasil QC' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Unduh PDF' })).toBeEnabled();
});

test('mergeQcActions menjaga maksimal 3 aksi utama dan menyisakan Buat ulang/Cabut di menu', () => {
  const act = (id: string, extra: Partial<ViewAction> = {}): ViewAction => ({
    id,
    action: 'edit',
    onSelect: () => undefined,
    ...extra,
  });
  const qc = [act('qc-print'), act('qc-download'), act('qc-regenerate'), act('qc-revoke')];

  // 2 aksi utama Serial -> hanya Cetak jadi aksi utama ke-3 (total 3).
  const merged2 = mergeQcActions(
    [act('report', { primary: true }), act('edit', { primary: true }), act('note')],
    qc,
    [act('delete')],
  );
  expect(merged2.filter((item) => item.primary).map((item) => item.id)).toEqual([
    'report',
    'edit',
    'qc-print',
  ]);
  expect(merged2.map((item) => item.id)).toEqual([
    'report',
    'edit',
    'qc-print',
    'note',
    'qc-download',
    'qc-regenerate',
    'qc-revoke',
    'delete',
  ]);

  // 0 aksi utama Serial (pengguna view) -> Cetak dan Unduh jadi aksi utama, sisanya di menu.
  const merged0 = mergeQcActions([], qc);
  expect(merged0.filter((item) => item.primary).map((item) => item.id)).toEqual([
    'qc-print',
    'qc-download',
  ]);

  // Serial terhapus (Pulihkan primary di trailing) -> total primary tetap <= 3.
  const mergedDel = mergeQcActions([], qc, [act('restore', { primary: true })]);
  expect(mergedDel.filter((item) => item.primary).map((item) => item.id)).toEqual([
    'qc-print',
    'qc-download',
    'restore',
  ]);
});

test('printPdfBlob: tab baru diblokir = PDF diunduh', () => {
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: () => 'blob:qc-blocked', revokeObjectURL: vi.fn() }),
  );
  vi.stubGlobal(
    'open',
    vi.fn(() => null),
  );
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  printPdfBlob(new Blob(['%PDF-1.4'], { type: 'application/pdf' }));
  document.body.querySelector('iframe')?.dispatchEvent(new Event('error'));
  expect(click).toHaveBeenCalledTimes(1);
  expect(toast.info).toHaveBeenCalledTimes(1);
  click.mockRestore();
});
