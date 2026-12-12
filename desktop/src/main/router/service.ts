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
  type RotationOutcome,
  type RouterProbe,
  type RouterStatus,
} from '@countrylock/router';
import type { attemptCredentialRotation } from './credential-rotation';
import type { listenMndp } from './mndp-listener';
import type { probeRouter } from './rest-client';
import type { RouterCredentialStore } from './router-credential-store';

export interface RouterServiceDeps {
  probe: typeof probeRouter;
  listen: typeof listenMndp;
  /** Penyimpanan lokal sandi router (Task 2); dibagi dengan `rotateCredential`. */
  credentialStore: RouterCredentialStore;
  /**
   * Rotasi kredensial otomatis (langkah 4, urutan anti-lockout): dipanggil `runCheck` SETELAH `probe` gagal
   * `auth-failed` menggunakan sandi bundel aktif (lihat titik panggilan di `runCheck`). Disuntik (bukan dipanggil
   * langsung) persis pola `probe`/`listen`, agar tes dapat memalsukannya.
   */
  rotateCredential: typeof attemptCredentialRotation;
  /** null = tak ada bundel aktif. `number` (nomor bundel) ikut dalam kunci masukan bila tersedia. */
  bundle: () => {
    routerIp: string;
    username: string;
    password: string;
    routerHash: string;
    number?: number;
  } | null;
  /** true bila verdict jaringan ok atau unavailable yang dipintas. */
  networkReady: () => boolean;
  /** true saat inject tunggal atau Multi berjalan (pemeriksaan otomatis dan manual ditunda). */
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
  /** Inject/Multi mulai atau selesai: `paused` di status dihitung ulang dan diumumkan bila berubah. */
  injectionChanged(): void;
  onChange(cb: (status: RouterStatus) => void): () => void;
  start(): void;
  stop(): void;
}

const DEFAULT_PERIOD_MS = 60_000;
const DEFAULT_SEARCH_SECONDS = 65;
/** Jeda pemeriksaan ulang sesudah masukan berubah diam-diam saat belum boleh memeriksa (jendela tersembunyi, inject). */
const RECHECK_DELAY_MS = 1000;

type Bundle = NonNullable<ReturnType<RouterServiceDeps['bundle']>>;

/**
 * Kunci masukan sebuah pemeriksaan (tanpa sandi): hasil milik kunci lain tak boleh dinilai terhadap bundel yang sekarang
 * (fakta router A tak boleh dibandingkan dengan hash router bundel B).
 */
function inputKey(bundle: Bundle | null): string | null {
  return bundle === null
    ? null
    : `${bundle.number ?? ''}|${bundle.routerIp}|${bundle.username}|${bundle.routerHash}`;
}

export function createRouterService(deps: RouterServiceDeps): RouterService {
  const periodMs = deps.periodMs ?? DEFAULT_PERIOD_MS;
  const searchSeconds = deps.searchSeconds ?? DEFAULT_SEARCH_SECONDS;
  const listeners = new Set<(status: RouterStatus) => void>();

  /** Pemeriksaan pertama untuk masukan saat ini belum selesai. */
  let pending = true;
  let searching = false;
  let probe: RouterProbe | null = null;
  let search: MndpSearch | null = null;
  /** Kunci masukan pemilik `probe`/`search`/`pending`; null = belum ada. */
  let resultKey: string | null = null;
  /** Hasil rotasi kredensial TERAKHIR (langkah 4) untuk bundel (`resultKey`) saat ini; `null` = belum pernah
   *  dicoba, atau SUDAH BERAKHIR: probe reguler untuk bundel ini kini sukses lagi (lihat `runCheck`, cabang
   *  `result.ok` -- begitu sandi bundel aktif terbukti bekerja, peringatan rotasi siklus sebelumnya sudah basi
   *  dan dihapus). Direset bersamaan dengan `probe`/`search` DI MANA PUN keduanya direset (`resetResult`,
   *  `inputChanged`, cabang ganti-kunci di `runCheck`) -- hasil milik bundel lama tak boleh terus tampil untuk
   *  bundel baru. */
  let lastRotation: RotationOutcome | null = null;
  let checkedAt: number | null = null;
  let inflight: Promise<void> | null = null;
  let controller: AbortController | null = null;
  /** Naik tiap pemeriksaan dibatalkan atau dimulai: hasil dengan token lama dibuang. */
  let token = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let started = false;
  let stopped = false;
  let lastKey = '';
  /** Kunci masukan pemeriksaan yang sedang berjalan; null bila tak ada. */
  let activeRunKey: string | null = null;
  /** Nilai `paused` yang terakhir dilaporkan `status()`; `injectionChanged()` hanya bereaksi bila nilainya berubah. */
  let reportedPaused: boolean | null = null;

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
    reconcile();
    const bundle = readBundle();
    // Hasil milik masukan lain (bundel berganti tanpa pemberitahuan) dianggap belum ada: `checking`.
    const fresh = resultKey === null || resultKey === inputKey(bundle);
    const verdict = judgeRouter({
      hasBundle: bundle !== null,
      networkReady: networkReady(),
      pending: fresh ? pending : true,
      searching: fresh && searching,
      routerIp: bundle?.routerIp ?? '',
      bundleRouterHash: bundle?.routerHash ?? '',
      probe: fresh ? probe : null,
      search: fresh ? search : null,
    });
    let router: RouterStatus['router'] = null;
    if (
      (verdict.kind === 'ok' ||
        verdict.kind === 'device-restricted' ||
        verdict.kind === 'not-v7') &&
      fresh &&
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
    const paused = flag(deps.injecting, true);
    reportedPaused = paused;
    const result: RouterStatus = {
      verdict: { kind: verdict.kind, message: verdict.message },
      router,
      found: verdict.found.map((d) => ({
        identity: d.identity,
        board: d.board,
        addresses: [...d.addresses],
      })),
      checkedAt,
      busy: inflight !== null,
      paused,
    };
    // Hasil milik masukan lain (bundel berganti tanpa pemberitahuan) dianggap belum ada, sama seperti
    // `probe`/`search` di atas (lihat `fresh`); `rotation` di LUAR `router` (yang `null` saat `auth-failed`,
    // persis keadaan yang memicu rotasi) supaya pesan rotasi tetap tampil walau `router` sendiri `null`.
    if (fresh && lastRotation !== null) result.rotation = lastRotation;
    return result;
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
  function schedule(delayMs: number = periodMs): void {
    clearTimer();
    if (!started || stopped) return;
    timer = setTimeout(periodic, delayMs);
    timer.unref?.();
  }

  /** Pemeriksaan otomatis (berkala, masukan berubah, start) hanya bila ada bundel, jaringan siap, jendela terlihat, tanpa inject. */
  function autoEligible(): boolean {
    return (
      readBundle() !== null &&
      networkReady() &&
      flag(deps.windowVisible, false) &&
      !flag(deps.injecting, true)
    );
  }

  function periodic(): void {
    timer = null;
    if (autoEligible() && inflight === null) void runCheck();
    else schedule();
  }

  /** Membatalkan pemeriksaan berjalan dan membuang masukan lama; hasil yang terlambat tak menimpa. */
  function cancelRunning(): void {
    token += 1;
    controller?.abort();
    controller = null;
    inflight = null;
    activeRunKey = null;
    searching = false;
  }

  function resetResult(): void {
    probe = null;
    search = null;
    resultKey = null;
    pending = true;
    checkedAt = null;
    lastRotation = null;
  }

  /** Masukan berubah tanpa `bundleChanged()`: tampilkan `checking`, lalu periksa bila boleh, selain itu jadwalkan sebentar lagi. */
  function recheckAfterSilentChange(): void {
    if (stopped) return;
    emit();
    if (autoEligible()) void runCheck();
    else schedule(RECHECK_DELAY_MS);
  }

  /**
   * Pemeriksaan yang berjalan milik bundel yang sudah tak berlaku (berganti tanpa pemberitahuan): batalkan (probe dan
   * pencarian MNDP berhenti, kredensial lama tak terus mengalir) dan periksa ulang dengan bundel yang sekarang.
   */
  function reconcile(): void {
    if (inflight === null || activeRunKey === null || stopped) return;
    if (inputKey(readBundle()) === activeRunKey) return;
    cancelRunning();
    resetResult();
    queueMicrotask(recheckAfterSilentChange);
  }

  function runCheck(): Promise<void> {
    if (inflight) return inflight;
    const bundle = readBundle();
    if (bundle === null || !networkReady() || stopped) return Promise.resolve();

    clearTimer();
    const mine = ++token;
    const own = new AbortController();
    controller = own;
    const runKey = inputKey(bundle);
    // Hasil lama milik masukan lain dibuang sebelum yang baru berjalan.
    if (resultKey !== runKey) {
      probe = null;
      search = null;
      pending = true;
      checkedAt = null;
      lastRotation = null;
    }
    resultKey = runKey;
    activeRunKey = runKey;
    // Masukan berubah selama pemeriksaan (bundel tanpa pemberitahuan) = hasilnya bukan untuk bundel sekarang.
    const stale = (): boolean => mine !== token || inputKey(readBundle()) !== runKey;

    const run = (async () => {
      let result: RouterProbe;
      try {
        // Alamat yang bukan IPv4 sah tak pernah sampai ke jaringan: `probe` hanya dipanggil dengan host tervalidasi.
        result = isIpv4(bundle.routerIp)
          ? await deps.probe({
              host: bundle.routerIp,
              username: bundle.username,
              password: bundle.password,
              signal: own.signal,
            })
          : { ok: false, outcome: 'unavailable', detail: 'bad-address' };
      } catch {
        result = { ok: false, outcome: 'unavailable' };
      }
      if (stale()) return;
      // Dibatalkan pemanggil: bukan keadaan router, jadi tak memulai pencarian MNDP dan tak disimpan.
      if (!result.ok && result.outcome === 'cancelled') return;

      // Langkah 4 (rotasi kredensial, urutan anti-lockout): probe GAGAL karena sandi bundel aktif ditolak router
      // -- coba pulihkan otomatis SEBELUM menyimpan `result` sebagai hasil akhir. `rotateCredential` sendiri tak
      // pernah melempar (lihat `credential-rotation.ts`), tapi dibungkus try/catch lagi di sini: kegagalan rotasi
      // TAK PERNAH boleh menjatuhkan pemeriksaan router itu sendiri.
      let rotationAttempted = false;
      if (!result.ok && result.outcome === 'auth-failed') {
        rotationAttempted = true;
        let rotation: RotationOutcome | null = null;
        try {
          rotation = await deps.rotateCredential(
            {
              host: bundle.routerIp,
              username: bundle.username,
              activePassword: bundle.password,
              routerIdentity: bundle.routerIp,
              signal: own.signal,
            },
            deps.credentialStore,
            deps.probe,
          );
        } catch {
          rotation = null;
        }
        if (stale()) return;
        lastRotation = rotation;
        if (rotation === 'unchanged' || rotation === 'rotated') {
          // Sandi bundel aktif kini TERBUKTI bekerja (diverifikasi `attemptCredentialRotation` sendiri lewat
          // probe REST SEKETIKA) -- probe ulang SEKALI supaya status tak terus menunjukkan `auth-failed` yang
          // sudah basi sampai siklus pemeriksaan berikutnya (hingga 60 detik). Re-probe gagal (jaringan
          // berubah lagi di antaranya) = biarkan `result` (auth-failed lama) apa adanya; siklus berikutnya
          // yang memperbaikinya.
          try {
            const reProbe = await deps.probe({
              host: bundle.routerIp,
              username: bundle.username,
              password: bundle.password,
              signal: own.signal,
            });
            if (!stale()) result = reProbe;
          } catch {
            // Dibiarkan: `result` tetap yang lama.
          }
          if (stale()) return;
        }
      }

      // Isi cache kredensial (Task 2) dari probe yang SEDANG sukses -- bukan hanya di dalam rotasi sendiri.
      // Tanpa ini, cache tak akan pernah terisi selama operasi normal (probe reguler tak pernah memanggil
      // `rotateCredential`), sehingga pertama kali bundel berganti sandi (dan router sungguhan belum tahu
      // sandi baru itu), langkah 2 `attemptCredentialRotation` akan selalu menemukan cache KOSONG dan berhenti
      // di `'unknown-credentials'` -- padahal sandi yang baru terbukti bekerja (yang sekarang berganti) adalah
      // TEPAT sandi yang semestinya tersedia untuk dicoba. Ditemukan lewat `advisor` setelah draf pertama,
      // dibuktikan dulu lewat tes sebelum diperbaiki (lihat laporan Task 3). Hanya menulis bila BEDA dari yang
      // tersimpan (bukan tiap 60 detik -- `RouterCredentialStore.set` menulis ulang seluruh berkas terenkripsi).
      // Dibungkus try/catch: galat disk tak boleh menjatuhkan pemeriksaan router ini.
      if (result.ok) {
        try {
          const cached = deps.credentialStore.get(bundle.routerIp);
          if (cached === null || cached.password !== bundle.password) {
            deps.credentialStore.set(bundle.routerIp, {
              password: bundle.password,
              at: new Date(deps.now()).toISOString(),
            });
          }
        } catch {
          // Dibiarkan: kegagalan menulis cache tak boleh menjatuhkan pemeriksaan router ini.
        }
        // Sandi bundel SAAT INI terbukti bekerja TANPA rotasi di siklus INI -- peringatan rotasi (bila ada)
        // pasti milik SIKLUS SEBELUMNYA (mis. 'rotation-failed'/'unverified' yang tak kunjung pulih sendiri)
        // dan sudah basi, konsisten dengan `router`/`verdict` yang juga mencerminkan keadaan TERKINI. BUKAN
        // ditulis null begitu saja di sini bila rotasi BARU SAJA berjalan di siklus ini (`rotationAttempted`):
        // itu akan langsung menimpa `lastRotation = rotation` yang baru ditulis beberapa baris di atas,
        // membuat `'unchanged'`/`'rotated'` tak pernah teramati sama sekali oleh `status()`.
        if (!rotationAttempted) lastRotation = null;
      }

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
        activeRunKey = null;
        searching = false;
        // Masukan berubah selama pemeriksaan tanpa pemberitahuan: hasilnya dibuang; periksa ulang (tak menunggu tik 60 dtk).
        if (inputKey(readBundle()) !== runKey) {
          own.abort();
          resetResult();
          recheckAfterSilentChange();
          return;
        }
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
    resultKey = null;
    pending = true;
    checkedAt = null;
    lastRotation = null;
    emit();
    // Hanya bila jendela terlihat dan tak ada inject/Multi: selebihnya `checking` menunggu pemeriksaan renderer (fokus).
    if (autoEligible()) void runCheck();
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
    injectionChanged() {
      // Dipanggil di tiap emit snapshot Multi dan progres inject: hanya berarti bila nilai `injecting()` berubah.
      if (flag(deps.injecting, true) === reportedPaused) return;
      emit();
    },
    onChange(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    start() {
      if (started || stopped) return;
      started = true;
      if (autoEligible()) {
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
