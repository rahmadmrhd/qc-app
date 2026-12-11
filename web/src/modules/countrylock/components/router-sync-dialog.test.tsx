// Tes `RouterSyncDialog` (langkah 3, terapkan selisih router jump): tiga fase Tinjau/Berjalan/Selesai. Fixture
// dibangun dari `buildApplyPlan` NYATA (dengan `connectedHost` sungguhan) agar `backupAndApply` yang diamati di sini
// dapat dibandingkan langsung dengan rencana resmi -- bukan hanya menduga kebenaran resep "bangun dengan host kosong
// lalu kurangi `blockedBySelfConnection`" yang dipakai komponen.

import { ROUTER_SYNC_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import type { ApplyStep, RouterDiff, RouterInventory } from '@countrylock/router';
import { buildApplyPlan } from '@countrylock/router';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { createFakeBridge } from '../fake-bridge';
import { RouterSyncDialog } from './router-sync-dialog';

const CONNECTED_HOST = '192.168.88.1';
const CONNECTED_KEY = `${CONNECTED_HOST}/24@BridgeAll`;

const ACTUAL: RouterInventory = {
  bridges: [
    { id: '*b1', name: 'BridgeMikrotik', disabled: false },
    { id: '*b2', name: 'BridgeMystery', disabled: false },
  ],
  addresses: [
    { id: '*a1', address: '10.0.0.5/24', bridge: 'BridgeAll', disabled: true, dynamic: false },
    { id: '*a2', address: '192.168.70.9/24', bridge: 'BridgeNet', disabled: false, dynamic: true },
    {
      id: '*a3',
      address: `${CONNECTED_HOST}/24`,
      bridge: 'BridgeAll',
      disabled: false,
      dynamic: false,
    },
  ],
  pools: [],
  dhcpServers: [],
  dhcpNetworks: [],
  nat: [],
};

const DIFF: RouterDiff = {
  bridges: [
    {
      kind: 'missing',
      key: 'BridgeNew',
      desired: { name: 'BridgeNew', disabled: false },
      actual: null,
    },
    {
      kind: 'extra-discard',
      key: 'BridgeMikrotik',
      desired: null,
      actual: { name: 'BridgeMikrotik', disabled: false },
      actualId: '*b1',
    },
    {
      kind: 'extra-unknown',
      key: 'BridgeMystery',
      desired: null,
      actual: { name: 'BridgeMystery', disabled: false },
      actualId: '*b2',
    },
  ],
  addresses: [
    {
      // Diubah: hanya `disabled` berbeda -- baris ini harus tampil dengan catatan "Diaktifkan kembali" (K6).
      kind: 'differs',
      key: '10.0.0.5/24@BridgeAll',
      desired: { address: '10.0.0.5/24', bridge: 'BridgeAll', disabled: false },
      actual: { address: '10.0.0.5/24', bridge: 'BridgeAll', disabled: true },
      actualId: '*a1',
    },
    {
      // Dinamis: harus tampil sebagai info-saja, TIDAK pernah masuk `steps` (K5a) dan bukan bagian "Akan dihapus".
      kind: 'extra-unknown',
      key: '192.168.70.9/24@BridgeNet',
      desired: null,
      actual: { address: '192.168.70.9/24', bridge: 'BridgeNet', disabled: false },
      actualId: '*a2',
    },
    {
      // Menyentuh koneksi REST aplikasi sendiri -- harus diblokir, bukan masuk "Akan diubah".
      kind: 'differs',
      key: CONNECTED_KEY,
      desired: { address: `${CONNECTED_HOST}/24`, bridge: 'BridgeAll', disabled: true },
      actual: { address: `${CONNECTED_HOST}/24`, bridge: 'BridgeAll', disabled: false },
      actualId: '*a3',
    },
  ],
  dhcpServers: [],
  dhcpNetworks: [],
  nat: [],
  orphanPools: [],
  clean: false,
};

/** Rencana RESMI (host nyata): dipakai sebagai kebenaran rujukan untuk tiap tes di bawah. */
const REAL_PLAN = buildApplyPlan(DIFF, ACTUAL, CONNECTED_HOST);

/** Nilai yang diresolusikan `bridge.routerSync.readDiff()` untuk fixture di atas. */
function okDiffResult() {
  return {
    ok: true as const,
    diff: DIFF,
    actual: ACTUAL,
    blockedBySelfConnection: REAL_PLAN.blockedBySelfConnection,
  };
}

/** Override `routerSync` siap pakai: `readDiff` mengembalikan fixture di atas. */
function okDiff() {
  return { readDiff: async () => okDiffResult() };
}

function finishedResult(patch: {
  completed: ApplyStep[];
  failedAt: ApplyStep | null;
  remaining: ApplyStep[];
  backupPath: string;
}) {
  return patch;
}

function deferredPromise<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('RouterSyncDialog: Tinjau', () => {
  test('mengelompokkan rencana dari fixture: tambah/ubah/hapus, info dinamis, dan diblokir', async () => {
    render(
      <RouterSyncDialog
        open
        onOpenChange={vi.fn()}
        bridge={createFakeBridge({ routerSync: okDiff() })}
      />,
    );
    const dialog = await screen.findByRole('dialog');

    const added = within(dialog).getByRole('list', { name: 'Akan ditambah' });
    expect(within(added).getByText(/Bridge: BridgeNew/)).toBeInTheDocument();

    const updated = within(dialog).getByRole('list', { name: 'Akan diubah' });
    expect(within(updated).getByText(/Address: 10\.0\.0\.5\/24@BridgeAll/)).toBeInTheDocument();
    expect(within(updated).getByText('Diaktifkan kembali')).toBeInTheDocument();

    const removed = within(dialog).getByRole('list', { name: 'Akan dihapus' });
    expect(within(removed).getByText(/Bridge: BridgeMikrotik/)).toBeInTheDocument();
    expect(within(removed).getByText(/Bridge: BridgeMystery/)).toBeInTheDocument();
    // Hanya baris tak dikenal (`extra-unknown`) yang diberi tanda; nama yang sudah diputuskan dibuang tidak.
    expect(within(removed).getAllByText('Tidak dikenal')).toHaveLength(1);
    const mysteryRow = within(removed)
      .getByText(/Bridge: BridgeMystery/)
      .closest('li');
    expect(mysteryRow ? within(mysteryRow).getByText('Tidak dikenal') : null).toBeInTheDocument();

    const dynamic = within(dialog).getByRole('list', { name: /Dikelola otomatis router/ });
    expect(within(dynamic).getByText(/Address: 192\.168\.70\.9\/24@BridgeNet/)).toBeInTheDocument();
    // Entri dinamis tidak boleh ikut dobel tampil di kelompok "Akan dihapus".
    expect(within(removed).queryByText(/192\.168\.70\.9/)).toBeNull();

    const blocked = within(dialog).getByRole('list', { name: /diterapkan otomatis/ });
    expect(
      within(blocked).getByText(new RegExp(CONNECTED_KEY.replace(/[.$]/g, '\\$&'))),
    ).toBeInTheDocument();
    // Baris yang diblokir tidak boleh ikut dobel tampil sebagai "Akan diubah".
    expect(
      within(updated).queryByText(new RegExp(CONNECTED_HOST.replace(/\./g, '\\.'))),
    ).toBeNull();
  });

  test('Terapkan mengirim persis langkah actionable rencana resmi (host nyata) ke backupAndApply', async () => {
    const backupAndApply = vi.fn().mockResolvedValue(
      finishedResult({
        completed: REAL_PLAN.steps,
        failedAt: null,
        remaining: [],
        backupPath: 'x.json',
      }),
    );
    render(
      <RouterSyncDialog
        open
        onOpenChange={vi.fn()}
        bridge={createFakeBridge({
          routerSync: { ...okDiff(), backupAndApply, onProgress: () => () => undefined },
        })}
      />,
    );
    const button = await screen.findByRole('button', { name: /Terapkan/ });
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(backupAndApply).toHaveBeenCalledTimes(1);
    expect(backupAndApply).toHaveBeenCalledWith(REAL_PLAN.steps);
  });

  test('tombol Terapkan satu-satunya cara lanjut: tidak ada aksi lain yang memulai penerapan', async () => {
    const backupAndApply = vi
      .fn()
      .mockResolvedValue(
        finishedResult({ completed: [], failedAt: null, remaining: [], backupPath: 'x.json' }),
      );
    render(
      <RouterSyncDialog
        open
        onOpenChange={vi.fn()}
        bridge={createFakeBridge({ routerSync: { ...okDiff(), backupAndApply } })}
      />,
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByText(/Bridge: BridgeNew/));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));
    expect(backupAndApply).not.toHaveBeenCalled();
  });

  test('selisih kosong dan tanpa blokir: Terapkan nonaktif dengan pesan "sudah sesuai"', async () => {
    const emptyDiff: RouterDiff = {
      bridges: [],
      addresses: [],
      dhcpServers: [],
      dhcpNetworks: [],
      nat: [],
      orphanPools: [],
      clean: true,
    };
    const emptyActual: RouterInventory = {
      bridges: [],
      addresses: [],
      pools: [],
      dhcpServers: [],
      dhcpNetworks: [],
      nat: [],
    };
    render(
      <RouterSyncDialog
        open
        onOpenChange={vi.fn()}
        bridge={createFakeBridge({
          routerSync: {
            readDiff: async () => ({
              ok: true as const,
              diff: emptyDiff,
              actual: emptyActual,
              blockedBySelfConnection: [],
            }),
          },
        })}
      />,
    );
    expect(await screen.findByText(/sudah sesuai/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Terapkan/ })).toBeDisabled();
  });

  test('readDiff gagal: pesan galat tampil dan Coba lagi memanggil ulang; tanpa Terapkan', async () => {
    const readDiff = vi
      .fn()
      .mockResolvedValueOnce({ ok: false as const, outcome: 'auth-failed' as const });
    render(
      <RouterSyncDialog
        open
        onOpenChange={vi.fn()}
        bridge={createFakeBridge({ routerSync: { readDiff } })}
      />,
    );
    expect(await screen.findByText(/Kredensial router ditolak/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Terapkan/ })).toBeNull();
    readDiff.mockResolvedValueOnce(okDiffResult());
    await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
    expect(readDiff).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole('button', { name: /^Terapkan/ })).toBeEnabled();
  });
});

describe('RouterSyncDialog: Berjalan', () => {
  test('status per langkah dan tak dapat ditutup (Escape diabaikan)', async () => {
    const apply = deferredPromise<{
      completed: ApplyStep[];
      failedAt: ApplyStep | null;
      remaining: ApplyStep[];
      backupPath: string;
    }>();
    let onProgressListener: ((done: ApplyStep[], remaining: ApplyStep[]) => void) | null = null;
    const onOpenChange = vi.fn();
    render(
      <RouterSyncDialog
        open
        onOpenChange={onOpenChange}
        bridge={createFakeBridge({
          routerSync: {
            ...okDiff(),
            backupAndApply: vi.fn(() => apply.promise),
            onProgress: (listener) => {
              onProgressListener = listener;
              return () => {
                onProgressListener = null;
              };
            },
          },
        })}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: /Terapkan/ }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/tidak dapat ditutup/)).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(onOpenChange).not.toHaveBeenCalled();

    expect(onProgressListener).not.toBeNull();
    act(() => {
      onProgressListener?.(REAL_PLAN.steps.slice(0, 1), REAL_PLAN.steps.slice(1));
    });
    const list = within(dialog).getByRole('list', { name: 'Status penerapan per langkah' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Selesai');
    expect(rows[1]).toHaveTextContent('Berjalan');
    expect(rows[2]).toHaveTextContent('Menunggu');
    expect(rows[3]).toHaveTextContent('Menunggu');

    apply.resolve(
      finishedResult({
        completed: REAL_PLAN.steps,
        failedAt: null,
        remaining: [],
        backupPath: 'x.json',
      }),
    );
    expect(await screen.findByText(/Penerapan selesai/)).toBeInTheDocument();
  });
});

describe('RouterSyncDialog: Selesai', () => {
  test('menampilkan ringkasan dan jalur cadangan; Tutup menyegarkan diff di latar lalu menutup', async () => {
    const failedAt = REAL_PLAN.steps[2];
    const remaining = REAL_PLAN.steps.slice(3);
    const readDiff = vi.fn().mockResolvedValue(okDiffResult());
    const onOpenChange = vi.fn();
    render(
      <RouterSyncDialog
        open
        onOpenChange={onOpenChange}
        bridge={createFakeBridge({
          routerSync: {
            readDiff,
            backupAndApply: vi.fn().mockResolvedValue(
              finishedResult({
                completed: REAL_PLAN.steps.slice(0, 2),
                failedAt: failedAt ?? null,
                remaining,
                backupPath: 'router-backups/fake/apply.json',
              }),
            ),
          },
        })}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: /Terapkan/ }));
    await screen.findByText(/Penerapan selesai/);

    expect(screen.getByText('router-backups/fake/apply.json')).toBeInTheDocument();
    const summary = screen.getByRole('list', { name: 'Hasil penerapan' });
    const summaryRows = within(summary).getAllByRole('listitem');
    expect(summaryRows[0]).toHaveTextContent('2 diterapkan');
    expect(summaryRows[1]).toHaveTextContent(/1 gagal/);
    expect(summaryRows[2]).toHaveTextContent('1 belum dikerjakan');

    expect(readDiff).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Tutup' }));
    await waitFor(() => expect(readDiff).toHaveBeenCalledTimes(2));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test('Escape pada fase Selesai menyegarkan diff di latar juga, bukan hanya tombol Tutup', async () => {
    const failedAt = REAL_PLAN.steps[2];
    const remaining = REAL_PLAN.steps.slice(3);
    const readDiff = vi.fn().mockResolvedValue(okDiffResult());
    const onOpenChange = vi.fn();
    render(
      <RouterSyncDialog
        open
        onOpenChange={onOpenChange}
        bridge={createFakeBridge({
          routerSync: {
            readDiff,
            backupAndApply: vi.fn().mockResolvedValue(
              finishedResult({
                completed: REAL_PLAN.steps.slice(0, 2),
                failedAt: failedAt ?? null,
                remaining,
                backupPath: 'router-backups/fake/apply.json',
              }),
            ),
          },
        })}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: /Terapkan/ }));
    await screen.findByText(/Penerapan selesai/);

    expect(readDiff).toHaveBeenCalledTimes(1);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(readDiff).toHaveBeenCalledTimes(2));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test('backupAndApply menolak (ditolak proses utama): fase selesai dengan pesan galat, tetap dapat ditutup', async () => {
    const onOpenChange = vi.fn();
    render(
      <RouterSyncDialog
        open
        onOpenChange={onOpenChange}
        bridge={createFakeBridge({
          routerSync: {
            ...okDiff(),
            backupAndApply: vi.fn().mockRejectedValue(new Error('inject sedang berjalan')),
          },
        })}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: /Terapkan/ }));
    expect(await screen.findByText(/inject sedang berjalan/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Tutup' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('RouterSyncDialog: jembatan lama', () => {
  test('jembatan di bawah v18: pesan perbarui aplikasi, tanpa memanggil readDiff', async () => {
    const readDiff = vi.fn().mockResolvedValue(okDiffResult());
    render(
      <RouterSyncDialog
        open
        onOpenChange={vi.fn()}
        bridge={createFakeBridge({
          version: ROUTER_SYNC_BRIDGE_VERSION - 1,
          routerSync: { readDiff },
        })}
      />,
    );
    expect(await screen.findByText(/[Pp]erbarui aplikasi desktop/)).toBeInTheDocument();
    expect(readDiff).not.toHaveBeenCalled();
  });
});
