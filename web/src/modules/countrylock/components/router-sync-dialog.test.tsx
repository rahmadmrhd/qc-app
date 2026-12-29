// Tes `RouterSyncDialog` (langkah 3, terapkan selisih router jump): tiga fase Tinjau/Berjalan/Selesai. Fixture
// dibangun dari `buildApplyPlan` NYATA (dengan `connectedHost` sungguhan) agar `backupAndApply` yang diamati di sini
// dapat dibandingkan langsung dengan rencana resmi -- bukan hanya menduga kebenaran resep "bangun dengan host kosong
// lalu kurangi `blockedBySelfConnection`" yang dipakai komponen.

import { ROUTER_SYNC_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import type { ApplyFailure, ApplyStep, RouterDiff, RouterInventory } from '@countrylock/router';
import { buildApplyPlan } from '@countrylock/router';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { createFakeBridge } from '../fake-bridge';
import { RouterSyncDialog } from './router-sync-dialog';

const CONNECTED_HOST = '192.168.88.1';
const CONNECTED_KEY = `${CONNECTED_HOST}/24@BridgeAll`;

/** Escape penuh karakter spesial regex (sama dengan `escapeRegExp` di `server/src/modules/backup/verify.ts`). */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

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
  /** Perbaikan final #1 (K-final): rincian kegagalan opsional, lihat `failureDetailMessage` di komponen. */
  failure?: ApplyFailure;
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
    expect(within(blocked).getByText(new RegExp(escapeRegExp(CONNECTED_KEY)))).toBeInTheDocument();
    // Baris yang diblokir tidak boleh ikut dobel tampil sebagai "Akan diubah".
    expect(within(updated).queryByText(new RegExp(escapeRegExp(CONNECTED_HOST)))).toBeNull();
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
    expect(backupAndApply).toHaveBeenCalledWith(REAL_PLAN.steps, undefined);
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
    // Perbaikan final #5a: pesan menyebut KEENAM jenis objek yang dilacak (bridge, address, dhcpServer,
    // dhcpNetwork, pool, nat) -- bukan klaim umum "seluruh router", yang bisa punya pengaturan lain di luar
    // cakupan fitur ini (DNS, NTP, routing, dst.).
    const message = await screen.findByText(/sudah sesuai/);
    expect(message).toHaveTextContent(/Bridge.*Address.*DHCP Server.*DHCP Network.*NAT.*Pool/);
    expect(screen.getByRole('button', { name: /Terapkan/ })).toBeDisabled();
  });

  // Perbaikan final #5c: SEBELUMNYA `fetchDiff`'s `.catch` MEMBUANG `error` sama sekali dan selalu menampilkan
  // teks generik -- operator tak pernah tahu KENAPA pembacaan diff gagal (mis. gerbang K12/K13 yang melempar
  // pesan jelas dari proses utama). Di sini `readDiff()` SENDIRI menolak (bukan `resolve({ok:false,...})`).
  test('readDiff MENOLAK (bukan {ok:false}): pesan galat ASLI tampil, bukan teks generik', async () => {
    const readDiff = vi.fn().mockRejectedValueOnce(new Error('Tunggu sampai inject selesai dulu'));
    render(
      <RouterSyncDialog
        open
        onOpenChange={vi.fn()}
        bridge={createFakeBridge({ routerSync: { readDiff } })}
      />,
    );
    expect(await screen.findByText('Tunggu sampai inject selesai dulu')).toBeInTheDocument();
    expect(screen.queryByText(/Gagal membaca selisih router\. Coba lagi\./)).toBeNull();
  });

  // Perbaikan final #6: galat IPC Electron NYATA datang berawalan "Error invoking remote method '...': Error:
  // <pesan>" (pola sama dengan `use-draft-rows.ts`/`use-multi.ts`) -- awalan itu harus DIBUANG, bukan ditampilkan
  // mentah ke operator.
  test('readDiff menolak dengan awalan Electron "Error invoking remote method": awalan dibuang, hanya pesan asli tampil', async () => {
    const readDiff = vi
      .fn()
      .mockRejectedValueOnce(
        new Error(
          "Error invoking remote method 'qc:router-sync:read-diff': Error: Bundel Country Lock sudah berganti. Hitung ulang selisih router dulu.",
        ),
      );
    render(
      <RouterSyncDialog
        open
        onOpenChange={vi.fn()}
        bridge={createFakeBridge({ routerSync: { readDiff } })}
      />,
    );
    expect(
      await screen.findByText(
        'Bundel Country Lock sudah berganti. Hitung ulang selisih router dulu.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Error invoking remote method/)).toBeNull();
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
    const apply_ = await screen.findByRole('button', { name: /Terapkan/ });
    // Tinjau = keputusan yang belum diambil: tetap menahan penutupan aplikasi.
    expect(screen.getByRole('dialog')).not.toHaveAttribute('data-close-safe');
    await userEvent.click(apply_);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('data-close-safe');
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
    expect(screen.getByRole('dialog')).toHaveAttribute('data-close-safe');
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
    // Gagal sebagian: galat dan lokasi cadangan tak boleh hilang oleh penutupan otomatis.
    expect(screen.getByRole('dialog')).not.toHaveAttribute('data-close-safe');
    await userEvent.click(screen.getByRole('button', { name: 'Tutup' }));
    await waitFor(() => expect(readDiff).toHaveBeenCalledTimes(2));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  // I1 (perbaikan final putaran whole-branch, review akhir): proses utama menulis ULANG penanda `qc-state`
  // SENDIRI tepat setelah `applyPlan` sukses TOTAL (lihat `writeMarker` di `ipc.ts`) -- tanpa ini, kartu router
  // baru mencerminkannya pada pemeriksaan berkala berikutnya (<= 60 detik). "Tutup" harus memicu `router.check()`
  // SEGERA, bukan hanya menyegarkan diff langkah 2.
  test('I1: penerapan sukses TOTAL (tanpa failedAt) memicu router.check() saat Tutup, SEBELUM itu belum dipanggil', async () => {
    const backupAndApply = vi.fn().mockResolvedValue(
      finishedResult({
        completed: REAL_PLAN.steps,
        failedAt: null,
        remaining: [],
        backupPath: 'x.json',
      }),
    );
    const bridge = createFakeBridge({ routerSync: { ...okDiff(), backupAndApply } });
    const onOpenChange = vi.fn();
    render(<RouterSyncDialog open onOpenChange={onOpenChange} bridge={bridge} />);
    await userEvent.click(await screen.findByRole('button', { name: /Terapkan/ }));
    await screen.findByText(/Penerapan selesai/);
    expect(bridge.routerCalls.check).toBe(0); // belum dipicu SEBELUM "Tutup" diklik

    await userEvent.click(screen.getByRole('button', { name: 'Tutup' }));
    await waitFor(() => expect(bridge.routerCalls.check).toBe(1));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    // S-1/I-2 (re-review putaran 2): I1 TIDAK boleh menyertakan niat manual -- SEBELUMNYA (bug yang
    // diperbaiki putaran ini) kanal `routerCheck` melewati backoff untuk SETIAP panggilan termasuk ini, jadi
    // apply manual yang gagal berulang (mis. kredensial masih salah di tengah jalan) memicu rotasi tambahan
    // tiap kali dialog ditutup.
    expect(bridge.routerCheckManual).toEqual([false]);
  });

  test('penerapan yang melempar galat tidak ditandai aman ditutup', async () => {
    const backupAndApply = vi.fn().mockRejectedValue(new Error('putus'));
    const bridge = createFakeBridge({ routerSync: { ...okDiff(), backupAndApply } });
    render(<RouterSyncDialog open onOpenChange={vi.fn()} bridge={bridge} />);
    await userEvent.click(await screen.findByRole('button', { name: /Terapkan/ }));
    await screen.findByText(/putus/);
    expect(screen.getByRole('dialog')).not.toHaveAttribute('data-close-safe');
  });

  test('I1: penerapan SEBAGIAN gagal (ada failedAt) TIDAK memicu router.check()', async () => {
    const failedAt = REAL_PLAN.steps[2];
    const remaining = REAL_PLAN.steps.slice(3);
    const backupAndApply = vi.fn().mockResolvedValue(
      finishedResult({
        completed: REAL_PLAN.steps.slice(0, 2),
        failedAt: failedAt ?? null,
        remaining,
        backupPath: 'x.json',
      }),
    );
    const bridge = createFakeBridge({ routerSync: { ...okDiff(), backupAndApply } });
    const onOpenChange = vi.fn();
    render(<RouterSyncDialog open onOpenChange={onOpenChange} bridge={bridge} />);
    await userEvent.click(await screen.findByRole('button', { name: /Terapkan/ }));
    await screen.findByText(/Penerapan selesai/);

    await userEvent.click(screen.getByRole('button', { name: 'Tutup' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(bridge.routerCalls.check).toBe(0);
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

  // Perbaikan final #1 (K-final): dua `reason` yang BERBEDA harus menghasilkan TEKS BERBEDA di fase Selesai --
  // sebelumnya `applyPlan` membuang `reason`/`routerDetail` sama sekali, jadi SEMUA kegagalan tampil sebagai
  // "1 gagal" generik tanpa rincian, tak dapat dibedakan satu sama lain.
  test('failure.reason "changed-since-review" tampil dengan teks SAMA PERSIS dengan G3 (spek §8)', async () => {
    const failedAt = REAL_PLAN.steps[2];
    const remaining = REAL_PLAN.steps.slice(3);
    render(
      <RouterSyncDialog
        open
        onOpenChange={vi.fn()}
        bridge={createFakeBridge({
          routerSync: {
            ...okDiff(),
            backupAndApply: vi.fn().mockResolvedValue(
              finishedResult({
                completed: REAL_PLAN.steps.slice(0, 2),
                failedAt: failedAt ?? null,
                remaining,
                backupPath: 'router-backups/fake/apply.json',
                failure: { outcome: 'bad-response', reason: 'changed-since-review' },
              }),
            ),
          },
        })}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: /Terapkan/ }));
    await screen.findByText(/Penerapan selesai/);
    // Teks G3 persis (spek §8), sentence case: "Berubah sejak ditinjau, hitung ulang diff."
    expect(screen.getByText(/^Berubah sejak ditinjau, hitung ulang diff\.$/)).toBeInTheDocument();
  });

  test('failure.reason "pool-in-use" tampil dengan teks yang BERBEDA dari "changed-since-review"', async () => {
    const failedAt = REAL_PLAN.steps[2];
    const remaining = REAL_PLAN.steps.slice(3);
    render(
      <RouterSyncDialog
        open
        onOpenChange={vi.fn()}
        bridge={createFakeBridge({
          routerSync: {
            ...okDiff(),
            backupAndApply: vi.fn().mockResolvedValue(
              finishedResult({
                completed: REAL_PLAN.steps.slice(0, 2),
                failedAt: failedAt ?? null,
                remaining,
                backupPath: 'router-backups/fake/apply.json',
                failure: { outcome: 'bad-response', reason: 'pool-in-use' },
              }),
            ),
          },
        })}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: /Terapkan/ }));
    await screen.findByText(/Penerapan selesai/);
    expect(screen.getByText(/masih dipakai DHCP Server lain/)).toBeInTheDocument();
    // BUKAN teks "changed-since-review" -- dua reason yang berbeda tak boleh tercampur jadi satu pesan generik.
    expect(screen.queryByText(/Berubah sejak ditinjau/)).toBeNull();
  });

  // Perbaikan re-review fix wave 2026-12-12: router yang SUNGGUH menjawab dengan `routerDetail` (status tak
  // terduga dari `failUnexpectedStatus`) sudah EKSPLISIT menolak -- bukan kegagalan ambigu (tulisan ini TIDAK
  // "mungkin sudah diterapkan") dan bukan kegagalan tanpa penjelasan yang perlu dugaan generik `PROBE_MESSAGE`.
  // Tes ini sebelumnya menegaskan perilaku yang SALAH (menuntut catatan ambigu MUNCUL bersama `routerDetail`
  // untuk outcome `unavailable`, yang kontradiktif karena router sudah bilang sendiri apa yang terjadi) --
  // dikoreksi untuk menegaskan catatan itu TIDAK tampil saat `routerDetail` ada.
  test('kegagalan TANPA reason, DENGAN routerDetail, outcome "unavailable" (5xx): tampilkan HANYA jawaban router, TANPA catatan ambigu', async () => {
    const failedAt = REAL_PLAN.steps[2];
    const remaining = REAL_PLAN.steps.slice(3);
    render(
      <RouterSyncDialog
        open
        onOpenChange={vi.fn()}
        bridge={createFakeBridge({
          routerSync: {
            ...okDiff(),
            backupAndApply: vi.fn().mockResolvedValue(
              finishedResult({
                completed: REAL_PLAN.steps.slice(0, 2),
                failedAt: failedAt ?? null,
                remaining,
                backupPath: 'router-backups/fake/apply.json',
                failure: { outcome: 'unavailable', routerDetail: 'Internal Server Error' },
              }),
            ),
          },
        })}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: /Terapkan/ }));
    await screen.findByText(/Penerapan selesai/);
    expect(screen.getByText(/Router menjawab: "Internal Server Error"/)).toBeInTheDocument();
    // TIDAK ada catatan ambigu "mungkin sudah diterapkan"/"tidak selalu berarti": router sudah menjawab EKSPLISIT.
    expect(screen.queryByText(/mungkin sudah diterapkan|tidak selalu berarti/)).toBeNull();
  });

  // Arah kedua dari perbaikan yang sama: outcome "bad-response" (4xx) + `routerDetail` juga tak boleh menampilkan
  // teks dugaan `PROBE_MESSAGE["bad-response"]` ("mungkin RouterOS 6 atau perangkat lain") MAUPUN catatan ambigu --
  // router sudah menjawab dengan teks penolakan spesifiknya sendiri, jadi menebak sebab lain di atasnya menyesatkan.
  test('kegagalan TANPA reason, DENGAN routerDetail, outcome "bad-response" (4xx): tampilkan HANYA jawaban router, TANPA dugaan RouterOS 6 dan TANPA catatan ambigu', async () => {
    const failedAt = REAL_PLAN.steps[2];
    const remaining = REAL_PLAN.steps.slice(3);
    render(
      <RouterSyncDialog
        open
        onOpenChange={vi.fn()}
        bridge={createFakeBridge({
          routerSync: {
            ...okDiff(),
            backupAndApply: vi.fn().mockResolvedValue(
              finishedResult({
                completed: REAL_PLAN.steps.slice(0, 2),
                failedAt: failedAt ?? null,
                remaining,
                backupPath: 'router-backups/fake/apply.json',
                failure: { outcome: 'bad-response', routerDetail: 'no such item' },
              }),
            ),
          },
        })}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: /Terapkan/ }));
    await screen.findByText(/Penerapan selesai/);
    expect(screen.getByText(/Router menjawab: "no such item"/)).toBeInTheDocument();
    // TIDAK ada teks dugaan "mungkin RouterOS 6 atau perangkat lain" (PROBE_MESSAGE["bad-response"]).
    expect(screen.queryByText(/RouterOS 6/)).toBeNull();
    // TIDAK ada catatan ambigu "mungkin sudah diterapkan"/"tidak selalu berarti".
    expect(screen.queryByText(/mungkin sudah diterapkan|tidak selalu berarti/)).toBeNull();
  });

  // Perbaikan final #1: `routerDetail` adalah teks MENTAH TAK TEPERCAYA dari router -- harus dibersihkan
  // `sanitizeMndpText` (karakter kontrol/pengatur arah dibuang, dipotong 100 code point) sebelum ditampilkan,
  // sama seperti teks router tak tepercaya lain di aplikasi ini (MNDP).
  test('routerDetail berisi karakter pengatur arah (U+202E) dan lebih dari 100 karakter: DIBUANG dan DIPOTONG sebelum tampil', async () => {
    const failedAt = REAL_PLAN.steps[2];
    const remaining = REAL_PLAN.steps.slice(3);
    const dirtyDetail = `‮awal-${'x'.repeat(150)}-akhir`;
    render(
      <RouterSyncDialog
        open
        onOpenChange={vi.fn()}
        bridge={createFakeBridge({
          routerSync: {
            ...okDiff(),
            backupAndApply: vi.fn().mockResolvedValue(
              finishedResult({
                completed: REAL_PLAN.steps.slice(0, 2),
                failedAt: failedAt ?? null,
                remaining,
                backupPath: 'router-backups/fake/apply.json',
                failure: { outcome: 'unavailable', routerDetail: dirtyDetail },
              }),
            ),
          },
        })}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: /Terapkan/ }));
    await screen.findByText(/Penerapan selesai/);
    // Paragraf gabungan memuat teks `PROBE_MESSAGE` + routerDetail terkutip + catatan "mungkin sudah diterapkan"
    // (lihat `failureDetailMessage`), jadi panjang SELURUH paragraf bukan ukuran yang tepat -- ambil HANYA isi
    // kutipan `Router menjawab: "..."` yang sungguh berasal dari `sanitizeMndpText(routerDetail)`.
    const shown = screen.getByText(/Router menjawab:/).textContent ?? '';
    const quoted = /Router menjawab: "([^"]*)"/.exec(shown)?.[1] ?? '';
    // Karakter pengatur arah DIBUANG (tak muncul sama sekali) dan teks DIPOTONG ke `TEXT_LIMIT` (100 code point,
    // `countrylock/src/router/mndp.ts`) -- `toBeLessThan(dirtyDetail.length)` saja lolos hanya dengan membuang
    // SATU karakter (U+202E) tanpa memotong apa pun, jadi dites langsung ke batasnya: ekor "-akhir" (jauh di
    // luar 100 code point pertama) wajib ikut terpotong, bukan hanya karakter pengatur arahnya.
    expect(shown).not.toContain('‮');
    expect(quoted.length).toBeLessThanOrEqual(100);
    expect(quoted).toContain('awal-');
    expect(quoted).not.toContain('-akhir');
  });

  // Perbaikan final #5b: "Coba lagi" HANYA tampil saat fase Selesai menunjukkan kegagalan, dan menghitung ULANG
  // diff (G5) -- bukan melanjutkan rencana lama yang mungkin sudah basi.
  test('"Coba lagi" tampil hanya saat ada kegagalan, menghitung ulang diff dan kembali ke Tinjau', async () => {
    const failedAt = REAL_PLAN.steps[2];
    const remaining = REAL_PLAN.steps.slice(3);
    const readDiff = vi.fn().mockResolvedValue(okDiffResult());
    render(
      <RouterSyncDialog
        open
        onOpenChange={vi.fn()}
        bridge={createFakeBridge({
          routerSync: {
            readDiff,
            backupAndApply: vi.fn().mockResolvedValue(
              finishedResult({
                completed: REAL_PLAN.steps.slice(0, 2),
                failedAt: failedAt ?? null,
                remaining,
                backupPath: 'router-backups/fake/apply.json',
                failure: { outcome: 'bad-response', reason: 'changed-since-review' },
              }),
            ),
          },
        })}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: /Terapkan/ }));
    await screen.findByText(/Penerapan selesai/);
    expect(readDiff).toHaveBeenCalledTimes(1);

    const retryButton = screen.getByRole('button', { name: 'Coba lagi' });
    await userEvent.click(retryButton);
    // Kembali ke fase Tinjau (bukan menutup dialog) dengan diff BARU, bukan melanjutkan rencana lama (G5).
    await waitFor(() => expect(readDiff).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('button', { name: /^Terapkan/ })).toBeInTheDocument();
  });

  test('"Coba lagi" TIDAK tampil saat seluruh rencana sukses (tanpa kegagalan)', async () => {
    render(
      <RouterSyncDialog
        open
        onOpenChange={vi.fn()}
        bridge={createFakeBridge({
          routerSync: {
            ...okDiff(),
            backupAndApply: vi.fn().mockResolvedValue(
              finishedResult({
                completed: REAL_PLAN.steps,
                failedAt: null,
                remaining: [],
                backupPath: 'x.json',
              }),
            ),
          },
        })}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: /Terapkan/ }));
    await screen.findByText(/Penerapan selesai/);
    expect(screen.queryByRole('button', { name: 'Coba lagi' })).toBeNull();
  });

  test('backupAndApply menolak (ditolak proses utama): fase selesai dengan pesan galat, tetap dapat ditutup', async () => {
    const onOpenChange = vi.fn();
    const bridge = createFakeBridge({
      routerSync: {
        ...okDiff(),
        backupAndApply: vi.fn().mockRejectedValue(new Error('inject sedang berjalan')),
      },
    });
    render(<RouterSyncDialog open onOpenChange={onOpenChange} bridge={bridge} />);
    await userEvent.click(await screen.findByRole('button', { name: /Terapkan/ }));
    expect(await screen.findByText(/inject sedang berjalan/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Tutup' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    // I1 (perbaikan final putaran whole-branch, review akhir): `phase.result` tetap `null` pada jalur galat
    // (bukan "sukses tanpa failedAt") -- tak boleh memicu `router.check()`.
    expect(bridge.routerCalls.check).toBe(0);
  });

  // Perbaikan final #6: awalan Electron juga dibuang pada catch `backupAndApply` (pola sama dengan `fetchDiff`).
  test('backupAndApply menolak dengan awalan Electron: awalan dibuang, hanya pesan asli tampil', async () => {
    render(
      <RouterSyncDialog
        open
        onOpenChange={vi.fn()}
        bridge={createFakeBridge({
          routerSync: {
            ...okDiff(),
            backupAndApply: vi
              .fn()
              .mockRejectedValue(
                new Error(
                  "Error invoking remote method 'qc:router-sync:backup-and-apply': Error: Tunggu sampai inject selesai sebelum menerapkan perubahan router jump",
                ),
              ),
          },
        })}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: /Terapkan/ }));
    expect(
      await screen.findByText(
        'Tunggu sampai inject selesai sebelum menerapkan perubahan router jump',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Error invoking remote method/)).toBeNull();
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

describe('RouterSyncDialog: berkas /temp (jembatan v22)', () => {
  const FILES = {
    send: [{ path: 'fw/a.bin', sha256: 'a'.repeat(64), size: 2048, replaces: 10 }],
    remove: ['lama.bin'],
    clean: false,
  };
  const CLEAN: RouterDiff = {
    bridges: [],
    addresses: [],
    dhcpServers: [],
    dhcpNetworks: [],
    nat: [],
    orphanPools: [],
    clean: true,
  };
  const read = async () => ({
    ok: true as const,
    diff: CLEAN,
    actual: ACTUAL,
    blockedBySelfConnection: [],
    files: FILES,
  });

  test('hanya berkas yang berbeda tetap dapat diterapkan dan rencananya dikirim apa adanya', async () => {
    const backupAndApply = vi.fn(async () => ({
      completed: [],
      failedAt: null,
      remaining: [],
      files: { ok: true as const, sent: 1, removed: 1 },
      backupPath: 'x.json',
    }));
    const bridge = createFakeBridge({ routerSync: { readDiff: read, backupAndApply } });
    render(<RouterSyncDialog open onOpenChange={() => undefined} bridge={bridge} />);
    expect(await screen.findByRole('region', { name: 'Berkas akan dikirim' })).toHaveTextContent(
      'menimpa yang ada di router',
    );
    expect(screen.getByRole('region', { name: 'Berkas akan dihapus' })).toHaveTextContent(
      'lama.bin',
    );
    await userEvent.click(screen.getByRole('button', { name: /^Terapkan \(2 berkas/ }));
    expect(await screen.findByText(/berkas dikirim/)).toBeInTheDocument();
    expect(backupAndApply).toHaveBeenCalledWith([], FILES);
    expect(screen.queryByRole('button', { name: 'Coba lagi' })).not.toBeInTheDocument();
  });

  test('kiriman gagal: alasan tampil dan dapat dicoba lagi', async () => {
    const bridge = createFakeBridge({
      routerSync: {
        readDiff: read,
        backupAndApply: async () => ({
          completed: [],
          failedAt: null,
          remaining: [],
          files: { ok: false, sent: 0, removed: 0, reason: 'no-space', path: null },
          backupPath: 'x.json',
        }),
      },
    });
    render(<RouterSyncDialog open onOpenChange={() => undefined} bridge={bridge} />);
    await userEvent.click(await screen.findByRole('button', { name: /^Terapkan \(2 berkas/ }));
    expect(await screen.findByText('Ruang penyimpanan router tidak cukup.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Coba lagi' })).toBeInTheDocument();
  });
});
