import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { resetBundleSyncStore, startBundleSyncWatch } from '@/app/bundle-sync-store';
import { BundleSyncChip } from '@/app/shell/bundle-sync-chip';
import { createFakeBridge, type FakeBridge } from '../fake-bridge';
import { useBundle } from '../use-bundle';
import { useNetwork } from '../use-network';
import { BundleSyncDialog } from './bundle-sync-dialog';

const DOWNLOAD = {
  state: 'syncing' as const,
  phase: 'download' as const,
  progress: { done: 2, total: 5 },
};

function Harness({ bridge }: { bridge: FakeBridge }) {
  const { status } = useBundle(bridge);
  const network = useNetwork(bridge);
  return (
    <>
      <BundleSyncChip />
      <BundleSyncDialog status={status} network={network.status} />
    </>
  );
}

let bridge: FakeBridge;

beforeEach(() => {
  bridge = createFakeBridge();
  (window as unknown as { qcBridge?: unknown }).qcBridge = bridge;
  resetBundleSyncStore();
  startBundleSyncWatch();
});

afterEach(() => {
  resetBundleSyncStore();
  delete (window as unknown as { qcBridge?: unknown }).qcBridge;
});

describe('BundleSyncDialog', () => {
  test('terbuka otomatis saat menyinkronkan dengan fase unduh, memuat fase dan progres', async () => {
    render(<Harness bridge={bridge} />);
    await waitFor(() => expect(bridge.bundleCalls.status).toBeGreaterThan(0));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    act(() => bridge.emitBundle(DOWNLOAD));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Mengunduh 2 dari 5 berkas');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40');
    // Nama tahap juga diumumkan chip header, jadi dicari di dalam dialog.
    act(() => bridge.emitBundle({ phase: 'verify', progress: null }));
    await waitFor(() => expect(dialog).toHaveTextContent(/Memverifikasi/));
    act(() => bridge.emitBundle({ phase: 'activate' }));
    await waitFor(() => expect(dialog).toHaveTextContent(/Mengaktifkan/));
  });

  test('fase memeriksa bundel tidak membuka dialog dan tidak memunculkan chip', async () => {
    render(<Harness bridge={bridge} />);
    act(() => bridge.emitBundle({ state: 'syncing', phase: 'manifest' }));
    await waitFor(() => expect(bridge.bundleCalls.status).toBeGreaterThan(0));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByRole('button', { name: /Bundel Country Lock/ })).toBeNull();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  test('hasil sukses tampil di dialog yang sama dan ditutup lewat Tutup', async () => {
    render(<Harness bridge={bridge} />);
    act(() => bridge.emitBundle(DOWNLOAD));
    await screen.findByRole('alertdialog');
    act(() => bridge.emitBundle({ state: 'ok', phase: null, progress: null, activeNumber: 2 }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Sinkron selesai' });
    expect(dialog).toHaveTextContent('Bundel nomor 2 dipakai');
    expect(screen.queryByRole('progressbar')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Tutup' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  test('hasil memuat satu baris jaringan hanya bila jaringan belum sesuai', async () => {
    const NET = 'Alamat 10.3.1.50/24 belum ada di adapter Ethernet.';
    bridge.emitNetwork({
      held: NET,
      verdict: { ...bridge.networkState.verdict, kind: 'needs-fix', message: NET },
    });
    render(<Harness bridge={bridge} />);
    act(() => bridge.emitBundle(DOWNLOAD));
    await screen.findByRole('alertdialog');
    expect(screen.queryByText(/Jaringan komputer:/)).toBeNull();
    act(() => bridge.emitBundle({ state: 'ok', phase: null, progress: null, activeNumber: 2 }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Sinkron selesai' });
    expect(dialog).toHaveTextContent(`Jaringan komputer: ${NET}`);
  });

  test('jaringan sesuai: hasil tanpa baris jaringan', async () => {
    render(<Harness bridge={bridge} />);
    act(() => bridge.emitBundle(DOWNLOAD));
    await screen.findByRole('alertdialog');
    act(() => bridge.emitBundle({ state: 'ok', phase: null, progress: null, activeNumber: 2 }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Sinkron selesai' });
    expect(dialog).not.toHaveTextContent('Jaringan komputer:');
  });

  test('hasil menyebut bundel yang menunggu inject selesai', async () => {
    render(<Harness bridge={bridge} />);
    act(() => bridge.emitBundle(DOWNLOAD));
    await screen.findByRole('alertdialog');
    act(() => bridge.emitBundle({ state: 'ok', phase: null, progress: null, readyNumber: 3 }));
    expect(await screen.findByRole('alertdialog', { name: 'Sinkron selesai' })).toHaveTextContent(
      'Bundel nomor 3 sudah diunduh dan dipakai setelah inject yang berjalan selesai',
    );
  });

  test('hasil gagal memuat sebabnya dan boleh ditutup dengan Esc', async () => {
    render(<Harness bridge={bridge} />);
    act(() => bridge.emitBundle(DOWNLOAD));
    await screen.findByRole('alertdialog');
    act(() =>
      bridge.emitBundle({ state: 'error', error: 'UNAVAILABLE', phase: null, progress: null }),
    );
    expect(
      await screen.findByRole('alertdialog', { name: 'Sinkron belum berhasil' }),
    ).toHaveTextContent('Tidak dapat menghubungi server');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  test('sinkron yang tak pernah membuka dialog tidak menampilkan hasil', async () => {
    render(<Harness bridge={bridge} />);
    act(() => bridge.emitBundle({ state: 'syncing', phase: 'manifest' }));
    act(() => bridge.emitBundle({ state: 'ok', phase: null, progress: null }));
    await waitFor(() => expect(bridge.bundleCalls.status).toBeGreaterThan(0));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  test('terkunci: tanpa tombol batal, Esc dan klik luar tidak menutup', async () => {
    render(<Harness bridge={bridge} />);
    act(() => bridge.emitBundle(DOWNLOAD));
    await screen.findByRole('alertdialog');
    expect(screen.queryByRole('button', { name: /batal|tutup|cancel/i })).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    // Klik di luar (overlay): Radix AlertDialog memang tidak menutup; diperiksa lewat peristiwa pointer langsung.
    const overlay = document.querySelector('[data-slot="alert-dialog-overlay"]');
    expect(overlay).not.toBeNull();
    if (overlay) {
      fireEvent.pointerDown(overlay);
      fireEvent.pointerUp(overlay);
      fireEvent.click(overlay);
    }
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  test('Jalankan di background menutup dialog dan memunculkan chip; selesai = chip hilang', async () => {
    render(<Harness bridge={bridge} />);
    act(() => bridge.emitBundle(DOWNLOAD));
    await userEvent.click(await screen.findByRole('button', { name: 'Jalankan di background' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    const chip = await screen.findByRole('button', {
      name: 'Bundel Country Lock: Mengunduh 2 dari 5 berkas',
    });
    expect(chip).toBeInTheDocument();
    act(() => bridge.emitBundle({ state: 'ok', phase: null, progress: null }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Bundel Country Lock/ })).toBeNull(),
    );
    // Hasil sinkron yang dijalankan di background tidak memunculkan dialog lagi.
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  test('memasang ulang halaman saat sinkron masih berjalan membuka dialog lagi', async () => {
    const first = render(<Harness bridge={bridge} />);
    act(() => bridge.emitBundle(DOWNLOAD));
    await userEvent.click(await screen.findByRole('button', { name: 'Jalankan di background' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    first.unmount();

    render(<Harness bridge={bridge} />);
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
  });

  test('sinkron baru setelah yang di background selesai membuka dialog lagi', async () => {
    render(<Harness bridge={bridge} />);
    act(() => bridge.emitBundle(DOWNLOAD));
    await userEvent.click(await screen.findByRole('button', { name: 'Jalankan di background' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    act(() => bridge.emitBundle({ state: 'ok', phase: null, progress: null }));
    act(() => bridge.emitBundle(DOWNLOAD));
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
  });
});

describe('BundleSyncDialog: kemajuan menurut ukuran (spek §9 butir 29)', () => {
  const MB = 1024 * 1024;
  const BYTES = {
    state: 'syncing' as const,
    phase: 'download' as const,
    progress: {
      done: 2,
      total: 32,
      doneBytes: 31 * MB,
      totalBytes: 100 * MB,
      active: [
        { name: 'af5xhd.bin', received: 11.25 * MB, size: 25 * MB },
        { name: 'MIKROTIK/mikrotik-ac.txt', received: 0, size: 349, stalled: true },
      ],
    },
  };

  test('total menurut ukuran dan satu baris berpersentase per berkas aktif', async () => {
    render(<Harness bridge={bridge} />);
    act(() => bridge.emitBundle(BYTES));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Mengunduh 2 dari 32 berkas · 31% (31 MB dari 100 MB)');
    expect(screen.getByRole('progressbar', { name: 'Progres sinkron bundel' })).toHaveAttribute(
      'aria-valuenow',
      '31',
    );
    const big = screen.getByRole('progressbar', { name: 'Progres af5xhd.bin' });
    expect(big).toHaveAttribute('aria-valuenow', '45');
    expect(dialog).toHaveTextContent('45% · 11,3 MB dari 25 MB');
    expect(dialog).toHaveTextContent('menunggu server…');
    expect(
      screen.getByRole('progressbar', { name: 'Progres MIKROTIK/mikrotik-ac.txt' }),
    ).toHaveAttribute('aria-valuenow', '0');
  });

  test('desktop lama tanpa data ukuran: hitungan berkas seperti sebelumnya, tanpa baris berkas', async () => {
    render(<Harness bridge={bridge} />);
    act(() => bridge.emitBundle(DOWNLOAD));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Mengunduh 2 dari 5 berkas. Jangan tutup aplikasi');
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
  });
});
