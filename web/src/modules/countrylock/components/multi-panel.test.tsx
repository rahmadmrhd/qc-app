import type { MultiDeviceDto } from '@countrylock/bridge-contract';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { useRowSelection } from '@/components/data-table';
import { createFakeBundle, createFakeMultiDevice, createFakeMultiSnapshot } from '../fake-bridge';
import type { UseMulti } from '../use-multi';
import type { UseMultiBrand } from '../use-multi-brand';
import { MultiPanel, multiRowOf, rowAction } from './multi-panel';

// `MultiPanel` tidak lagi dirender lewat JSX `<MultiPanel/>` (Task 9): ia fungsi biasa yang mengembalikan potongan
// markup (`target`/`footer`/`deviceTable`/`selected`) untuk disusun pemanggil (lihat komentar di `multi-panel.tsx`).
// Tes ini memanggilnya langsung dan merender potongan yang relevan, tanpa jembatan/bridge (lebih cepat dan lebih
// terarah daripada merender seluruh `CountryLockPage`, yang sekarang diuji terpisah di `country-lock-page.test.tsx`).

const BUNDLE = createFakeBundle();
const MERK: UseMultiBrand = { choices: [], brand: null, pick: vi.fn(), close: vi.fn() };

function multiOf(patch: {
  devices?: MultiDeviceDto[];
  running?: boolean;
  unrecorded?: ReadonlySet<string>;
  error?: string | null;
  blockedReason?: string | null;
  queueStopped?: boolean;
  message?: string;
}): { multi: UseMulti; actions: UseMulti['actions'] } {
  const actions = {
    scan: vi.fn(),
    setConcurrency: vi.fn(),
    setAutoInject: vi.fn(),
    injectDevice: vi.fn(),
    cancelDevice: vi.fn(),
    injectAll: vi.fn(),
    stopQueue: vi.fn(),
    cancelAll: vi.fn(),
    addCredential: vi.fn(),
    openWeb: vi.fn(),
  };
  const multi: UseMulti = {
    supported: true,
    snapshot: createFakeMultiSnapshot(
      {
        running: patch.running ?? false,
        blockedReason: patch.blockedReason ?? null,
        queueStopped: patch.queueStopped ?? false,
        message: patch.message ?? '',
      },
      patch.devices ?? [],
    ),
    error: patch.error ?? null,
    unrecorded: patch.unrecorded ?? new Set(),
    start: vi.fn(),
    stop: vi.fn(),
    actions,
  };
  return { multi, actions };
}

function Harness({
  multi,
  selectedMac = null,
  onSelectRow = vi.fn(),
  onOpenCredentials = vi.fn(),
  part = 'deviceTable',
}: {
  multi: UseMulti;
  selectedMac?: string | null;
  onSelectRow?: (mac: string) => void;
  onOpenCredentials?: () => void;
  part?: 'footer' | 'toolbar' | 'deviceTable' | 'selected';
}) {
  const selection = useRowSelection('multi');
  const [actionSlot, setActionSlot] = useState<HTMLElement | null>(null);
  const parts = MultiPanel({
    bundle: BUNDLE,
    catalog: null,
    multi,
    merk: MERK,
    injectBlocker: null,
    startHeld: false,
    selectedMac,
    onSelectRow,
    selection,
    onOpenCredentials,
    actionSlot,
    onActionSlot: setActionSlot,
  });
  if (part === 'toolbar') return <>{parts.toolbar}</>;
  if (part === 'footer')
    return (
      <>
        {parts.target}
        {parts.footer}
      </>
    );
  if (part === 'selected') return <>{parts.selected ?? 'tidak ada'}</>;
  return <>{parts.deviceTable}</>;
}

describe('rowAction', () => {
  test('ready -> inject, failed -> retry, queued/injecting -> cancel, selesai/terputus -> null', () => {
    expect(rowAction(createFakeMultiDevice({ status: 'ready' }))).toBe('inject');
    expect(rowAction(createFakeMultiDevice({ status: 'failed' }))).toBe('retry');
    expect(rowAction(createFakeMultiDevice({ status: 'queued' }))).toBe('cancel');
    expect(rowAction(createFakeMultiDevice({ status: 'injecting' }))).toBe('cancel');
    expect(rowAction(createFakeMultiDevice({ status: 'success' }))).toBeNull();
    expect(rowAction(createFakeMultiDevice({ status: 'disconnected' }))).toBeNull();
  });

  test('waiting dengan kredensial habis -> retry; selain itu null', () => {
    expect(
      rowAction(createFakeMultiDevice({ status: 'waiting', credentialsExhausted: true })),
    ).toBe('retry');
    expect(
      rowAction(createFakeMultiDevice({ status: 'waiting', credentialsExhausted: false })),
    ).toBeNull();
  });
});

describe('multiRowOf', () => {
  test('tanpa catatan sesi: status hanya label bawaan', () => {
    const row = multiRowOf(createFakeMultiDevice({ status: 'ready' }), new Set());
    expect(row.status).toBe('Siap');
  });

  test('unrecorded diutamakan atas injectedThisSession/alreadyRegistered (sinyal kehilangan data)', () => {
    const device = createFakeMultiDevice({
      mac: 'AA:BB:CC:DD:EE:09',
      status: 'success',
      injectedThisSession: true,
      alreadyRegistered: true,
    });
    const row = multiRowOf(device, new Set([device.mac]));
    expect(row.status).toBe('Selesai · belum tercatat di draft');
  });

  test('injectedThisSession tanpa unrecorded', () => {
    const row = multiRowOf(
      createFakeMultiDevice({ status: 'success', injectedThisSession: true }),
      new Set(),
    );
    expect(row.status).toBe('Selesai · sudah di-inject sesi ini');
  });

  test('alreadyRegistered saja', () => {
    const row = multiRowOf(
      createFakeMultiDevice({ status: 'waiting', alreadyRegistered: true }),
      new Set(),
    );
    expect(row.status).toBe('Menunggu · serial sudah ada di draft');
  });
});

describe('footer', () => {
  test('Scan/Inject All/Stop Antrean/Cancel All nonaktif saat tidak berjalan; aktif saat berjalan', () => {
    const { multi } = multiOf({ running: false });
    const { rerender } = render(<Harness multi={multi} part="toolbar" />);
    for (const label of ['Scan', 'Inject All', 'Stop Antrean', 'Cancel All']) {
      expect(screen.getByRole('button', { name: label })).toBeDisabled();
    }
    const { multi: running } = multiOf({ running: true });
    rerender(<Harness multi={running} part="toolbar" />);
    for (const label of ['Scan', 'Inject All', 'Stop Antrean', 'Cancel All']) {
      expect(screen.getByRole('button', { name: label })).toBeEnabled();
    }
  });

  test('klik Inject All/Stop Antrean/Cancel All/Scan memanggil aksi mesin yang sesuai', async () => {
    const { multi, actions } = multiOf({ running: true });
    render(<Harness multi={multi} part="toolbar" />);
    await userEvent.click(screen.getByRole('button', { name: 'Scan' }));
    expect(actions.scan).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Inject All' }));
    expect(actions.injectAll).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Stop Antrean' }));
    expect(actions.stopQueue).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel All' }));
    expect(actions.cancelAll).toHaveBeenCalledTimes(1);
  });

  test('pesan status, alasan ditahan, peringatan antrean berhenti, dan galat tampil bila ada', () => {
    const { multi } = multiOf({
      running: true,
      message: 'Memindai jaringan...',
      queueStopped: true,
      error: 'Galat mesin Multi',
    });
    render(<Harness multi={multi} part="footer" />);
    expect(screen.getByText('Memindai jaringan...')).toBeInTheDocument();
    expect(screen.getByText(/Antrean sedang berhenti/)).toBeInTheDocument();
    expect(screen.getByText('Galat mesin Multi')).toBeInTheDocument();
  });

  test('tidak berjalan: alasan ditahan dari injectBlocker (bukan blockedReason snapshot)', () => {
    const { multi } = multiOf({ running: false, blockedReason: 'diabaikan saat tak berjalan' });
    render(<Harness multi={multi} part="footer" />);
    // injectBlocker diisi null pada Harness; tanpa alasan, baris "Inject ditahan" tidak tampil.
    expect(screen.queryByText(/Inject ditahan/)).not.toBeInTheDocument();
  });
});

describe('deviceTable: bulk Inject/Stop hanya menyasar MAC yang statusnya menerima aksi itu', () => {
  test('bulk Inject melewati perangkat success/disconnected, hanya mengirim ready/failed/waiting-habis', async () => {
    const ready = createFakeMultiDevice({ mac: 'AA:BB:CC:DD:EE:01', status: 'ready' });
    const success = createFakeMultiDevice({ mac: 'AA:BB:CC:DD:EE:02', status: 'success' });
    const { multi, actions } = multiOf({ devices: [ready, success] });
    render(<Harness multi={multi} />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih semua' }));
    await userEvent.click(screen.getByRole('button', { name: /^Inject$/ }));
    expect(actions.injectDevice).toHaveBeenCalledWith(ready.mac);
    expect(actions.injectDevice).not.toHaveBeenCalledWith(success.mac);
  });

  test('bulk Stop melewati perangkat ready, hanya mengirim queued/injecting', async () => {
    const queued = createFakeMultiDevice({ mac: 'AA:BB:CC:DD:EE:03', status: 'queued' });
    const ready = createFakeMultiDevice({ mac: 'AA:BB:CC:DD:EE:04', status: 'ready' });
    const { multi, actions } = multiOf({ devices: [queued, ready] });
    render(<Harness multi={multi} />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih semua' }));
    await userEvent.click(screen.getByRole('button', { name: /^Stop$/ }));
    expect(actions.cancelDevice).toHaveBeenCalledWith(queued.mac);
    expect(actions.cancelDevice).not.toHaveBeenCalledWith(ready.mac);
  });

  test('tombol "Hapus" tidak ditawarkan (mesin Multi tak punya aksi hapus manual)', async () => {
    const { multi } = multiOf({ devices: [createFakeMultiDevice()] });
    render(<Harness multi={multi} />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih semua' }));
    expect(screen.queryByRole('button', { name: /^Hapus$/ })).not.toBeInTheDocument();
  });
});

describe('deviceTable: rowActions per status', () => {
  // Pada layar lebar (`useIsDesktop()` true di jsdom bawaan) kit `RowActions` merender tiap aksi sebagai tombol ikon
  // tersendiri (bukan dropdown "⋯", yang hanya muncul di ponsel); dicari lewat `aria-label` penuh masing-masing.

  test('ready: baris memuat Inject dan Buka di peramban, tanpa Cancel', async () => {
    const device = createFakeMultiDevice({ status: 'ready' });
    const { multi, actions } = multiOf({ devices: [device] });
    render(<Harness multi={multi} />);
    const row = screen.getByText(device.ip).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: `Inject ${device.mac}` }));
    expect(actions.injectDevice).toHaveBeenCalledWith(device.mac);
    expect(
      within(row).queryByRole('button', { name: `Cancel ${device.mac}` }),
    ).not.toBeInTheDocument();
  });

  test('injecting: baris memuat Cancel, tanpa Inject', async () => {
    const device = createFakeMultiDevice({ status: 'injecting' });
    const { multi, actions } = multiOf({ devices: [device] });
    render(<Harness multi={multi} />);
    const row = screen.getByText(device.ip).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: `Cancel ${device.mac}` }));
    expect(actions.cancelDevice).toHaveBeenCalledWith(device.mac);
    expect(
      within(row).queryByRole('button', { name: `Inject ${device.mac}` }),
    ).not.toBeInTheDocument();
  });

  test('baris perangkat tanpa tombol mata (dibuka dari panel web)', () => {
    const device = createFakeMultiDevice({ status: 'ready' });
    const { multi } = multiOf({ devices: [device] });
    render(<Harness multi={multi} />);
    const row = screen.getByText(device.ip).closest('tr') as HTMLElement;
    expect(within(row).queryByRole('button', { name: /peramban/i })).not.toBeInTheDocument();
  });
});

describe('deviceTable: kredensial ditolak', () => {
  test('tombol "Isi kredensial…" memanggil onOpenCredentials (bukan lagi dialog/aksi mesin sendiri)', async () => {
    const device = createFakeMultiDevice({ status: 'waiting', credentialsExhausted: true });
    const { multi } = multiOf({ devices: [device] });
    const onOpenCredentials = vi.fn();
    render(<Harness multi={multi} onOpenCredentials={onOpenCredentials} />);
    await userEvent.click(screen.getByRole('button', { name: /isi kredensial/i }));
    expect(onOpenCredentials).toHaveBeenCalledTimes(1);
  });
});

describe('footer', () => {
  test('memuat Auto Inject dan Mulai, tanpa tombol batch', () => {
    const { multi } = multiOf({});
    render(<Harness multi={multi} part="footer" />);
    expect(screen.getByRole('button', { name: 'Mulai' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Auto Inject' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Inject All' })).not.toBeInTheDocument();
  });
});

describe('selected', () => {
  test('tanpa baris terpilih: undefined', () => {
    const { multi } = multiOf({ devices: [createFakeMultiDevice()] });
    render(<Harness multi={multi} part="selected" selectedMac={null} />);
    expect(screen.getByText('tidak ada')).toBeInTheDocument();
  });

  test('baris terpilih: ringkasan MAC, IP, dan status', () => {
    const device = createFakeMultiDevice({ status: 'ready' });
    const { multi } = multiOf({ devices: [device] });
    render(<Harness multi={multi} part="selected" selectedMac={device.mac} />);
    expect(screen.getByText(`${device.mac} · ${device.ip} · Siap`)).toBeInTheDocument();
  });
});

test('"Selesai" hanya bila sudah di-inject dan negara Indonesia terbaca (2026-12-28)', () => {
  const row = (patch: Partial<MultiDeviceDto>, injected: string[] = []) =>
    multiRowOf(createFakeMultiDevice(patch), new Set(), new Set(injected));
  expect(row({ status: 'success', country: 'indonesia' })).toMatchObject({ tone: 'success' });
  expect(row({ status: 'success', country: 'united states' }).status).toMatch(/^Perlu dicek ulang/);
  expect(row({ status: 'ready', serial: 'SN9', country: 'indonesia' }, ['SN9']).status).toMatch(
    /^Selesai/,
  );
  expect(row({ status: 'ready', country: 'indonesia' }).status).toMatch(/^Siap/);
  expect(row({ status: 'injecting' })).toMatchObject({ tone: 'info', busy: true });
});
