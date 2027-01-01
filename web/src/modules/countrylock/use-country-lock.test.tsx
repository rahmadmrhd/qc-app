import type {
  DeviceRequest,
  InjectResult,
  QcBridge,
  RouterStatus,
} from '@countrylock/bridge-contract';
import { bundleBlockerOf } from '@countrylock/bundle-hold';
import { act, renderHook, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { isSafeToReload } from '@/app/pwa/safe-reload';
import {
  createFakeBridge,
  createFakeBundleStatus,
  createFakeNetworkStatus,
  FAKE_BRAND_PASSWORD,
  FAKE_MIKROTIK_BRAND_ID,
  type FakeOverrides,
} from './fake-bridge';
import { countryLabel, newRecord, saveRecords } from './lib/device-records';
import { noteSavedInject, queuedInjects } from './lib/inject-queue';
import {
  blockerOf,
  ROTATION_DRIFT_BLOCK,
  type UseCountryLock,
  useCountryLock,
} from './use-country-lock';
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
  absorb: async () => [],
  needsRecheck: new Set(),
  recordInject: async () => true,
  saved: () => undefined,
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

beforeEach(() => localStorage.clear());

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

  test('drift rotasi interface half/diverged memblokir inject; none tidak', () => {
    const inSync = routerStatusWith('in-sync');
    for (const drift of ['half', 'diverged'] as const) {
      expect(blockerOf(draftOk, bundleStatusReady, null, inSync, drift)).toBe(
        'Interface router belum konsisten, selesaikan rotasi interface dulu',
      );
    }
    expect(blockerOf(draftOk, bundleStatusReady, null, inSync, 'none')).toBeNull();
    expect(blockerOf(draftOk, bundleStatusReady, null, inSync, null)).toBeNull();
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

  test('PERMISSION_DENIED dengan kolam kredensial menandai credentialsExhausted dan membuka dialog uji', async () => {
    const bridge = createFakeBridge({
      device: {
        readInfo: async () => ({ ok: false as const, error: 'PERMISSION_DENIED' as const }),
      },
    });
    const hook = renderHook(() => useLock(bridge));
    await waitFor(() => expect(hook.result.current.bundle).not.toBeNull());
    act(() => hook.result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    await waitFor(() => expect(hook.result.current.credentialsExhausted).toBe(true));
    expect(hook.result.current.credentialPrompt?.reason).toContain('menolak');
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
    // Hasil inject menempel di baris draft: ikut ke data Serial Number saat disimpan.
    expect(result.current.draft.rows[0]?.inject).toMatchObject({
      outcome: 'success',
      model: VERIFIED_INFO.model,
      country: countryLabel(VERIFIED_INFO.country),
    });
    expect(bridge.draftRows[0]).toHaveProperty('inject.outcome', 'success');
  });

  test('inject ulang di port lain: hasil dan SSH lama SN itu tidak tampil selama berjalan', async () => {
    localStorage.setItem(
      'qc.countrylock.devices',
      JSON.stringify([
        {
          interface: 'ether1',
          serial: 'ABC123',
          updatedAt: 1,
          ssh: [{ at: 1, text: '> perintah lama' }],
          last: { outcome: 'success', at: 1, message: 'Selesai di ether1' },
        },
      ]),
    );
    let finish: (value: InjectResult) => void = () => undefined;
    const { result } = await readyWithDraft({
      inject: {
        run: () =>
          new Promise<InjectResult>((resolve) => {
            finish = resolve;
          }),
      },
    });
    await waitFor(() => expect(result.current.lock.lastResult?.message).toBe('Selesai di ether1'));
    act(() => result.current.lock.actions.inject());
    await waitFor(() => expect(result.current.lock.progress?.running).toBe(true));
    expect(result.current.lock.device?.last).toBeNull();
    expect(result.current.lock.device?.ssh).toEqual([]);
    await act(async () => finish({ ok: false, stage: 'failed', message: 'selesai' }));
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
    // Pencatatannya tetap diberitahukan, dan negara sebelum inject tidak diklaim sebagai hasil.
    expect(result.current.lock.device?.log.map((line) => line.text)).toContain(
      'Serial tercatat di draft',
    );
    expect(result.current.draft.rows[0]?.inject).toMatchObject({ outcome: 'failed', country: '' });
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

describe('verifikasi inject sesudah perangkat memulai ulang (keputusan pemilik 2026-12-27)', () => {
  const BEFORE = { model: 'RB941', serial: 'ABC123', country: 'united states' };

  /** Skrip selesai, lalu perangkat memulai ulang: hasil berhasil tanpa bacaan baru dan ping putus sampai `boot`. */
  async function injectThenReboot(
    options: {
      scriptDone?: boolean;
      /** Ping tidak pernah putus: hanya pembacaan sesudah skrip yang gagal. */
      staysUp?: boolean;
      mode?: 'single' | 'multi';
      /** Port aktif sengaja belum terbaca saat inject. */
      unknownPort?: boolean;
      draft?: FakeOverrides['draft'];
      rotation?: FakeOverrides['routerRotation'];
    } = {},
  ) {
    const page = { mode: 'single' as 'single' | 'multi' };
    const device = { up: true, info: BEFORE };
    const holder: { bridge?: ReturnType<typeof createFakeBridge> } = {};
    let injects = 0;
    let failedPings = 0;
    const bridge = createFakeBridge({
      device: {
        ping: async () => {
          if (!device.up) failedPings += 1;
          return {
            ok: device.up,
            kind: device.up ? ('success' as const) : ('timeout' as const),
          };
        },
        readInfo: async () => ({ ok: true as const, info: { ...device.info } }),
      },
      inject: {
        run: async (req) => {
          injects += 1;
          device.up = options.staysUp === true;
          if (options.scriptDone === false) {
            return { ok: false, stage: 'failed', message: 'Sambungan ke perangkat terputus' };
          }
          holder.bridge?.emitProgress(
            { stage: 'verifying', message: 'Memverifikasi...', info: BEFORE },
            req.id,
          );
          return { ok: true, stage: 'completed', message: 'Inject selesai' };
        },
      },
      ...(options.rotation ? { routerRotation: options.rotation } : {}),
      ...(options.draft ? { draft: options.draft } : {}),
    });
    holder.bridge = bridge;
    const mount = () =>
      renderHook(() => {
        const draft = useDraftRows(bridge);
        return { draft, lock: useCountryLock(bridge, draft, null, null, page.mode) };
      });
    const select = async (hook: ReturnType<typeof mount>) => {
      await waitFor(() => expect(hook.result.current.lock.bundle).not.toBeNull());
      act(() => hook.result.current.lock.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    };
    const hook = mount();
    await select(hook);
    await waitFor(() => expect(hook.result.current.lock.state.serial).toBe('ABC123'));
    if (options.rotation && !options.unknownPort) {
      await waitFor(() =>
        expect(hook.result.current.lock.routerRotation.status?.activePort).toBe('ether2'),
      );
    }
    act(() => hook.result.current.lock.actions.inject());
    await waitFor(() =>
      expect(hook.result.current.lock.lastResult?.outcome).toBe(
        options.scriptDone === false ? 'failed' : 'success',
      ),
    );
    page.mode = options.mode ?? 'single';
    hook.rerender();
    return {
      ...hook,
      mount,
      select,
      injects: () => injects,
      failedPings: () => failedPings,
      boot: (info: typeof BEFORE, up = true) => {
        device.info = info;
        device.up = up;
      },
      setUp: (up: boolean) => {
        device.up = up;
      },
      setMode: (mode: 'single' | 'multi') => {
        page.mode = mode;
        hook.rerender();
      },
    };
  }

  test('"Hentikan" dari proses utama mematikan Auto Inject dan tak menyalakannya lagi', () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useCountryLock(bridge, useDraftRows(bridge)));
    act(() => result.current.actions.toggleAuto(true));
    expect(result.current.state.autoInject).toBe(true);
    act(() => bridge.emitStopping(true));
    expect(result.current.state.autoInject).toBe(false);
    act(() => bridge.emitStopping(false));
    expect(result.current.state.autoInject).toBe(false);
  });

  test('perangkat hidup lagi dengan SN sama: hasil, draft, dan log menjadi berhasil', async () => {
    const { result, boot, injects } = await injectThenReboot();
    expect(result.current.draft.needsRecheck.has('ABC123')).toBe(true);
    act(() => result.current.lock.actions.toggleAuto(true));
    boot({ ...BEFORE, country: 'indonesia' });
    await waitFor(() => expect(result.current.lock.lastResult?.unverified).toBeUndefined(), {
      timeout: 8000,
    });
    expect(result.current.lock.lastResult?.info?.country).toBe('indonesia');
    await waitFor(() => expect(result.current.draft.needsRecheck.size).toBe(0));
    expect(result.current.draft.rows).toHaveLength(1);
    expect(result.current.draft.rows[0]?.inject).toMatchObject({
      outcome: 'success',
      country: 'Indonesia',
    });
    expect(result.current.lock.device?.log.map((line) => line.text)).toContain(
      'Country berhasil Indonesia',
    );
    // Auto Inject tidak mengulang perangkat yang baru dipastikan berhasil.
    expect(injects()).toBe(1);
  }, 15_000);

  test('baris disimpan sebelum terverifikasi: Indonesia terbaca = masuk antrean kirim', async () => {
    const { result, boot } = await injectThenReboot();
    const row = result.current.draft.rows[0];
    if (!row) throw new Error('baris tak tercatat');
    act(() => {
      result.current.draft.replace([]);
      result.current.draft.saved([{ row, mayDiffer: false }]);
    });
    expect(queuedInjects()).toEqual([]);
    boot({ ...BEFORE, country: 'indonesia' });
    await waitFor(() => expect(queuedInjects()).toHaveLength(1), { timeout: 8000 });
    expect(queuedInjects()[0]?.[1]).toMatchObject({ outcome: 'success', country: 'Indonesia' });
    expect(Date.parse(queuedInjects()[0]?.[1].at ?? '')).toBeGreaterThan(
      Date.parse(row.inject?.at ?? ''),
    );
    expect(result.current.draft.rows).toEqual([]);
  }, 20_000);

  test('SN tersimpan lalu di-scan lagi tanpa hasil: verifikasi tetap mengantre satu kiriman', async () => {
    const { result, boot } = await injectThenReboot();
    const row = result.current.draft.rows[0];
    if (!row?.inject) throw new Error('baris tak tercatat');
    const { inject: _inject, ...scanned } = row;
    act(() => {
      result.current.draft.saved([{ row, mayDiffer: false }]);
      result.current.draft.replace([{ ...scanned, clientId: 'cid-scan-000000' }]);
    });
    boot({ ...BEFORE, country: 'indonesia' });
    await waitFor(() => expect(queuedInjects()).toHaveLength(1), { timeout: 8000 });
    act(() => result.current.draft.replace([]));
    expect(queuedInjects()).toHaveLength(1);
  }, 20_000);

  test('perangkat lain yang tersambung (SN berbeda) tidak memverifikasi hasil', async () => {
    const { result, boot } = await injectThenReboot();
    boot({ ...BEFORE, serial: 'XYZ999', country: 'indonesia' });
    await waitFor(() => expect(result.current.lock.state.serial).toBe('XYZ999'), {
      timeout: 8000,
    });
    expect(result.current.draft.needsRecheck.has('ABC123')).toBe(true);
    expect(result.current.draft.rows[0]?.inject).toMatchObject({ outcome: 'success', country: '' });
  }, 15_000);

  test('skrip tidak selesai: SN sama yang hidup lagi sesudah memulai ulang tetap gagal', async () => {
    const { result, boot } = await injectThenReboot({ scriptDone: false });
    await waitFor(() => expect(result.current.lock.state.serial).toBe(''), { timeout: 8000 });
    boot({ ...BEFORE, country: 'indonesia' });
    await waitFor(() => expect(result.current.lock.state.serial).toBe('ABC123'), {
      timeout: 8000,
    });
    expect(result.current.lock.lastResult?.outcome).toBe('failed');
  }, 20_000);

  test('tampilan dimuat ulang selagi perangkat memulai ulang: tetap dipastikan sesudahnya', async () => {
    const first = await injectThenReboot();
    await waitFor(() => expect(isSafeToReload()).toBe(true));
    first.unmount();
    const second = first.mount();
    await first.select(second);
    first.boot({ ...BEFORE, country: 'indonesia' });
    await waitFor(() => expect(second.result.current.lock.lastResult?.unverified).toBeUndefined(), {
      timeout: 8000,
    });
    await waitFor(() =>
      expect(second.result.current.draft.rows[0]?.inject?.outcome).toBe('success'),
    );
  }, 15_000);

  test.each(['united states', ''])(
    'terbaca lagi dengan negara "%s": tetap perlu dicek ulang',
    async (country) => {
      const { result, boot } = await injectThenReboot();
      await waitFor(() => expect(result.current.lock.state.serial).toBe(''), { timeout: 8000 });
      boot({ ...BEFORE, country });
      await waitFor(() => expect(result.current.lock.info?.serial).toBe('ABC123'), {
        timeout: 8000,
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
      });
      expect(result.current.lock.lastResult?.unverified).toBe(true);
      expect(result.current.draft.needsRecheck.has('ABC123')).toBe(true);
    },
    20_000,
  );

  /** Router dua kandidat; port aktif dapat dipindah dari luar lewat `port`. */
  function twoPorts() {
    const port = { active: 'ether2' };
    const switchCalls: string[] = [];
    const rotation: FakeOverrides['routerRotation'] = {
      candidates: async () => ({ computerPort: null, selected: ['ether2', 'ether3'] }),
      status: async () => ({
        activePort: port.active,
        switching: false,
        drift: 'none',
        journal: null,
      }),
      switchTo: async (_brandId, target) => {
        switchCalls.push(target);
        port.active = target;
        return { ok: true, active: target };
      },
    };
    return { port, switchCalls, rotation };
  }

  test('draft gagal disimpan: catatan tetap belum terverifikasi agar dipastikan lagi pada bacaan berikutnya', async () => {
    let broken = false;
    let saves = 0;
    const { result, boot, setUp } = await injectThenReboot({
      draft: {
        save: async () => {
          saves += 1;
          if (broken) throw new Error('disk penuh');
        },
      },
    });
    broken = true;
    const before = saves;
    boot({ ...BEFORE, country: 'indonesia' });
    await waitFor(() => expect(saves).toBeGreaterThan(before), { timeout: 8000 });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(result.current.lock.lastResult?.unverified).toBe(true);
    expect(saves).toBe(before + 1); // tidak mengulang tanpa henti
    broken = false;
    setUp(false);
    await waitFor(() => expect(result.current.lock.state.serial).toBe(''), { timeout: 8000 });
    setUp(true);
    await waitFor(() => expect(result.current.lock.lastResult?.unverified).toBeUndefined(), {
      timeout: 8000,
    });
  }, 25_000);

  test('SN terbaca di interface lain: hasilnya tampil di sana, interface tidak maju', async () => {
    const { port, switchCalls, rotation } = twoPorts();
    const { result, boot } = await injectThenReboot({ rotation });
    port.active = 'ether3';
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() =>
      expect(result.current.lock.routerRotation.status?.activePort).toBe('ether3'),
    );
    boot({ ...BEFORE, country: 'indonesia' });
    await waitFor(() => expect(result.current.draft.needsRecheck.size).toBe(0), { timeout: 8000 });
    await waitFor(() => expect(result.current.lock.lastResult?.unverified).toBeUndefined());
    expect(result.current.lock.device?.interface).toBe('ether3');
    expect(result.current.lock.device?.log.at(-1)?.text).toBe('Country berhasil Indonesia');
    expect(switchCalls).toEqual([]);
  }, 15_000);

  test('di mode Multi perangkat tidak dibaca; dipastikan sesudah kembali ke Tunggal', async () => {
    const { switchCalls, rotation } = twoPorts();
    const hook = await injectThenReboot({ rotation, mode: 'multi' });
    hook.boot({ ...BEFORE, country: 'indonesia' });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 4000));
    });
    expect(hook.result.current.lock.lastResult?.unverified).toBe(true);
    expect(switchCalls).toEqual([]);
    hook.setMode('single');
    await waitFor(() => expect(hook.result.current.lock.lastResult?.unverified).toBeUndefined(), {
      timeout: 8000,
    });
  }, 20_000);

  test('sesudah dipastikan berhasil, interface maju seperti inject yang langsung berhasil', async () => {
    const switchCalls: string[] = [];
    let activePort = 'ether2';
    const { result, boot } = await injectThenReboot({
      rotation: {
        candidates: async () => ({ computerPort: null, selected: ['ether2', 'ether3'] }),
        status: async () => ({ activePort, switching: false, drift: 'none', journal: null }),
        switchTo: async (_brandId, target) => {
          switchCalls.push(target);
          activePort = target;
          return { ok: true, active: target };
        },
      },
    });
    expect(switchCalls).toEqual([]);
    boot({ ...BEFORE, country: 'indonesia' });
    await waitFor(() => expect(switchCalls).toEqual(['ether3']), { timeout: 8000 });
    await waitFor(() => expect(result.current.lock.completedInterfaces.has('ether2')).toBe(true));
  }, 15_000);
});

test('beberapa port aktif menahan inject di Tunggal, tetapi wajar di Multi', async () => {
  const bridge = createFakeBridge({
    routerRotation: {
      status: async () => ({
        activePort: 'ether2',
        switching: false,
        drift: 'half',
        journal: null,
      }),
    },
  });
  const { result, rerender } = renderHook(
    ({ mode }: { mode: 'single' | 'multi' }) =>
      useCountryLock(bridge, useDraftRows(bridge), null, null, mode),
    { initialProps: { mode: 'single' } },
  );
  await waitFor(() => expect(result.current.bundle).not.toBeNull());
  act(() => result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
  await waitFor(() => expect(result.current.injectBlocker).toBe(ROTATION_DRIFT_BLOCK));
  rerender({ mode: 'multi' });
  expect(result.current.injectBlocker).toBeNull();
});

describe('Task 8: rotasi otomatis pasca-inject sukses (G6, fase 6 potongan)', () => {
  test('inject tunggal sukses, Single mode, 3 kandidat: switchTo dipanggil dengan kandidat berikutnya', async () => {
    const switchCalls: string[] = [];
    const { result } = await readyToInject({
      routerRotation: {
        candidates: async () => ({ computerPort: null, selected: ['ether2', 'ether3', 'ether4'] }),
        status: async () => ({
          activePort: 'ether2',
          switching: false,
          drift: 'none',
          journal: null,
        }),
        switchTo: async (_brandId, target) => {
          switchCalls.push(target);
          return { ok: true, active: target };
        },
      },
    });
    await waitFor(() => expect(result.current.routerRotation.status?.activePort).toBe('ether2'));
    await injectOnce(result);
    await waitFor(() => expect(switchCalls).toEqual(['ether3'])); // index 1, bukan index 0 ('ether2')
  });

  test('inject tunggal sukses dengan 0 kandidat: tidak memanggil switchTo', async () => {
    const switchCalls: string[] = [];
    const { result } = await readyToInject({
      routerRotation: {
        candidates: async () => ({ computerPort: null, selected: [] }),
        status: async () => ({ activePort: null, switching: false, drift: 'none', journal: null }),
        switchTo: async (_brandId, target) => {
          switchCalls.push(target);
          return { ok: true, active: target };
        },
      },
    });
    await injectOnce(result);
    expect(switchCalls).toEqual([]);
  });

  test('inject tunggal sukses dengan 1 kandidat saja: tidak memanggil switchTo (tidak ada yang lain untuk dituju)', async () => {
    const switchCalls: string[] = [];
    const { result } = await readyToInject({
      routerRotation: {
        candidates: async () => ({ computerPort: null, selected: ['ether2'] }),
        status: async () => ({
          activePort: 'ether2',
          switching: false,
          drift: 'none',
          journal: null,
        }),
        switchTo: async (_brandId, target) => {
          switchCalls.push(target);
          return { ok: true, active: target };
        },
      },
    });
    await waitFor(() => expect(result.current.routerRotation.status?.activePort).toBe('ether2'));
    await injectOnce(result);
    expect(switchCalls).toEqual([]);
  });

  test('status.activePort tidak ketemu di candidates (belum pernah rotasi): tujuan rotasi candidates[0], bukan lompat ke index 1', async () => {
    const switchCalls: string[] = [];
    const { result } = await readyToInject({
      routerRotation: {
        candidates: async () => ({ computerPort: null, selected: ['ether2', 'ether3', 'ether4'] }),
        // activePort null: belum pernah dirotasi untuk router ini (atau daftar kandidat baru saja diubah).
        status: async () => ({ activePort: null, switching: false, drift: 'none', journal: null }),
        switchTo: async (_brandId, target) => {
          switchCalls.push(target);
          return { ok: true, active: target };
        },
      },
    });
    await injectOnce(result);
    await waitFor(() => expect(switchCalls).toEqual(['ether2'])); // candidates[0], BUKAN candidates[1]
  });

  test('switchTo gagal: hanya menambah log, inject sendiri tetap tercatat sukses', async () => {
    const { result } = await readyToInject({
      routerRotation: {
        candidates: async () => ({ computerPort: null, selected: ['ether2', 'ether3'] }),
        status: async () => ({
          activePort: 'ether2',
          switching: false,
          drift: 'none',
          journal: null,
        }),
        switchTo: async () => ({ ok: false, outcome: 'unreachable' }),
      },
    });
    await waitFor(() => expect(result.current.routerRotation.status?.activePort).toBe('ether2'));
    await injectOnce(result);
    expect(result.current.lastResult?.outcome).toBe('success');
    expect(
      result.current.device?.log.some(({ text: line }) => line.includes('Rotasi otomatis gagal')),
    ).toBe(true);
  });

  test('dua inject tunggal sukses berurutan maju ke kandidat BERBEDA tiap kali (bukan menargetkan ulang interface yang sama)', async () => {
    const switchCalls: string[] = [];
    let activePort = 'ether2';
    const { result } = await readyToInject({
      routerRotation: {
        candidates: async () => ({ computerPort: null, selected: ['ether2', 'ether3', 'ether4'] }),
        status: async () => ({ activePort, switching: false, drift: 'none', journal: null }),
        switchTo: async (_brandId, target) => {
          switchCalls.push(target);
          activePort = target;
          return { ok: true, active: target };
        },
      },
    });
    await waitFor(() => expect(result.current.routerRotation.status?.activePort).toBe('ether2'));
    await injectOnce(result);
    await waitFor(() => expect(switchCalls).toEqual(['ether3']));
    // Device berikutnya: tunggu sesi siap di-inject lagi (pola sama dengan tes "hasil inject berikutnya
    // menggantikan yang lama" di atas) sebelum memicu inject KEDUA secara manual.
    await waitFor(() => expect(result.current.state.injecting).toBe(false));
    act(() => result.current.actions.closeProgress());
    // Serial dibaca ulang lewat loop ping (fake bridge bawaan mengulang bacaan canned yang sama); tunggu sampai
    // terbaca lagi sebelum memicu inject KEDUA, persis seperti setup awal lewat `readyToInject`.
    await waitFor(() => expect(result.current.state.serial).toBe('ABC123'));
    act(() => result.current.actions.inject());
    await waitFor(() => expect(switchCalls).toEqual(['ether3', 'ether4'])); // BUKAN 'ether3' lagi
  });

  test('completedInterfaces bertambah berisi interface yang sedang aktif setiap inject tunggal sukses', async () => {
    const { result } = await readyToInject({
      routerRotation: {
        candidates: async () => ({ computerPort: null, selected: [] }),
        status: async () => ({
          activePort: 'ether3',
          switching: false,
          drift: 'none',
          journal: null,
        }),
      },
    });
    await waitFor(() => expect(result.current.routerRotation.status?.activePort).toBe('ether3'));
    await injectOnce(result);
    await waitFor(() => expect(result.current.completedInterfaces.has('ether3')).toBe(true));
  });

  test('completedInterfaces kosong di awal sesi baru', () => {
    const bridge = createFakeBridge({});
    const { result } = renderHook(() => useLock(bridge));
    expect(result.current.completedInterfaces.size).toBe(0);
  });

  test('Auto Inject ditahan selama routerRotation.switching true (rotasi manual sedang berjalan)', async () => {
    let resolveSwitch: ((value: { ok: true; active: string }) => void) | null = null;
    const { result } = await readyToInject({
      routerRotation: {
        // SATU kandidat saja: G6 (cek "rotation.candidates.length > 1" di runInject) TIDAK akan memanggil
        // switchTo sendiri setelah inject sukses, jadi tes ini murni menguji gerbang `switching` pada Auto
        // Inject -- bukan interaksi G6 dengan rotasi manual (itu kasus tersendiri, bukan fokus tes ini).
        candidates: async () => ({ computerPort: null, selected: ['ether3'] }),
        status: async () => ({
          activePort: 'ether2',
          switching: false,
          drift: 'none',
          journal: null,
        }),
        switchTo: () =>
          new Promise((resolve) => {
            resolveSwitch = resolve;
          }),
      },
    });
    await waitFor(() => expect(result.current.routerRotation.status?.activePort).toBe('ether2'));
    // Mulai rotasi MANUAL (bukan lewat inject) -- `switching` jadi true dan tertahan sampai promise di-resolve.
    // Dimulai SEBELUM Auto Inject dinyalakan, agar gerbangnya sudah aktif sebelum kondisi autoInject terpenuhi.
    act(() => {
      void result.current.routerRotation.switchTo('ether3');
    });
    await waitFor(() => expect(result.current.routerRotation.switching).toBe(true));
    act(() => result.current.actions.toggleAuto(true));
    // Auto Inject tak boleh menginject selama rotasi manual berjalan (serial sudah terbaca sejak readyToInject).
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current.lastResult).toBeNull();
    act(() => resolveSwitch?.({ ok: true, active: 'ether3' }));
    await waitFor(() => expect(result.current.routerRotation.switching).toBe(false));
    await waitFor(() => expect(result.current.lastResult?.outcome).toBe('success'));
  });
});

describe('data perangkat per interface dan serial (keputusan pemilik 2026-12-24)', () => {
  const DEVICE = { model: 'RB941', serial: 'ABC123', country: 'united states' };
  const portStatus = (activePort: string) => ({
    activePort,
    switching: false,
    drift: 'none' as const,
    journal: null,
  });
  const logOf = (result: { current: UseCountryLock }) =>
    (result.current.device?.log ?? []).map((line) => line.text);

  test('log ringkas menyebut negara hasil inject; baris SSH hanya di log SSH; sandi tak tersimpan', async () => {
    const holder: { bridge?: ReturnType<typeof createFakeBridge> } = {};
    const { bridge, result } = await readyToInject({
      inject: {
        run: async (req) => {
          holder.bridge?.emitProgress(
            { stage: 'running', message: `> /user set password=${FAKE_BRAND_PASSWORD}` },
            req.id,
          );
          return {
            ok: true,
            stage: 'completed',
            message: 'Selesai.',
            info: { ...DEVICE, country: 'indonesia' },
          };
        },
      },
    });
    holder.bridge = bridge;
    await injectOnce(result);
    expect(logOf(result)).toContain('Proses inject dimulai');
    expect(logOf(result)).toContain('Country berhasil Indonesia');
    expect(logOf(result).join()).not.toContain('/user set');
    expect(result.current.device?.ssh.map((line) => line.text)).toEqual([
      '> /user set password=***',
    ]);
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    const saved = localStorage.getItem('qc.countrylock.devices') ?? '';
    expect(saved).toContain('Country berhasil Indonesia');
    expect(saved).not.toContain(FAKE_BRAND_PASSWORD);
  });

  test('perangkat dicabut: datanya tetap ada dan ditandai terputus', async () => {
    let up = true;
    const { result } = await readyToInject({
      device: {
        ping: async () => ({ ok: up, kind: up ? ('success' as const) : ('timeout' as const) }),
        readInfo: async () => ({
          ok: true as const,
          info: DEVICE,
          credential: { id: 0, username: 'admin' },
        }),
      },
    });
    expect(result.current.deviceConnected).toBe(true);
    expect(result.current.device?.credential).toBe('Bawaan Merk (admin)');
    await injectOnce(result);
    up = false;
    await waitFor(() => expect(result.current.deviceConnected).toBe(false), { timeout: 8000 });
    expect(result.current.device?.serial).toBe('ABC123');
    expect(result.current.lastResult?.outcome).toBe('success');
    expect(logOf(result).at(-1)).toBe('Perangkat terputus');
  }, 15_000);

  test('interface baru diketahui di tengah inject: hasil tetap di catatan perangkat itu; muat ulang ditahan', async () => {
    let port: string | null = null;
    let finish: (value: InjectResult) => void = () => undefined;
    const gate = new Promise<InjectResult>((resolve) => {
      finish = resolve;
    });
    const { result } = await readyToInject({
      inject: { run: () => gate },
      routerRotation: { status: async () => ({ ...portStatus('ether3'), activePort: port }) },
    });
    act(() => result.current.actions.inject());
    await waitFor(() => expect(result.current.state.injecting).toBe(true));
    expect(isSafeToReload()).toBe(false);
    port = 'ether3';
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(result.current.device?.interface).toBe('ether3'));
    await act(async () =>
      finish({ ok: true, stage: 'completed', message: 'Selesai.', info: DEVICE }),
    );
    await waitFor(() => expect(result.current.lastResult?.outcome).toBe('success'));
    expect(result.current.device?.interface).toBe('ether3');
    await waitFor(() => expect(isSafeToReload()).toBe(true));
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    const saved = JSON.parse(localStorage.getItem('qc.countrylock.devices') ?? '[]');
    expect(saved.map((record: { key: string }) => record.key)).toEqual(['ether3|ABC123']);
  });

  test('pindah interface saat interface asal belum diketahui: serial lama tetap dibuang', async () => {
    let serial = 'ABC123';
    const { result } = await readyToInject({
      device: { readInfo: async () => ({ ok: true as const, info: { ...DEVICE, serial } }) },
      routerRotation: {
        status: async () => ({ ...portStatus('ether4'), activePort: null }),
        switchTo: async (_brandId, target) => {
          serial = 'XYZ789';
          return { ok: true, active: target };
        },
      },
    });
    expect(result.current.device?.interface).toBe('');
    await act(async () => {
      await result.current.routerRotation.switchTo('ether4');
    });
    expect(result.current.state.serial).not.toBe('ABC123');
    await waitFor(() => expect(result.current.state.serial).toBe('XYZ789'), { timeout: 8000 });
    expect(result.current.device).toMatchObject({ interface: 'ether4', serial: 'XYZ789' });
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    const saved = JSON.parse(localStorage.getItem('qc.countrylock.devices') ?? '[]');
    expect(saved.map((record: { key: string }) => record.key).sort()).toEqual([
      'ether4|XYZ789',
      '|ABC123',
    ]);
  }, 15_000);

  test('pindah interface: serial lama tidak terbawa dan data tiap interface terpisah', async () => {
    let port = 'ether2';
    const { result } = await readyToInject({
      device: {
        readInfo: async () => ({
          ok: true as const,
          info: { ...DEVICE, serial: port === 'ether2' ? 'ABC123' : 'XYZ789' },
        }),
      },
      routerRotation: {
        status: async () => portStatus(port),
        switchTo: async (_brandId, target) => {
          port = target;
          return { ok: true, active: target };
        },
      },
    });
    await waitFor(() => expect(result.current.device?.interface).toBe('ether2'));
    await act(async () => {
      await result.current.routerRotation.switchTo('ether3');
    });
    await waitFor(() => expect(result.current.state.serial).toBe('XYZ789'), { timeout: 8000 });
    expect(result.current.device).toMatchObject({ interface: 'ether3', serial: 'XYZ789' });
    await act(async () => {
      await result.current.routerRotation.switchTo('ether2');
    });
    expect(result.current.device).toMatchObject({ interface: 'ether2', serial: 'ABC123' });
  }, 20_000);
});

describe('kredensial perangkat ditolak (keputusan pemilik 2026-12-28)', () => {
  test('dialog terbuka sendiri sekali; gagal tetap terbuka; berhasil menutup dan info terbaca', async () => {
    let good = false;
    const bridge = createFakeBridge({
      device: {
        readInfo: async () =>
          good
            ? {
                ok: true as const,
                info: { model: 'M', serial: 'SN-LABEL', country: 'indonesia' },
              }
            : { ok: false as const, error: 'PERMISSION_DENIED' as const },
      },
      credentials: {
        tryDevice: async (req) => {
          if (req.password !== 'label') return { ok: false, error: 'PERMISSION_DENIED' };
          good = true;
          return { ok: true, info: { model: 'M', serial: 'SN-LABEL', country: 'indonesia' } };
        },
      },
    });
    const { result } = renderHook(() => useCountryLock(bridge, useDraftRows(bridge)));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    act(() => result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    await waitFor(() => expect(result.current.credentialPrompt).not.toBeNull());
    act(() => result.current.actions.dismissCredentials());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    });
    expect(result.current.credentialPrompt).toBeNull(); // tidak muncul lagi sesudah ditutup
    // Tombol "Kredensial": perangkat terhubung, jadi dialog uji terbuka.
    expect(result.current.canTestCredential).toBe(true);
    act(() => result.current.actions.openCredentials());
    act(() => result.current.actions.submitCredentials('admin', 'salah'));
    await waitFor(() =>
      expect(result.current.credentialPrompt?.reason).toBe(
        'Login ditolak. Periksa username dan password.',
      ),
    );
    act(() => result.current.actions.submitCredentials('admin', 'label'));
    await waitFor(() => expect(result.current.credentialPrompt).toBeNull());
    await waitFor(() => expect(result.current.info?.serial).toBe('SN-LABEL'), { timeout: 8000 });
  }, 20_000);

  test('perangkat yang tidak ditolak tetap bisa diuji lewat tombol; perangkat berikutnya ditanya lagi', async () => {
    let up = true;
    let reject = false;
    const tried: string[] = [];
    const bridge = createFakeBridge({
      device: {
        ping: async () => ({ ok: up, kind: up ? ('success' as const) : ('timeout' as const) }),
        readInfo: async () =>
          reject
            ? { ok: false as const, error: 'PERMISSION_DENIED' as const }
            : { ok: true as const, info: { model: 'M', serial: 'SN1', country: '' } },
      },
      credentials: {
        tryDevice: async (req) => {
          tried.push(req.password);
          return { ok: false, error: 'PERMISSION_DENIED' };
        },
      },
    });
    const { result } = renderHook(() => useCountryLock(bridge, useDraftRows(bridge)));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    act(() => result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    await waitFor(() => expect(result.current.info?.serial).toBe('SN1'), { timeout: 8000 });
    act(() => {
      result.current.actions.openCredentials();
    });
    act(() => result.current.actions.submitCredentials('admin', 'x'));
    await waitFor(() => expect(tried).toEqual(['x']));
    act(() => result.current.actions.dismissCredentials());
    // Dua perangkat berturut-turut di alamat yang sama: keduanya ditanya.
    reject = true;
    for (const _round of [1, 2]) {
      up = false;
      await waitFor(() => expect(result.current.state.devicePingable).toBe(false), {
        timeout: 8000,
      });
      up = true;
      await waitFor(() => expect(result.current.credentialPrompt).not.toBeNull(), {
        timeout: 8000,
      });
      expect(result.current.credentialsExhausted).toBe(true);
      act(() => result.current.actions.dismissCredentials());
    }
  }, 30_000);
});

describe('hanya satu mode hidup: pemeriksaan perangkat Tunggal berhenti selama Multi', () => {
  const INFO = { model: 'RB941', serial: 'ABC123', country: 'indonesia' };
  const pause = (ms: number) =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
    });

  function watched(readInfo?: () => Promise<{ ok: true; info: typeof INFO }>) {
    const calls = { ping: [] as string[], readInfo: 0 };
    const bridge = createFakeBridge({
      device: {
        ping: async (host) => {
          calls.ping.push(host);
          return { ok: true, kind: 'success' as const };
        },
        readInfo: async () => {
          calls.readInfo += 1;
          return readInfo ? readInfo() : { ok: true as const, info: INFO };
        },
      },
    });
    const view = renderHook(
      ({ mode, unknown }: { mode: 'single' | 'multi'; unknown: boolean }) =>
        useCountryLock(bridge, useDraftRows(bridge), null, null, mode, null, unknown),
      { initialProps: { mode: 'single' as 'single' | 'multi', unknown: false } },
    );
    return { ...view, calls };
  }

  async function select(view: ReturnType<typeof watched>) {
    await waitFor(() => expect(view.result.current.bundle).not.toBeNull());
    act(() => view.result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
  }

  test('pindah ke Multi: perangkat tidak di-ping, router tetap; kembali = baca ulang dari nol', async () => {
    const view = watched();
    await select(view);
    await waitFor(() => expect(view.result.current.state.serial).toBe('ABC123'));
    const device = view.result.current.profile?.modes.single.ip;
    const router = view.result.current.bundle?.settings.router.ip;
    view.rerender({ mode: 'multi', unknown: false });
    expect(view.result.current.info).toBeNull();
    expect(view.result.current.state.devicePingable).toBe(false);
    view.calls.ping.length = 0;
    const reads = view.calls.readInfo;
    await pause(6000);
    expect(view.calls.ping).not.toContain(device);
    expect(view.calls.ping).toContain(router);
    expect(view.calls.readInfo).toBe(reads);
    view.rerender({ mode: 'single', unknown: false });
    await waitFor(() => expect(view.result.current.state.serial).toBe('ABC123'));
    expect(view.calls.readInfo).toBeGreaterThan(reads);
  }, 20_000);

  test('bacaan yang sedang berjalan saat mode berganti dibuang', async () => {
    let finish = () => {};
    const view = watched(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ ok: true, info: INFO });
        }),
    );
    await select(view);
    await waitFor(() => expect(view.calls.readInfo).toBe(1));
    view.rerender({ mode: 'multi', unknown: false });
    await act(async () => finish());
    expect(view.result.current.info).toBeNull();
    expect(view.result.current.state.serial).toBe('');
  });

  test('status batch belum diketahui: perangkat Tunggal belum disentuh', async () => {
    const view = watched();
    view.rerender({ mode: 'single', unknown: true });
    await select(view);
    await pause(1500);
    expect(view.calls.readInfo).toBe(0);
    expect(view.calls.ping).not.toContain(view.result.current.profile?.modes.single.ip);
    view.rerender({ mode: 'single', unknown: false });
    await waitFor(() => expect(view.calls.readInfo).toBeGreaterThan(0));
  }, 20_000);
});

describe('SN tergeser dari catatan perangkat (maks. 20) tetap diverifikasi', () => {
  // Catatan Tunggal: tak ada (tergeser), lebih lama (di-inject ulang lewat Multi), atau lebih baru dari hasil yang ditunggu.
  test.each([
    ['success', null, 1, 0],
    ['success', -120_000, 1, 0],
    ['success', 0, 0, null],
    ['failed', null, 0, 1],
  ] as const)('hasil %s, catatan %s: antrean %i', async (outcome, recordAge, queued, expected) => {
    localStorage.clear();
    if (recordAge !== null) {
      const at = Date.now() + recordAge;
      const info = { model: 'RB941', serial: 'ABC123', country: 'Indonesia' };
      saveRecords([
        {
          ...newRecord('', 'ABC123'),
          info,
          updatedAt: at,
          last: { outcome: 'success', at, message: '', info },
        },
      ]);
    }
    noteSavedInject(
      'ABC123',
      {
        outcome,
        at: new Date(Date.now() - 60_000).toISOString(),
        model: 'RB941',
        country: '',
        firmware: 'AC',
        interface: '',
      },
      false,
    );
    let injects = 0;
    const bridge = createFakeBridge({
      device: {
        readInfo: async () => ({
          ok: true,
          info: { model: 'RB941', serial: 'ABC123', country: 'indonesia' },
        }),
      },
      inject: {
        run: async () => {
          injects += 1;
          return { ok: true, stage: 'completed', message: 'Inject selesai' };
        },
      },
    });
    const { result } = renderHook(() => useCountryLock(bridge, useDraftRows(bridge)));
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    act(() => result.current.actions.toggleAuto(true));
    act(() => result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    await waitFor(() => expect(result.current.info?.serial).toBe('ABC123'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(queuedInjects()).toHaveLength(queued);
    // Hasil gagal boleh diulang Auto Inject; yang baru dipastikan berhasil tidak.
    if (expected !== null) expect(injects).toBe(expected);
  });
});

describe('Task 9: pemicu baca ulang, attemptSession, dan OCR menyala', () => {
  test('perubahan state baris saja tidak memanggil readInfo lagi; baris baru memanggilnya sekali', async () => {
    const requests: DeviceRequest[] = [];
    const bridge = createFakeBridge({
      device: {
        readInfo: async (req) => {
          requests.push(req);
          return { ok: false as const, error: 'PERMISSION_DENIED' as const };
        },
      },
    });
    bridge.setCredentialEntries([
      { id: 1, username: 'op', password: 'A0B', source: 'ocr-computer', state: 'waiting' },
    ]);
    const hook = renderHook(() => useLock(bridge));
    await waitFor(() => expect(hook.result.current.bundle).not.toBeNull());
    act(() => hook.result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    await waitFor(() => expect(hook.result.current.credentialsExhausted).toBe(true));
    const initialCalls = requests.length;

    // Perubahan state saja (waiting -> trying -> rejected) tidak boleh memicu readInfo lagi.
    act(() =>
      bridge.setCredentialEntries([
        { id: 1, username: 'op', password: 'A0B', source: 'ocr-computer', state: 'trying' },
      ]),
    );
    await waitFor(() => expect(hook.result.current.credentialQueue.rows[0]?.state).toBe('trying'));
    act(() =>
      bridge.setCredentialEntries([
        { id: 1, username: 'op', password: 'A0B', source: 'ocr-computer', state: 'rejected' },
      ]),
    );
    await waitFor(() =>
      expect(hook.result.current.credentialQueue.rows[0]?.state).toBe('rejected'),
    );
    expect(requests.length).toBe(initialCalls);

    // Baris baru memicu readInfo tepat sekali.
    act(() =>
      bridge.setCredentialEntries([
        { id: 1, username: 'op', password: 'A0B', source: 'ocr-computer', state: 'rejected' },
        { id: 2, username: 'op', password: 'C1D', source: 'ocr-computer', state: 'waiting' },
      ]),
    );
    await waitFor(() => expect(requests.length).toBe(initialCalls + 1));
  });

  test('attemptSession sama selama terhubung, berubah sesudah ping putus lalu sambung, dan ikut di inject.run', async () => {
    let pingOk = true;
    let shouldFail = true;
    const readReqs: DeviceRequest[] = [];
    const bridge = createFakeBridge({
      device: {
        ping: async () =>
          pingOk ? { ok: true, kind: 'success' as const } : { ok: false, kind: 'timeout' as const },
        readInfo: async (req) => {
          readReqs.push(req);
          if (shouldFail) return { ok: false as const, error: 'PERMISSION_DENIED' as const };
          return {
            ok: true as const,
            info: { model: 'RB941', serial: 'ABC123', country: 'indonesia' },
          };
        },
      },
    });
    const hook = renderHook(() => useLock(bridge));
    await waitFor(() => expect(hook.result.current.bundle).not.toBeNull());
    act(() => hook.result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    await waitFor(() => expect(readReqs.length).toBeGreaterThanOrEqual(1));
    const firstSession = readReqs[0]?.attemptSession;
    expect(firstSession).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

    // Tambah kredensial selama masih terhubung -> attemptSession tetap sama.
    shouldFail = false;
    await act(async () => {
      await hook.result.current.credentialQueue.add({ username: 'op', password: 'Sandi1' });
    });
    await waitFor(() => expect(hook.result.current.state.serial).toBe('ABC123'));
    expect(readReqs.at(-1)?.attemptSession).toBe(firstSession);

    // Inject mengirim attemptSession yang sama.
    await act(async () => {
      hook.result.current.actions.inject();
    });
    await waitFor(() => expect(bridge.injectRequests).toHaveLength(1));
    expect(bridge.injectRequests[0]?.attemptSession).toBe(firstSession);

    // Ping putus lalu sambung lagi -> attemptSession baru.
    pingOk = false;
    await waitFor(() => expect(hook.result.current.state.devicePingable).toBe(false), {
      timeout: 3000,
    });
    const countBeforeReconnect = readReqs.length;
    pingOk = true;
    await waitFor(() => expect(readReqs.length).toBeGreaterThan(countBeforeReconnect), {
      timeout: 3000,
    });
    const nextSession = readReqs.at(-1)?.attemptSession;
    expect(nextSession).toBeTruthy();
    expect(nextSession).not.toBe(firstSession);
  });

  test('jembatan 31 tidak mengirim attemptSession pada readInfo maupun inject.run', async () => {
    const readReqs: DeviceRequest[] = [];
    const bridge = createFakeBridge({
      version: 31,
      device: {
        readInfo: async (req) => {
          readReqs.push(req);
          return {
            ok: true as const,
            info: { model: 'RB941', serial: 'ABC123', country: 'indonesia' },
          };
        },
      },
    });
    const hook = renderHook(() => useLock(bridge));
    await waitFor(() => expect(hook.result.current.bundle).not.toBeNull());
    act(() => hook.result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    await waitFor(() => expect(hook.result.current.state.serial).toBe('ABC123'));
    expect(readReqs[0]).not.toHaveProperty('attemptSession');

    await act(async () => {
      hook.result.current.actions.inject();
    });
    await waitFor(() => expect(bridge.injectRequests).toHaveLength(1));
    expect(bridge.injectRequests[0]).not.toHaveProperty('attemptSession');
  });

  test('OCR menyala + PERMISSION_DENIED tidak membuka dialog otomatis; openCredentials tetap membukanya', async () => {
    const bridge = createFakeBridge({
      device: {
        readInfo: async () => ({
          ok: false as const,
          error: 'PERMISSION_DENIED' as const,
          hint: 'similar-exhausted' as const,
        }),
      },
    });
    const hook = renderHook(() =>
      useCountryLock(bridge, useDraftRows(bridge), null, null, 'single', null, false, true),
    );
    await waitFor(() => expect(hook.result.current.bundle).not.toBeNull());
    act(() => hook.result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    await waitFor(() => expect(hook.result.current.credentialsExhausted).toBe(true));
    expect(hook.result.current.similarExhausted).toBe(true);
    expect(hook.result.current.credentialPrompt).toBeNull();

    act(() => hook.result.current.actions.openCredentials());
    expect(hook.result.current.credentialPrompt).not.toBeNull();
  });
});

describe('perbaikan review OCR (2027-01-02)', () => {
  test('scan yang tiba selagi login berjalan memicu baca ulang sesudah ditolak', async () => {
    let calls = 0;
    const bridge = createFakeBridge({
      device: {
        readInfo: async () => {
          calls += 1;
          if (calls === 1) {
            bridge.setCredentialEntries([
              { id: 1, username: 'op', password: 'BARU', source: 'ocr-computer' },
            ]);
            // Daftar di renderer diperbarui SEBELUM penolakan tiba.
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          return { ok: false as const, error: 'PERMISSION_DENIED' as const };
        },
      },
    });
    const hook = renderHook(() => useLock(bridge));
    await waitFor(() => expect(hook.result.current.bundle).not.toBeNull());
    act(() => hook.result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
    await waitFor(() => expect(calls).toBe(2), { timeout: 4000 });
    await waitFor(() => expect(hook.result.current.credentialsExhausted).toBe(true));
    expect(calls).toBe(2);
  });

  test('scan selagi inject yang sudah dicoba dan ditolak proses utama: status habis, tanpa ajakan Inject lagi', async () => {
    const info = vi.spyOn(toast, 'info');
    const { result, bridge } = await readyToInject({
      inject: {
        run: async () => {
          bridge.setCredentialEntries([
            { id: 9, username: 'op', password: 'BARU', source: 'ocr-computer', state: 'rejected' },
          ]);
          await new Promise((resolve) => setTimeout(resolve, 100));
          return { ok: false, stage: 'failed', message: 'Permission denied (password)' };
        },
      },
    });
    await injectOnce(result);
    expect(result.current.credentialsExhausted).toBe(true);
    expect(info).not.toHaveBeenCalled();
  });

  test('keadaan baris berubah karena percobaan itu sendiri tidak membuat penolakan dianggap basi', async () => {
    const row = { id: 9, username: 'op', password: 'LAMA', source: 'ocr-computer' as const };
    const { result, bridge } = await readyToInject({
      inject: {
        run: async () => {
          bridge.setCredentialEntries([{ ...row, state: 'rejected' }]);
          await new Promise((resolve) => setTimeout(resolve, 100));
          return { ok: false, stage: 'failed', message: 'Permission denied (password)' };
        },
      },
    });
    await act(async () => bridge.setCredentialEntries([{ ...row, state: 'waiting' }]));
    await injectOnce(result);
    expect(result.current.credentialsExhausted).toBe(true);
    expect(result.current.state.injecting).toBe(false);
  });
});
