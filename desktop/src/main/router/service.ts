// Layanan router jump (fase 5a, hanya-baca): satu-satunya pemilik `RouterStatus`. Satu pemeriksaan pada satu waktu:
// probe REST, dan bila router tak terjangkau, dengar MNDP lalu nilai hasilnya. Yang MEMBATALKAN pemeriksaan berjalan
// hanya perubahan masukan (bundel aktif berganti atau jaringan komputer berubah); pemicu lain (berkala, halaman, tombol)
// diabaikan saat sibuk, kalau tidak siklus 60 detik memotong jendela MNDP pasif 65 detik. Sandi dibaca dari bundel tiap
// pemeriksaan, hanya diteruskan ke `probe`, dan tidak disimpan, dicatat, atau dimasukkan ke status.

import { blocksInjectForSync } from '@countrylock/inject-plan';
import { isIpv4 } from '@countrylock/multi/lease';
import {
  type BundleRouterFile,
  judgeRouter,
  type MarkerState,
  type MndpSearch,
  planRouterFiles,
  type RotationOutcome,
  type RouterProbe,
  type RouterStatus,
  routerSyncState,
} from '@countrylock/router';
import type { ClProfile } from '@shared/countrylock-bundle';
import { type readBridgePortBridges, resolveActiveMode, type writeMarker } from './apply-client';
import type { attemptCredentialRotation } from './credential-rotation';
import type { listenMndp } from './mndp-listener';
import type { probeRouter } from './rest-client';
import type { RouterCredentialStore } from './router-credential-store';
import type { RouterSyncOptions, readAndDiff } from './router-sync';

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
  /**
   * C1 (perbaikan final putaran whole-branch, review akhir): penulisan penanda `qc-state` DIAM-DIAM saat probe
   * reguler sukses TAPI penanda menggerbang inject (`blocksInjectForSync`) -- biasanya karena rotasi kredensial
   * baru saja sukses (penanda belum pernah ditulis untuk bundel ini) atau karena konfigurasi memang sudah cocok
   * sejak awal tanpa penanda pernah ditulis. Dipakai HANYA untuk menilai apakah penulisan itu aman (diff bersih);
   * desktop TIDAK menerapkan selisih konfigurasi secara otomatis di jalur ini -- apply tetap manual lewat dialog
   * "Terapkan..." (`ipc.ts`). Lihat dokumentasi lengkap di `runCheck`.
   */
  readAndDiff: typeof readAndDiff;
  /** Tulis penanda `qc-state` (langkah 4, G1) -- dipakai HANYA oleh perbaikan silent-write C1 di atas. */
  writeMarker: typeof writeMarker;
  /** Baca bridge berisi port aktif, untuk `resolveActiveMode` (§5.1) -- dipakai silent-write C1 di atas. */
  readBridgePortBridges: typeof readBridgePortBridges;
  /**
   * Opsi REST router + profil (`RouterSyncOptions` + `profiles`, lihat `router-sync.ts`
   * `routerSyncOptionsFromBundle`) untuk `bundle` yang SAMA yang sedang diperiksa -- `null` bila bundel aktif
   * SUDAH berganti sebelum fungsi ini dipanggil (jangan menulis penanda untuk bundel yang bukan lagi aktif).
   * Dipakai silent-write C1 di atas.
   */
  routerSyncOptionsOf: (bundle: Bundle) => (RouterSyncOptions & { profiles: ClProfile[] }) | null;
  /**
   * I-1 (re-review putaran 2, menggantikan `routerBusy` baca-saja): klaim/lepas mutual exclusion router yang
   * SAMA dengan dialog "Terapkan..." manual (`routerApplyInFlight`, `routerSyncBackupAndApply`/`ipc.ts`) --
   * BUKAN `injecting` di bawah (lihat dokumentasi `IpcHandle.acquireRouterWrite`/`releaseRouterWrite` di
   * `ipc.ts`). Jalur silent-write di atas memanggil `acquireRouterWrite()` SEBAGAI GANTI pemeriksaan baca-saja:
   * `true` = berhasil mengklaim (lanjut menulis, WAJIB `releaseRouterWrite()` di `finally`); `false` = sudah
   * dipegang apply manual, batalkan (anggap belum dicoba -- BUKAN kegagalan untuk backoff, sama prinsipnya
   * dengan M-1/`stale()` di bawah: pembatalan karena kontensi bukan kegagalan).
   */
  acquireRouterWrite: () => boolean;
  /** Lepas klaim `acquireRouterWrite()` di atas -- WAJIB dipanggil `finally`, apa pun hasilnya. */
  releaseRouterWrite: () => void;
  /** null = tak ada bundel aktif. `number` (nomor bundel) ikut dalam kunci masukan bila tersedia. */
  bundle: () => {
    routerIp: string;
    username: string;
    password: string;
    routerHash: string;
    /** Berkas router di bundel; ikut menentukan status sinkron. */
    files: BundleRouterFile[];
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
  /** Lama jendela dengar MNDP pasif; bawaan 65 detik (router menyiarkan tiap 30 detik). Dengan penemuan lewat adapter jendelanya jauh lebih pendek. */
  searchSeconds?: number;
}

export interface RouterService {
  status(): RouterStatus;
  /**
   * Pemicu manual/halaman: diabaikan bila sibuk atau selama inject berjalan. `bypassBackoff: true` (dipakai
   * HANYA oleh "Periksa lagi" manual, `ipc.ts`) melewati jendela backoff rotasi/silent-write SEKALI untuk
   * siklus pemeriksaan ini -- niat operator EKSPLISIT; hasilnya TETAP dicatat ke timestamp backoff seperti
   * biasa untuk siklus berikutnya (lihat dokumentasi lengkap di `runCheck`).
   */
  check(opts?: { bypassBackoff?: boolean }): Promise<RouterStatus>;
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
/**
 * Backoff (C1, perbaikan final putaran whole-branch, review akhir): jendela MINIMUM antara dua percobaan rotasi
 * kredensial (`deps.rotateCredential`) ATAU dua percobaan penulisan penanda diam-diam (lihat dokumentasi di
 * `runCheck`), per `routerIp`, TERPISAH untuk kedua hal itu (dua Map). SENGAJA TIDAK berlaku untuk probe reguler
 * 60 detik itu sendiri (`deps.probe` di `runCheck` selalu berjalan tiap siklus, tanpa backoff) -- hanya langkah
 * TAMBAHAN (percobaan login ganda rotasi, atau percobaan tulis REST silent-write) yang dibatasi, karena keduanya
 * mengirim permintaan REST EKSTRA ke router yang (pada kasus rotasi) berarti percobaan login tambahan. Direset
 * SEKETIKA saat bundel/jaringan berganti (`inputChanged`) atau (hanya backoff ROTASI) saat probe reguler sukses
 * dengan sandi bundel aktif (lihat `runCheck`); dilewati SEKALI oleh `check({ bypassBackoff: true })` (dipakai
 * "Periksa lagi" manual).
 */
const BACKOFF_MS = 5 * 60_000;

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
  /** Backoff (C1): kapan TERAKHIR percobaan rotasi/silent-write dicatat, per `routerIp`. Lihat dokumentasi
   *  `BACKOFF_MS` di atas. */
  const lastRotationAttemptAt = new Map<string, number>();
  const lastSilentMarkerAttemptAt = new Map<string, number>();
  /**
   * S-1/I-2 (re-review putaran 2, lapis KEDUA defense-in-depth), diperbaiki Penting #2 (re-review putaran 2,
   * putaran perbaikan 3): `routerIp` -> KAPAN TERAKHIR jatah bypass-nya dipakai, per map (rotasi dan silent-write
   * TERPISAH, konsisten dengan dua Map di atas) -- BUKAN `Set<string>` lagi. Dengan `Set`, sekali dipakai, jatah
   * bypass TAK PERNAH kedaluwarsa menurut WAKTU (hanya hilang bila `inputChanged`/probe sukses mereset map-nya),
   * sehingga tombol "Periksa lagi" berhenti berfungsi SELAMANYA sampai bundel/jaringan berganti -- padahal brief
   * putaran 2 minta "1 kali per JENDELA backoff" (BACKOFF_MS, berulang secara wajar), bukan "1 kali selamanya".
   * `Map<string, number>` membuat jatah bypass bisa dipakai LAGI begitu `BACKOFF_MS` lewat sejak pemakaian
   * TERAKHIRnya, TANPA bundel/jaringan perlu berganti -- jendela backoff bypass berjalan independen dan paralel
   * dengan jendela backoff normal (`lastRotationAttemptAt`/`lastSilentMarkerAttemptAt`). Direset (dihapus
   * ENTRInya) BERSAMAAN dengan reset backoff biasa untuk `routerIp` itu: bundel/jaringan berganti
   * (`inputChanged`), atau -- HANYA map rotasi -- probe reguler sukses, DAN (Penting #2, gap yang hilang di
   * putaran 2) -- HANYA map silent-write -- silent-write SUKSES menulis penanda (lihat titik reset
   * `lastRotationAttemptAt`/`lastSilentMarkerAttemptAt` di bawah untuk pasangannya masing-masing).
   */
  const rotationBypassUsed = new Map<string, number>();
  const silentBypassUsed = new Map<string, number>();

  /**
   * Hasil `backoffAllows`: `allowed` = percobaan boleh berjalan (lewat timestamp NORMAL yang sudah lewat jendela,
   * ATAU lewat jatah bypass); `usedBypass` = `true` HANYA bila alasannya bypass (timestamp normal BELUM lewat
   * jendela, TAPI jatah bypass -- yang BELUM pernah dipakai, atau jendelanya sendiri sudah lewat -- mengizinkan).
   * Minor #1 (re-review putaran 2, putaran perbaikan 3): fungsi ini SEKARANG BACA-SAJA (tidak menandai/mencatat
   * apa pun) -- SEBELUMNYA ia menandai jatah bypass TERPAKAI SEKETIKA saat dipanggil, SEBELUM memastikan
   * percobaan itu benar-benar akan berjalan (gagal lebih dulu karena timestamp normal sudah mengizinkan sehingga
   * bypass tak diperlukan, `routerSyncOptionsOf` mengembalikan `null`, `acquireRouterWrite()` gagal karena
   * kontensi, atau hasilnya basi/`stale()`) -- jatah bypass terbuang padahal TAK ADA percobaan sungguhan yang
   * terjadi. Pemanggil kini WAJIB mencatat bypass yang BENAR-BENAR dipakai (`usedBypass`) di TITIK YANG SAMA
   * dengan `noteAttempt` (lihat M-1 putaran 2: hanya bila hasil masih relevan/tidak basi), bukan lebih awal.
   *
   * M-3 (re-review putaran 3, dokumentasi): laju MAKSIMAL per `routerIp` per jenis (rotasi, silent-write) =
   * 2 percobaan per jendela `BACKOFF_MS` (5 menit): 1 lewat timestamp normal + 1 lewat jatah bypass ("Periksa
   * lagi" manual). Percobaan bypass ikut memperbarui timestamp normal (pemanggil memanggil `noteAttempt` untuk
   * keduanya), jadi tak ada percobaan ketiga sebelum salah satu jendela lewat. SESUAI MAKSUD, bukan celah.
   */
  function backoffAllows(
    map: Map<string, number>,
    bypassUsed: Map<string, number>,
    routerIp: string,
    bypass: boolean,
  ): { allowed: boolean; usedBypass: boolean } {
    const last = map.get(routerIp);
    if (last === undefined || deps.now() - last >= BACKOFF_MS) {
      // Timestamp normal SUDAH mengizinkan -- bypass tidak dibutuhkan sama sekali untuk percobaan ini, jadi
      // TIDAK dihitung sebagai pemakaian bypass walau `bypass` true (Minor #1: jatah tak boleh terbuang untuk
      // percobaan yang toh akan berjalan tanpa bypass).
      return { allowed: true, usedBypass: false };
    }
    if (!bypass) return { allowed: false, usedBypass: false };
    const lastBypass = bypassUsed.get(routerIp);
    const bypassAllows = lastBypass === undefined || deps.now() - lastBypass >= BACKOFF_MS;
    return { allowed: bypassAllows, usedBypass: bypassAllows };
  }

  function noteAttempt(map: Map<string, number>, routerIp: string): void {
    map.set(routerIp, deps.now());
  }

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
      bundleRouterFiles: bundle?.files ?? [],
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
        verdict.marker ??
        routerSyncState(facts, {
          routerHash: bundle?.routerHash ?? '',
          files: bundle?.files ?? [],
        });
      router = {
        version: facts.version,
        board: facts.board,
        identity: facts.identity,
        marker,
        deviceModeKnown: facts.deviceMode !== null,
        flagged: facts.deviceMode?.flagged === 'true',
        ...(facts.idleDhcpBridges?.length ? { idleDhcpBridges: facts.idleDhcpBridges } : {}),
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

  function runCheck(bypassBackoff = false): Promise<void> {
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
      // Penting #2 (putaran 3): `backoffAllows` kini mengembalikan OBJEK (`{ allowed, usedBypass }`), bukan
      // `boolean` -- SIMPAN hasilnya dan periksa `.allowed` secara eksplisit di kondisi `if` di bawah. Objek
      // SELALU truthy, jadi memakai nilai kembaliannya langsung di kondisi `if` (tanpa `.allowed`) akan selalu
      // lolos tanpa peduli isinya -- bug diam yang HARUS dihindari di titik panggil manapun fungsi ini.
      const rotationGate = backoffAllows(
        lastRotationAttemptAt,
        rotationBypassUsed,
        bundle.routerIp,
        bypassBackoff,
      );
      if (!result.ok && result.outcome === 'auth-failed' && rotationGate.allowed) {
        rotationAttempted = true;
        // S-2 (re-review putaran 2): bangun OBJEK BARU dari pembacaan properti `result.outcome`/`result.detail`
        // satu-satu -- BUKAN meneruskan `result` itu sendiri. Narrowing TypeScript atas `result.outcome ===
        // 'auth-failed'` (baris di atas) hanya mempersempit tipe PEMBACAAN properti itu, TIDAK mempersempit
        // tipe `result` SEBAGAI OBJEK UTUH (keterbatasan TS yang sudah diketahui: narrowing lewat properti
        // SEKUNDER yang bukan diskriminan union -- `ok` adalah diskriminannya, `outcome` bukan -- tak
        // mengubah tipe objek induknya untuk tujuan assignability structural). Murni kosmetik compile-time;
        // nilainya SAMA dengan `result` saat ini, hanya dibangun ulang agar cocok tipe parameter baru
        // `knownFailedProbe` (lihat `credential-rotation.ts`).
        const authFailedProbe: { ok: false; outcome: 'auth-failed'; detail?: 'bad-address' } = {
          ok: false,
          outcome: result.outcome,
          detail: result.detail,
        };
        let rotation: RotationOutcome | null = null;
        try {
          rotation = await deps.rotateCredential(
            {
              host: bundle.routerIp,
              username: bundle.username,
              activePassword: bundle.password,
              routerIdentity: bundle.routerIp,
              signal: own.signal,
              // Minor #11 (perbaikan final putaran whole-branch, review akhir): `result` SUDAH `auth-failed` untuk
              // SANDI dan HOST yang SAMA -- hindari re-probe redundan langkah 1 (lihat dokumentasi
              // `knownFailedProbe` di `credential-rotation.ts`).
              knownFailedProbe: authFailedProbe,
            },
            deps.credentialStore,
            deps.probe,
          );
        } catch {
          rotation = null;
        }
        // M-1 (re-review putaran 2, urutan DIBALIK dari sebelumnya): periksa basi DULU, catat percobaan HANYA
        // bila hasil ini masih relevan untuk bundel/token saat ini. SEBELUMNYA `noteAttempt` dipanggil sebelum
        // `stale()` (REST login sudah terkirim ke router, jadi "regardless hasilnya") -- tapi bila bundel
        // berganti PERSIS selagi `rotateCredential` di atas berjalan untuk `routerIp` yang SAMA, `inputChanged`
        // SUDAH mereset jendela backoff untuk bundel baru itu SEBELUM promise lama ini selesai; menulis ulang
        // timestamp di sini untuk hasil yang basi menahan backoff BARU secara tidak sengaja, melanggar "reset
        // SEKETIKA saat bundel berganti". `stale()` mencakup `mine !== token` (bundel berganti lewat
        // `cancelRunning()`) dan `inputKey(readBundle()) !== runKey` (bundel berganti tanpa pemberitahuan).
        if (stale()) return;
        noteAttempt(lastRotationAttemptAt, bundle.routerIp);
        // Minor #1 (putaran 3): bypass HANYA dicatat SEKARANG, di titik yang SAMA dengan `noteAttempt` normal di
        // atas (bukan lebih awal, di dalam `backoffAllows`) -- dan HANYA bila `rotationGate.usedBypass` benar2
        // true (bypass-lah yang mengizinkan percobaan ini, bukan timestamp normal yang toh sudah mengizinkan).
        if (rotationGate.usedBypass) noteAttempt(rotationBypassUsed, bundle.routerIp);
        // Sticky 'unverified' (C1, perbaikan final putaran whole-branch, review akhir): sekali status jatuh ke
        // 'unverified' (langkah genting: REST melapor sukses TAPI verifikasi gagal -- keadaan paling tak pasti,
        // mungkin router kini tak dapat diautentikasi dengan sandi lama MAUPUN baru), percobaan rotasi
        // BERIKUTNYA yang hasilnya 'unknown-credentials'/'rotation-failed' TIDAK BOLEH menimpanya dengan pesan
        // yang kesannya "lebih ringan" -- operator harus tetap melihat peringatan paling genting sampai
        // SUNGGUH terselesaikan ('rotated'/'unchanged') atau probe reguler sendiri sukses lagi (`result.ok` di
        // bawah, yang membersihkan `lastRotation` sama sekali).
        if (
          lastRotation === 'unverified' &&
          (rotation === 'unknown-credentials' || rotation === 'rotation-failed')
        ) {
          // Dibiarkan: `lastRotation` tetap 'unverified'.
        } else {
          lastRotation = rotation;
        }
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

        // Backoff rotasi (C1, perbaikan final putaran whole-branch, review akhir): sandi bundel SAAT INI
        // terbukti bekerja -- tak ada lagi yang perlu di-backoff untuk ROTASI (beda dengan backoff silent-write
        // di bawah, yang punya alasan terpisah: diff belum bersih atau tulis REST gagal, tak terbukti selesai
        // hanya karena kredensial benar). S-1/I-2 (re-review putaran 2): jatah bypass rotasi ikut direset --
        // probe sukses adalah SATU-SATUNYA pemicu reset map rotasi di luar `inputChanged` (lihat dokumentasi
        // `rotationBypassUsed`/`silentBypassUsed` di atas), jadi jatahnya harus ikut, bukan hanya timestamp.
        lastRotationAttemptAt.delete(bundle.routerIp);
        rotationBypassUsed.delete(bundle.routerIp);

        // C1 (perbaikan final putaran whole-branch, review akhir): penanda `qc-state` BISA basi/hilang/tak
        // terbaca walau konfigurasi (`RouterDiff`) SUDAH cocok -- entah karena rotasi kredensial baru saja
        // sukses (penanda belum pernah ditulis untuk bundel ini) atau karena router memang belum pernah
        // ditandai sama sekali. Tanpa langkah ini, gerbang inject (`blocksInjectForSync`, `inject-plan.ts`)
        // terkunci PERMANEN: dialog "Terapkan..." menampilkan selisih KOSONG (tombol Terapkan nonaktif), jadi
        // operator tak pernah punya jalan menulis penanda lewat jalur manual. Keputusan pemilik 2026-12-13:
        // tulis ulang penanda di sini OTOMATIS dan DIAM-DIAM (tanpa dialog, tanpa cadangan) -- ini hanya
        // menyamakan METADATA KONFIGURASI dengan kenyataan yang SUDAH diverifikasi lewat `RouterDiff.clean`,
        // bukan mengubah konfigurasi fungsional apa pun di router.
        const marker = routerSyncState(result.facts, bundle);
        // Penting #2 (putaran 3): simpan hasil `backoffAllows` (objek, lihat dokumentasi `rotationGate` di atas
        // -- prinsip SAMA di sini, SELALU periksa `.allowed` secara eksplisit, JANGAN memakai objeknya langsung
        // di kondisi `if`).
        const silentGate = backoffAllows(
          lastSilentMarkerAttemptAt,
          silentBypassUsed,
          bundle.routerIp,
          bypassBackoff,
        );
        // Minor #1 (putaran 3): catat percobaan (DAN bypass bila dipakai) di SATU titik dipakai KEEMPAT tempat
        // "anggap gagal" di bawah (diff kotor, GET bridge gagal, writeMarker gagal, catch) -- tetap hanya bila
        // `!stale()` (M-1 putaran 2), DAN hanya menandai `silentBypassUsed` bila `silentGate.usedBypass` benar2
        // true (bypass-lah yang mengizinkan percobaan ini, bukan timestamp normal yang toh sudah mengizinkan).
        const noteSilentAttempt = (): void => {
          if (stale()) return;
          noteAttempt(lastSilentMarkerAttemptAt, bundle.routerIp);
          if (silentGate.usedBypass) noteAttempt(silentBypassUsed, bundle.routerIp);
        };
        // Penanda hanya jujur bila berkas `/temp` juga cocok; mengirim berkas butuh persetujuan operator (dialog).
        const filesClean =
          result.facts.files !== null && planRouterFiles(bundle.files, result.facts.files).clean;
        if (blocksInjectForSync(marker) && filesClean && silentGate.allowed) {
          try {
            const options = deps.routerSyncOptionsOf(bundle);
            if (options !== null) {
              const synced = await deps.readAndDiff({ ...options, signal: own.signal });
              if (!synced.ok || !synced.diff.clean || !synced.files.clean) {
                noteSilentAttempt();
              } else {
                // Bundel aktif BISA berganti (atau layanan berhenti) selama `readAndDiff` di atas berjalan
                // (promise tertunda) -- periksa ULANG bundel SEKARANG (bukan `bundle` yang closure lama) dan
                // `mine === token` SEBELUM menulis apa pun. Tak cocok = TAK dianggap gagal (anggap belum
                // dicoba): tanpa backoff tambahan, siklus berikutnya (dengan bundel/keadaan yang baru) mencoba
                // lagi dari awal.
                const fresh = readBundle();
                const sameBundle =
                  fresh !== null &&
                  fresh.routerIp === bundle.routerIp &&
                  fresh.username === bundle.username &&
                  fresh.password === bundle.password &&
                  fresh.routerHash === bundle.routerHash &&
                  (fresh.number ?? null) === (bundle.number ?? null);
                // I-1 (re-review putaran 2): `deps.acquireRouterWrite()` SEBAGAI GANTI `deps.routerBusy()`
                // baca-saja -- MENGKLAIM mutual exclusion yang SAMA dengan apply manual
                // (`routerSyncBackupAndApply`/`ipc.ts`), bukan hanya membacanya. `false` = sudah dipegang
                // jalur lain: batalkan seperti sebelumnya (anggap belum dicoba, TANPA mencatat sebagai
                // percobaan gagal untuk backoff -- sama prinsipnya dengan M-1: pembatalan karena kontensi
                // bukan kegagalan). `true` = berhasil mengklaim; `releaseRouterWrite()` WAJIB di `finally`
                // supaya terlepas baik sukses, gagal, maupun melempar.
                if (sameBundle && mine === token && deps.acquireRouterWrite()) {
                  try {
                    const creds = {
                      host: bundle.routerIp,
                      username: bundle.username,
                      password: bundle.password,
                      signal: own.signal,
                    };
                    const bridgePorts = await deps.readBridgePortBridges(creds);
                    if (!bridgePorts.ok) {
                      // M-2 (re-review putaran 2): GET `/interface/bridge/port` gagal pada jalur SILENT --
                      // perlakukan sebagai PERCOBAAN GAGAL untuk backoff, JANGAN lanjut menulis penanda
                      // dengan mode diasumsikan `''`. SEBELUMNYA kode ini lanjut ke `writeMarker` dengan
                      // `mode: ''` walau `ok:false`, sehingga gangguan sesaat (satu GET gagal) membuat
                      // penanda ter-"in-sync"-kan dengan mode yang belum sungguh diketahui DAN tak akan
                      // dikoreksi lagi (penanda sudah dianggap sinkron, silent-write tak terpicu lagi).
                      // Jalur MANUAL (`ipc.ts`) TIDAK diubah -- operator di sana menunggu dan dapat mencoba
                      // lagi secara sadar, beda dari jalur silent yang tak terlihat operator.
                      noteSilentAttempt();
                    } else {
                      // Minor #5 (tambahan controller, putaran 3; pola M-1): bundel BISA berganti PERSIS di
                      // jendela sempit antara `readBridgePortBridges` sukses (await di atas) dan `writeMarker`
                      // di bawah -- periksa ULANG `stale()` TEPAT SEBELUM `writeMarker`, bukan hanya sebelum
                      // `readBridgePortBridges`. SEBELUMNYA (putaran 1/2) tanpa pemeriksaan ini: bundel berganti
                      // di jendela ini bisa menulis penanda dengan data bundel LAMA (dampak kecil -- siklus
                      // probe berikutnya akan mengoreksinya -- tapi dicegah di sini sepenuhnya, bukan
                      // dibiarkan). Dianggap belum dicoba (TANPA mencatat backoff), sama prinsipnya dengan
                      // kontensi `acquireRouterWrite()` di atas.
                      if (stale()) return;
                      // Mode (§5.1): bridge PERTAMA (urutan jawaban router) yang cocok profil mana pun
                      // menang -- sama persis pola `routerSyncBackupAndApply` (`ipc.ts`).
                      let mode = '';
                      for (const bridgeName of bridgePorts.bridges) {
                        mode = resolveActiveMode(options.profiles, bridgeName);
                        if (mode !== '') break;
                      }
                      const writeResult = await deps.writeMarker(
                        creds,
                        { bundle: bundle.number ?? 0, routerHash: bundle.routerHash, mode },
                        () => new Date(deps.now()).toISOString(),
                      );
                      if (!writeResult.ok) {
                        noteSilentAttempt();
                      } else {
                        lastSilentMarkerAttemptAt.delete(bundle.routerIp);
                        // Penting #2 (putaran 3, gap yang hilang di putaran 2): silent-write SUKSES menulis
                        // penanda WAJIB JUGA membersihkan entri bypass map silent-write -- putaran 2 sudah
                        // menghapus TIMESTAMP percobaan (baris di atas) tapi lupa menghapus entri
                        // `silentBypassUsed` yang berpasangan; keduanya harus direset BERSAMAAN sesuai niat
                        // aslinya (lihat dokumentasi `rotationBypassUsed`/`silentBypassUsed` di atas).
                        silentBypassUsed.delete(bundle.routerIp);
                        // Reflect SEGERA (siklus INI, tanpa menunggu siklus berikutnya): `status()` membaca
                        // `probe` lewat `markerState`, jadi penanda baru otomatis terlihat TANPA
                        // override/bookkeeping tambahan di `status()`, dan siklus BERIKUTNYA menimpanya lagi
                        // dengan probe nyata seperti biasa (tanpa risiko basi menutupi regresi sungguhan di
                        // masa depan). PENTING: `result` adalah objek yang DIKEMBALIKAN `deps.probe` -- BUKAN
                        // milik fungsi ini untuk diubah (mutasi in-place pada field bersarangnya pernah
                        // membocorkan nilai antar pemeriksaan lewat objek fallback bersama di tes sebelum
                        // diperbaiki, lihat laporan putaran ini). Bangun OBJEK BARU (bukan
                        // `result.facts.marker = ...`) sebelum menimpa `result`.
                        result = {
                          ok: true,
                          facts: {
                            ...result.facts,
                            marker: {
                              readable: true,
                              source: JSON.stringify({
                                v: 1 as const,
                                bundle: bundle.number ?? 0,
                                routerHash: bundle.routerHash,
                                mode,
                                at: new Date(deps.now()).toISOString(),
                              }),
                            },
                          },
                        };
                      }
                    }
                  } finally {
                    deps.releaseRouterWrite();
                  }
                }
              }
            }
          } catch (error) {
            console.error(
              '[router] gagal menulis penanda qc-state diam-diam:',
              String(error).slice(0, 200),
            );
            // M-1 (re-review putaran 2): sama prinsipnya -- hanya catat bila masih relevan.
            noteSilentAttempt();
          }
        }

        // I-1 (re-review putaran 3, putaran perbaikan 4): gerbang basi TERAKHIR sebelum state bersama ditulis
        // (`lastRotation` di bawah, lalu `probe`/`search`/`pending`/`checkedAt` di akhir fungsi). Setelah blok
        // silent-write di atas TAK ADA lagi `await` maupun pemanggilan keluar sampai akhir fungsi, jadi satu
        // pemeriksaan di sini menjaga SEMUA penulisan itu. Dua jalan yang menembusnya tanpa pemeriksaan ini:
        // (1) reentrancy SINKRON: `deps.releaseRouterWrite()` di `finally` atas memicu `onRouterApplyIdle`
        //     (`ipc.ts`) -> `promoteIdleBundle()` -> `clBundles.refresh()` -> `clSync.sessionChanged` ->
        //     `onStatus` -> `router.bundleChanged()` = `inputChanged()` BERFUNGSI INI, semuanya SEBELUM
        //     `releaseRouterWrite()` kembali (token naik, `resultKey` direset/diisi run baru);
        // (2) `bundleChanged()` asinkron yang tiba SELAGI `await deps.writeMarker(...)` di atas tertunda.
        // Tanpa ini run lama menulis probe bundel LAMA ke state yang kini milik bundel baru: bila jendela
        // tersembunyi (`inputChanged` tak memulai run baru, `resultKey` = null = dianggap `fresh` oleh `status()`)
        // hasil basi itu bahkan BERTAHAN sampai pemeriksaan terjadwal berikutnya. Basi = keluar tanpa menulis;
        // run baru (atau jadwal berikutnya) yang menulis. Sengaja TIDAK menunda sinyal idle (`queueMicrotask`)
        // di `ipc.ts`: itu tak menutup jalan (2) dan mengubah kontrak sinkron `releaseRouterWrite()` (lihat
        // laporan putaran 4).
        if (stale()) return;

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
          found = await deps.listen({
            seconds: searchSeconds,
            routerIp: bundle.routerIp,
            signal: own.signal,
          });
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
    // Backoff (C1, perbaikan final putaran whole-branch, review akhir): bundel/jaringan berganti = asumsi lama
    // tak lagi berlaku -- reset jendela backoff untuk router yang SEKARANG aktif (bila ada), supaya operator
    // yang baru mengganti bundel/jaringan mendapat percobaan segera, bukan menunggu jendela lama yang terhitung
    // untuk situasi yang sudah tak berlaku. `readBundle()` di sini membaca bundel BARU (fungsi ini dipanggil
    // SETELAH pertukaran bundel/jaringan sungguhan terjadi, lihat `bundleChanged`/`networkChanged`).
    const current = readBundle();
    if (current !== null) {
      lastRotationAttemptAt.delete(current.routerIp);
      lastSilentMarkerAttemptAt.delete(current.routerIp);
      // S-1/I-2 (re-review putaran 2): jatah bypass KEDUA map ikut direset -- bundel/jaringan berganti
      // adalah salah satu DUA pemicu reset yang disebut dokumentasi `rotationBypassUsed`/`silentBypassUsed`.
      rotationBypassUsed.delete(current.routerIp);
      silentBypassUsed.delete(current.routerIp);
    }
    emit();
    // Hanya bila jendela terlihat dan tak ada inject/Multi: selebihnya `checking` menunggu pemeriksaan renderer (fokus).
    if (autoEligible()) void runCheck();
    else schedule();
  }

  async function check(opts?: { bypassBackoff?: boolean }): Promise<RouterStatus> {
    if (inflight) return status();
    if (flag(deps.injecting, true)) return status();
    await runCheck(opts?.bypassBackoff ?? false);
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
