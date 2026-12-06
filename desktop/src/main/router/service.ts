// Layanan router jump (fase 5a, hanya-baca): satu-satunya pemilik `RouterStatus`. Satu pemeriksaan pada satu waktu:
// probe REST, dan bila router tak terjangkau, dengar MNDP lalu nilai hasilnya. Yang MEMBATALKAN pemeriksaan berjalan
// hanya perubahan masukan (bundel aktif berganti atau jaringan komputer berubah); pemicu lain (berkala, halaman, tombol)
// diabaikan saat sibuk, kalau tidak siklus 60 detik memotong jendela MNDP 65 detik. Sandi dibaca dari bundel tiap
// pemeriksaan, hanya diteruskan ke `probe`, dan tidak disimpan, dicatat, atau dimasukkan ke status.

import { isIpv4 } from '@countrylock/multi/lease';
import {
  judgeRouter,
  type MarkerState,
  type MndpSearch,
  markerState,
  type RouterProbe,
  type RouterStatus,
} from '@countrylock/router';
import type { listenMndp } from './mndp-listener';
import type { probeRouter } from './rest-client';

export interface RouterServiceDeps {
  probe: typeof probeRouter;
  listen: typeof listenMndp;
  /** null = tak ada bundel aktif. */
  bundle: () => { routerIp: string; username: string; password: string; routerHash: string } | null;
  /** true bila verdict jaringan ok atau unavailable yang dipintas. */
  networkReady: () => boolean;
  /** true saat inject tunggal atau Multi berjalan. */
  injecting: () => boolean;
  windowVisible: () => boolean;
  now: () => number;
  /** Selang pemeriksaan berkala sejak pemeriksaan sebelumnya SELESAI; bawaan 60 detik. */
  periodMs?: number;
  /** Lama jendela dengar MNDP; bawaan 65 detik (router menyiarkan tiap 30 detik). */
  searchSeconds?: number;
}

export interface RouterService {
  status(): RouterStatus;
  /** Pemicu manual/halaman: diabaikan bila sibuk atau selama inject berjalan. */
  check(): Promise<RouterStatus>;
  /** Bundel aktif berganti: membatalkan yang berjalan, lalu memeriksa ulang bila jaringan siap. */
  bundleChanged(): void;
  /** Verdict jaringan berubah: membatalkan yang berjalan, lalu memeriksa bila jaringan siap. */
  networkChanged(): void;
  onChange(cb: (status: RouterStatus) => void): () => void;
  start(): void;
  stop(): void;
}

const DEFAULT_PERIOD_MS = 60_000;
const DEFAULT_SEARCH_SECONDS = 65;

type Bundle = NonNullable<ReturnType<RouterServiceDeps['bundle']>>;

export function createRouterService(deps: RouterServiceDeps): RouterService {
  const periodMs = deps.periodMs ?? DEFAULT_PERIOD_MS;
  const searchSeconds = deps.searchSeconds ?? DEFAULT_SEARCH_SECONDS;
  const listeners = new Set<(status: RouterStatus) => void>();

  /** Pemeriksaan pertama untuk masukan saat ini belum selesai. */
  let pending = true;
  let searching = false;
  let probe: RouterProbe | null = null;
  let search: MndpSearch | null = null;
  let checkedAt: number | null = null;
  let inflight: Promise<void> | null = null;
  let controller: AbortController | null = null;
  /** Naik tiap pemeriksaan dibatalkan atau dimulai: hasil dengan token lama dibuang. */
  let token = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let started = false;
  let stopped = false;
  let lastKey = '';

  function readBundle(): Bundle | null {
    try {
      return deps.bundle();
    } catch {
      return null;
    }
  }

  function networkReady(): boolean {
    try {
      return deps.networkReady();
    } catch {
      return false;
    }
  }

  function flag(read: () => boolean, fallback: boolean): boolean {
    try {
      return read();
    } catch {
      return fallback;
    }
  }

  function status(): RouterStatus {
    const bundle = readBundle();
    const verdict = judgeRouter({
      hasBundle: bundle !== null,
      networkReady: networkReady(),
      pending,
      searching,
      routerIp: bundle?.routerIp ?? '',
      bundleRouterHash: bundle?.routerHash ?? '',
      probe,
      search,
    });
    let router: RouterStatus['router'] = null;
    if (
      (verdict.kind === 'ok' ||
        verdict.kind === 'device-restricted' ||
        verdict.kind === 'not-v7') &&
      probe?.ok
    ) {
      const { facts } = probe;
      const marker: MarkerState =
        verdict.marker ?? markerState(facts.marker, bundle?.routerHash ?? '');
      router = {
        version: facts.version,
        board: facts.board,
        identity: facts.identity,
        marker,
        deviceModeKnown: facts.deviceMode !== null,
        flagged: facts.deviceMode?.flagged === 'true',
      };
    }
    return {
      verdict: { kind: verdict.kind, message: verdict.message },
      router,
      found: verdict.found.map((d) => ({
        identity: d.identity,
        board: d.board,
        addresses: [...d.addresses],
      })),
      checkedAt,
      busy: inflight !== null,
    };
  }

  function emit(): void {
    const current = status();
    // `checkedAt` tak ikut pembanding: pemeriksaan berkala yang hasilnya sama tidak membangunkan renderer.
    const key = JSON.stringify({ ...current, checkedAt: null });
    if (key === lastKey) return;
    lastKey = key;
    for (const cb of [...listeners]) {
      try {
        cb(current);
      } catch {
        // Pendengar yang melempar tidak boleh mengganggu layanan.
      }
    }
  }

  function clearTimer(): void {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  /** Jadwal berikutnya dihitung dari SEKARANG (sesudah pemeriksaan selesai), bukan interval tetap. */
  function schedule(): void {
    clearTimer();
    if (!started || stopped) return;
    timer = setTimeout(periodic, periodMs);
    timer.unref?.();
  }

  function periodic(): void {
    timer = null;
    const eligible =
      readBundle() !== null &&
      networkReady() &&
      flag(deps.windowVisible, false) &&
      !flag(deps.injecting, true) &&
      inflight === null;
    if (eligible) void runCheck();
    else schedule();
  }

  /** Membatalkan pemeriksaan berjalan dan membuang masukan lama; hasil yang terlambat tak menimpa. */
  function cancelRunning(): void {
    token += 1;
    controller?.abort();
    controller = null;
    inflight = null;
    searching = false;
  }

  function runCheck(): Promise<void> {
    if (inflight) return inflight;
    const bundle = readBundle();
    if (bundle === null || !networkReady() || stopped) return Promise.resolve();

    clearTimer();
    const mine = ++token;
    const own = new AbortController();
    controller = own;
    const stale = (): boolean => mine !== token;

    const run = (async () => {
      let result: RouterProbe;
      try {
        // Alamat yang bukan IPv4 sah tak pernah sampai ke jaringan: `probe` hanya dipanggil dengan host tervalidasi.
        result = isIpv4(bundle.routerIp)
          ? await deps.probe({
              host: bundle.routerIp,
              username: bundle.username,
              password: bundle.password,
            })
          : { ok: false, outcome: 'unavailable' };
      } catch {
        result = { ok: false, outcome: 'unavailable' };
      }
      if (stale()) return;

      let found: MndpSearch | null = null;
      if (!result.ok && result.outcome === 'unreachable') {
        probe = result;
        search = null;
        // `pending` mengalahkan `searching` di penilai, jadi pemeriksaan pertama dianggap selesai saat pencarian dimulai.
        pending = false;
        searching = true;
        emit();
        try {
          found = await deps.listen({ seconds: searchSeconds, signal: own.signal });
        } catch {
          found = { listening: false, devices: [] };
        }
        if (stale()) return;
      }
      probe = result;
      search = found;
      searching = false;
      pending = false;
      checkedAt = deps.now();
    })();

    const tracked = run
      .catch(() => undefined)
      .then(() => {
        if (mine !== token) return;
        inflight = null;
        controller = null;
        searching = false;
        emit();
        schedule();
      });
    inflight = tracked;
    emit();
    return tracked;
  }

  /** Masukan berubah (bundel/jaringan): buang hasil lama, tampilkan `checking`, lalu periksa bila siap. */
  function inputChanged(): void {
    if (stopped) return;
    cancelRunning();
    probe = null;
    search = null;
    pending = true;
    checkedAt = null;
    emit();
    if (readBundle() !== null && networkReady()) void runCheck();
    else schedule();
  }

  async function check(): Promise<RouterStatus> {
    if (inflight) return status();
    if (flag(deps.injecting, true)) return status();
    await runCheck();
    return status();
  }

  return {
    status,
    check,
    bundleChanged: inputChanged,
    networkChanged: inputChanged,
    onChange(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    start() {
      if (started || stopped) return;
      started = true;
      if (readBundle() !== null && networkReady() && !flag(deps.injecting, true)) {
        void runCheck();
      } else {
        schedule();
      }
    },
    stop() {
      stopped = true;
      started = false;
      clearTimer();
      cancelRunning();
    },
  };
}
