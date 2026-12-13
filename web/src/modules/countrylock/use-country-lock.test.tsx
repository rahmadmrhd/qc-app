import type {
  DeviceRequest,
  InjectResult,
  QcBridge,
  RouterStatus,
} from '@countrylock/bridge-contract';
import { bundleBlockerOf } from '@countrylock/bundle-hold';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import {
  createFakeBridge,
  createFakeBundleStatus,
  createFakeNetworkStatus,
  FAKE_BRAND_PASSWORD,
  FAKE_MIKROTIK_BRAND_ID,
  type FakeOverrides,
} from './fake-bridge';
import { blockerOf, useCountryLock } from './use-country-lock';
import type { DraftRows } from './use-draft-rows';
import { useDraftRows } from './use-draft-rows';

function useLock(bridge: QcBridge) {
  const draft = useDraftRows(bridge);
  return useCountryLock(bridge, draft);
}

/** Draft minimal, tidak memblokir apa pun (`draftBlockerOf` mengembalikan `null`). */
const draftOk: DraftRows = {
  status: 'ready',
  error: null,
  rows: [],
  saveFailed: false,
  isFull: false,
  isRegistered: () => false,
  replace: () => undefined,
  addInjected: async () => 'added',
  needsRecheck: new Set(),
  markNeedsRecheck: () => undefined,
};

/** `BundleStatus` yang tidak memblokir (`bundleBlockerOf` mengembalikan `null`): bundel sudah siap, tidak sedang sinkron. */
const bundleStatusReady = createFakeBundleStatus();

/** `RouterStatus` minimal dengan `marker` tertentu (Step 5 Task 4); field lain diisi nilai valid sekadarnya. */
function routerStatusWith(marker: NonNullable<RouterStatus['router']>['marker']): RouterStatus {
  return {
    verdict: { kind: 'ok', message: '' },
    router: {
      version: '7.16',
      board: 'hAP ac2',
      identity: 'MikroTik',
      marker,
      deviceModeKnown: true,
      flagged: false,
    },
    found: [],
    checkedAt: Date.now(),
    busy: false,
    paused: false,
  };
}

describe('blockerOf (gerbang inject router, langkah 4)', () => {
  const downloading = createFakeBundleStatus({ state: 'syncing', phase: 'download' });

  test('router out-of-sync TIDAK menimpa alasan bundel yang sedang diunduh (bundel tetap menang)', () => {
    const reason = blockerOf(draftOk, downloading, null, routerStatusWith('out-of-sync'));
    expect(reason).toBe(bundleBlockerOf(downloading));
    expect(reason).not.toBeNull();
  });

  test('bundel dan jaringan siap, draft ok, router out-of-sync -> pesan G4', () => {
    const reason = blockerOf(draftOk, bundleStatusReady, null, routerStatusWith('out-of-sync'));
    expect(reason).toBe('Router belum sinkron dengan konfigurasi terbaru');
  });

  test('router "none" (belum pernah ditandai) dan "unreadable" juga memblokir (G4/A2)', () => {
    expect(blockerOf(draftOk, bundleStatusReady, null, routerStatusWith('none'))).toBe(
      'Router belum sinkron dengan konfigurasi terbaru',
    );
    expect(blockerOf(draftOk, bundleStatusReady, null, routerStatusWith('unreadable'))).toBe(
      'Router belum sinkron dengan konfigurasi terbaru',
    );
  });

  test('router in-sync -> tidak diblokir karenanya (hasil akhir mengikuti draft seperti sebelumnya)', () => {
    const reason = blockerOf(draftOk, bundleStatusReady, null, routerStatusWith('in-sync'));
    expect(reason).toBeNull();
  });

  test('router belum diketahui (null, mis. belum ada bundel sama sekali) -> tidak diblokir karena router', () => {
    const reason = blockerOf(draftOk, bundleStatusReady, null, null);
    expect(reason).toBeNull();
  });

  test('router.router null (probe gagal auth-failed, mis.) -> tidak diblokir karena gerbang G4 (bukan keadaan sinkron)', () => {
    const notReady: RouterStatus = {
      verdict: { kind: 'auth-failed', message: 'Sandi ditolak' },
      router: null,
      found: [],
      checkedAt: Date.now(),
      busy: false,
      paused: false,
    };
    expect(blockerOf(draftOk, bundleStatusReady, null, notReady)).toBeNull();
  });

  test('router out-of-sync TIDAK menimpa alasan jaringan ditahan (jaringan tetap menang, seperti bundel)', () => {
    const network = createFakeNetworkStatus({ held: 'Jaringan belum siap' });
    const reason = blockerOf(draftOk, bundleStatusReady, network, routerStatusWith('out-of-sync'));
    expect(reason).toBe('Jaringan belum siap');
  });

  test('router out-of-sync MENANG atas alasan draft (router/jaringan mendahului draft)', () => {
    const draftFull: DraftRows = { ...draftOk, isFull: true };
    const reason = blockerOf(draftFull, bundleStatusReady, null, routerStatusWith('out-of-sync'));
    expect(reason).toBe('Router belum sinkron dengan konfigurasi terbaru');
  });
});

async function readyToInject(overrides: FakeOverrides) {
  const bridge = createFakeBridge(overrides);
  const hook = renderHook(() => useLock(bridge));
  await waitFor(() => expect(hook.result.current.bundle).not.toBeNull());
  act(() => hook.result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
  await waitFor(() => expect(hook.result.current.state.serial).toBe('ABC123'));
  return { bridge, ...hook };
}

async function injectOnce(result: { current: ReturnType<typeof useLock> }) {
  act(() => result.current.actions.inject());
  await waitFor(() => expect(result.current.lastResult).not.toBeNull());
}

test('lastResult kosong sebelum ada inject', async () => {
  const { result } = await readyToInject({});
  expect(result.current.lastResult).toBeNull();
});

test('inject sukses mengisi lastResult berstatus success dengan waktu dan pesan', async () => {
  const before = Date.now();
  const { result } = await readyToInject({});
  await injectOnce(result);
  const last = result.current.lastResult;
  expect(last?.outcome).toBe('success');
  expect(last?.at).toBeGreaterThanOrEqual(before);
  expect(typeof last?.message).toBe('string');
});

test('inject gagal mengisi lastResult berstatus failed dengan pesan galat', async () => {
  const failure: InjectResult = {
    ok: false,
    stage: 'failed',
    message: 'Perangkat tidak menjawab dalam batas waktu',
  };
  const { result } = await readyToInject({ inject: { run: async () => failure } });
  await injectOnce(result);
  expect(result.current.lastResult).toMatchObject({
    outcome: 'failed',
    message: failure.message,
  });
  expect(result.current.lastResult?.at).toBeGreaterThan(0);
});

test('inject dibatalkan mengisi lastResult berstatus cancelled', async () => {
  const { result } = await readyToInject({
    inject: {
      run: async () => ({ ok: false, stage: 'cancelled', message: 'Inject dibatalkan' }),
    },
  });
  await injectOnce(result);
  expect(result.current.lastResult).toMatchObject({
    outcome: 'cancelled',
    message: 'Inject dibatalkan',
  });
});

test('kredensial ditolak tetap tercatat sebagai gagal', async () => {
  const { result } = await readyToInject({
    inject: {
      run: async () => ({ ok: false, stage: 'failed', message: 'Permission denied (password)' }),
    },
  });
  await injectOnce(result);
  expect(result.current.lastResult?.outcome).toBe('failed');
});

test('pesan lastResult tidak memuat kata sandi (disamarkan)', async () => {
  const { result } = await readyToInject({
    inject: {
      run: async () => ({
        ok: false,
        stage: 'failed',
        message: `Gagal masuk dengan sandi ${FAKE_BRAND_PASSWORD}`,
      }),
    },
  });
  await injectOnce(result);
  expect(result.current.lastResult?.outcome).toBe('failed');
  expect(result.current.lastResult?.message).not.toContain(FAKE_BRAND_PASSWORD);
});

test('hasil inject berikutnya menggantikan yang lama', async () => {
  const results: InjectResult[] = [
    { ok: false, stage: 'failed', message: 'Pertama gagal' },
    { ok: true, stage: 'completed', message: 'Selesai.' },
  ];
  const { result } = await readyToInject({
    inject: { run: async () => results.shift() ?? { ok: true, stage: 'completed', message: '' } },
  });
  await injectOnce(result);
  expect(result.current.lastResult?.outcome).toBe('failed');
  await waitFor(() => expect(result.current.state.injecting).toBe(false));
  act(() => result.current.actions.closeProgress());
  act(() => result.current.actions.inject());
  await waitFor(() => expect(result.current.lastResult?.outcome).toBe('success'));
});

test('lastResult menyimpan salinan info perangkat saat inject dimulai, tetap ada setelah info dibersihkan', async () => {
  const { result } = await readyToInject({
    device: {
      readInfo: async () => ({
        ok: true as const,
        info: { model: 'RB-9', serial: 'ABC123', country: 'id' },
      }),
    },
  });
  await waitFor(() => expect(result.current.info?.model).toBe('RB-9'));
  await injectOnce(result);
  expect(result.current.lastResult?.device).toEqual({
    model: 'RB-9',
    serial: 'ABC123',
    country: 'id',
    address: '192.168.1.20',
  });
  // Hook membersihkan `info` setelah sukses; salinannya tetap.
  await waitFor(() => expect(result.current.state.injecting).toBe(false));
  expect(result.current.lastResult?.device?.model).toBe('RB-9');
});

describe('Task 13: antrean kredensial untuk mode Tunggal', () => {
  test('readInfo dipanggil tanpa username/password saat bridge punya kolam kredensial (credentialQueue.supported)', async () => {
    const requests: DeviceRequest[] = [];
    await readyToInject({
      device: {
        readInfo: async (req) => {
          requests.push(req);
          return {
            ok: true as const,
            info: { model: 'RB941', serial: 'ABC123', country: 'indonesia' },
          };
        },
      },
    });
    expect(requests.length).toBeGreaterThan(0);
    for (const req of requests) {
      expect(req).not.toHaveProperty('username');
      expect(req).not.toHaveProperty('password');
    }
  });

  test('PERMISSION_DENIED dengan kolam kredensial menandai credentialsExhausted tanpa membuka dialog kredensial lama', async () => {
    const bridge = createFakeBridge({
      device: {
        readInfo: async () => ({ ok: false as const, error: 'PERMISSION_DENIED' as const }),
      },
    });
    const hook = renderHook(() => useLock(bridge));
    await waitFor(() => expect(hook.result.current.bundle).not.toBeNull());
    act(() => hook.result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    await waitFor(() => expect(hook.result.current.credentialsExhausted).toBe(true));
    expect(hook.result.current.credentialPrompt).toBeNull();
    expect(hook.result.current.state.serial).toBe('');
  });

  test('menambah kredensial setelah habis memicu percobaan ulang readInfo yang berhasil', async () => {
    let shouldFail = true;
    const bridge = createFakeBridge({
      device: {
        readInfo: async () =>
          shouldFail
            ? { ok: false as const, error: 'PERMISSION_DENIED' as const }
            : {
                ok: true as const,
                info: { model: 'RB941', serial: 'ABC123', country: 'indonesia' },
              },
      },
    });
    const hook = renderHook(() => useLock(bridge));
    await waitFor(() => expect(hook.result.current.bundle).not.toBeNull());
    act(() => hook.result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    await waitFor(() => expect(hook.result.current.credentialsExhausted).toBe(true));
    shouldFail = false;
    await act(async () => {
      await hook.result.current.credentialQueue.add({ username: 'op', password: 'Sandi1' });
    });
    await waitFor(() => expect(hook.result.current.credentialsExhausted).toBe(false));
    await waitFor(() => expect(hook.result.current.state.serial).toBe('ABC123'));
  });
});

describe('Task 9: SN-lebih-awal (butir 64)', () => {
  function useLockWithDraft(bridge: QcBridge) {
    const draft = useDraftRows(bridge);
    const lock = useCountryLock(bridge, draft);
    return { lock, draft };
  }

  async function readyWithDraft(overrides: FakeOverrides) {
    const bridge = createFakeBridge(overrides);
    const hook = renderHook(() => useLockWithDraft(bridge));
    await waitFor(() => expect(hook.result.current.lock.bundle).not.toBeNull());
    act(() => hook.result.current.lock.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    await waitFor(() => expect(hook.result.current.lock.state.serial).toBe('ABC123'));
    return { bridge, ...hook };
  }

  /** Perangkat berbeda dari yang terbaca sebelum inject (`ABC123`): membuktikan baris draft datang dari `info`
   * tahap `verifying`, bukan dari pembacaan info sebelumnya. */
  const VERIFIED_INFO = { model: 'RB941', serial: 'XYZ999', country: 'indonesia' };

  test('tahap verifying ber-info mencatat baris draft SEBELUM hasil akhir diterima', async () => {
    let injectId = '';
    const { bridge, result } = await readyWithDraft({
      inject: {
        run: async (req) => {
          injectId = req.id;
          bridge.emitProgress(
            { stage: 'verifying', message: 'Memverifikasi...', info: VERIFIED_INFO },
            req.id,
          );
          // Baris draft diproses async (addInjected): tunggu sebelum "hasil akhir" dianggap masuk.
          await waitFor(() => expect(result.current.draft.rows).toHaveLength(1));
          return { ok: true, stage: 'completed', message: 'Inject selesai', info: VERIFIED_INFO };
        },
      },
    });
    act(() => result.current.lock.actions.inject());
    await waitFor(() => expect(injectId).not.toBe(''));
    await waitFor(() => expect(result.current.lock.lastResult?.outcome).toBe('success'));
    // Satu baris saja (tidak digandakan oleh jalur sukses lama).
    expect(result.current.draft.rows).toHaveLength(1);
    expect(result.current.draft.rows[0]).toMatchObject({ serial: 'XYZ999' });
    expect(result.current.lock.lastResult?.info).toEqual(VERIFIED_INFO);
    expect(result.current.draft.needsRecheck.size).toBe(0);
  });

  test('gagal setelah verifying ber-info: baris draft TIDAK hilang, ditandai perlu dicek ulang', async () => {
    const { bridge, result } = await readyWithDraft({
      inject: {
        // Progres `verifying` dikirim DI DALAM `run` (seperti proses utama sungguhan: mengirim progres lalu hasil
        // akhir secara berurutan), bukan dari `act()` terpisah di luar: `waitFor` di tes boleh memakai lebih dari
        // satu giliran event loop, sehingga progres yang dikirim "belakangan" dari luar dapat kalah cepat
        // dibanding hasil akhir yang sudah dijadwalkan lewat `setTimeout`. Mengirimnya di sini menghilangkan
        // perlombaan itu, sekaligus tetap menguji jalur `emitProgress` tanpa `id` eksplisit (id permintaan
        // terakhir / `lastInjectId`).
        run: async (req) => {
          bridge.emitProgress(
            { stage: 'verifying', message: 'Memverifikasi...', info: VERIFIED_INFO },
            req.id,
          );
          // Baris draft diproses async (addInjected): tunggu sebelum "hasil akhir" dianggap masuk.
          await waitFor(() => expect(result.current.draft.rows).toHaveLength(1));
          return {
            ok: false,
            stage: 'failed',
            message: 'Perangkat tidak menjawab setelah skrip berjalan',
            info: VERIFIED_INFO,
          };
        },
      },
    });
    act(() => result.current.lock.actions.inject());
    await waitFor(() => expect(result.current.draft.rows).toHaveLength(1));
    await waitFor(() => expect(result.current.lock.lastResult?.outcome).toBe('failed'));
    // Baris TIDAK dihapus.
    expect(result.current.draft.rows).toHaveLength(1);
    expect(result.current.draft.rows[0]).toMatchObject({ serial: 'XYZ999' });
    expect(result.current.draft.needsRecheck.has('XYZ999')).toBe(true);
    expect(result.current.lock.lastResult?.info).toEqual(VERIFIED_INFO);
  });

  test('verifying tanpa info sama sekali: tidak ada baris yang dicatat (fallback sukses lama tetap mencatat)', async () => {
    const { result } = await readyWithDraft({});
    act(() => result.current.lock.actions.inject());
    await waitFor(() => expect(result.current.lock.lastResult?.outcome).toBe('success'));
    // Fake bridge bawaan tidak pernah mengirim tahap `verifying`: jalur lama (sukses biasa) tetap mencatat baris.
    expect(result.current.draft.rows).toHaveLength(1);
    expect(result.current.draft.needsRecheck.size).toBe(0);
  });
});
