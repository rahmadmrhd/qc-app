import { useMemo, useSyncExternalStore } from 'react';
import {
  getOutdatedLevel,
  isBuildChanged,
  subscribeBuildChanged,
  subscribeOutdated,
} from './client-outdated';
import { countCached, loadPrecacheKeys } from './download-progress';
import { isSafeToReload } from './safe-reload';
import { hasUnsavedChanges } from './unsaved-changes';

/** Bentuk `registerSW` dari `virtual:pwa-register` yang dipakai di sini (disuntik agar mudah dites). */
export type RegisterSW = (options: {
  immediate?: boolean;
  onNeedReload?: () => void;
  onNeedRefresh?: () => void;
  onRegisteredSW?: (swUrl: string, registration: ServiceWorkerRegistration | undefined) => void;
  onRegisterError?: (error: unknown) => void;
}) => (reloadPage?: boolean) => Promise<void>;

const DEFAULT_INTERVAL_MS = 30 * 60_000;
// FR-P11: pemeriksaan berkala paling jarang tiap 1 jam.
const MAX_INTERVAL_MS = 60 * 60_000;
// Pemeriksaan karena fokus/visibilitas yang berdekatan dilipat menjadi satu.
const EVENT_CHECK_DEBOUNCE_MS = 2_000;
// Batas menunggu SW baru yang masih dipasang TANPA kemajuan unduhan sebelum menyerah dan memuat ulang halaman.
const INSTALL_WAIT_MS = 15_000;
// Jeda membaca kemajuan unduhan SW baru.
const PROGRESS_POLL_MS = 1_000;
// `location.reload()` yang tidak berpindah halaman selama ini berarti dibatalkan lewat dialog "Tinggalkan situs?".
const RELOAD_CANCELLED_MS = 5_000;
// Batas menunggu SW yang sudah diminta aktif mengambil alih halaman (controllerchange) sebelum memuat ulang saja.
const ACTIVATE_WAIT_MS = 10_000;
// Chrome menahan SW lama tanpa batas bila ada permintaan masuk di sela SKIP_WAITING dan pergantian (terukur 2026-12-25);
// pemicu otomatis (pindah halaman, tab terlihat) selalu disusul permintaan, jadi ditunggu reda dulu.
// shortcut: jeda tetap, bukan deteksi permintaan; yang tetap bertabrakan diselesaikan `HELD_BUILD_KEY`.
const QUIET_WAIT_MS = 1_500;
// Id build halaman yang dimuat ulang selagi SW barunya masih tertahan. Muat ulang itu melepas SW lama, tetapi isinya
// masih versi lama: halaman berikutnya yang ber-id sama memuat ulang sekali lagi.
const HELD_BUILD_KEY = 'qc-pwa-held-build';
// Muat ulang kedua itu hanya selagi halaman baru dibuka; sesudahnya pengguna mungkin sudah bekerja (FR-P12).
const HELD_RELOAD_WINDOW_MS = 15_000;
// Pemulihan cangkang basi (halaman rusak, tak ada SW baru): batas menunggu hasil `registration.update()`, dan batas
// pembersihan (unregister + hapus cache) sebelum memuat ulang saja.
const RECOVER_UPDATE_WAIT_MS = 8_000;
const RECOVER_PURGE_WAIT_MS = 5_000;
// Batas menunggu jawaban `/api/ping` sebelum pembersihan itu (di luar jatah waktunya).
const RECOVER_PING_WAIT_MS = 10_000;
// Pembatas lintas muat ulang: setelah muat ulang otomatis, tidak mengulang otomatis dalam jendela ini (cegah loop bila
// SW baru tak kunjung mengambil alih); spanduk yang tampil.
const AUTO_RELOAD_GUARD_KEY = 'qc-pwa-auto-reload';
const AUTO_RELOAD_GUARD_MS = 60_000;
// Penanda "macet" tanpa kedaluwarsa: percobaan otomatis berakhir di batas waktu (SW baru tak mengambil alih). Selama
// ada, hanya spanduk; dihapus saat halaman dimuat tanpa SW menunggu.
const AUTO_STUCK_KEY = 'qc-pwa-auto-stuck';

let needRefresh = false;
let updateSW: ((reloadPage?: boolean) => Promise<void>) | undefined;
let currentWin: Window | undefined;
let currentRegistration: ServiceWorkerRegistration | undefined;
// Hanya tab yang pengguna menekan "Muat ulang" boleh dimuat ulang; tab lain menunggu persetujuannya sendiri.
let reloadRequested = false;
// Memeriksa pembaruan registrasi yang terpakai (no-op bila belum ada); diisi startPwaUpdates.
let runCheck: () => void = () => undefined;
// `registration.update()` milik kita sedang berjalan: belum diketahui ada SW baru atau tidak.
let checking = false;
// SW baru terakhir gagal dipasang (mis. penyimpanan penuh): pembaruan diam-diam tidak akan selesai sendiri.
let installFailed = false;
// Kemajuan unduhan SW yang sedang dipasang: jumlah berkas tersimpan dan persennya (undefined = belum/tidak terukur).
let downloadedFiles = 0;
let downloadPercent: number | undefined;
// SW yang spanduk unduhannya disembunyikan pengguna; unduhan versi berikutnya punya SW lain sehingga tampil lagi.
let hiddenWorker: ServiceWorker | undefined;
// Pembatal penunggu yang berjalan (SW baru masih dipasang, atau menunggu SW mengambil alih). Terisi = "pending":
// tombol Muat ulang menampilkan umpan balik, klik ulang diabaikan, dan pembersih membatalkannya.
let cancelPending: (() => void) | undefined;
// Memulai ulang jeda `QUIET_WAIT_MS` yang sedang berjalan (pindah halaman lagi = permintaan baru lagi).
let restartQuiet: (() => void) | undefined;
// Batas waktu `finishHeldReload` pada halaman ini (epoch ms).
let heldReloadUntil = 0;
// Muat ulang OTOMATIS bila aman (keputusan pemilik 2026-11-13): hanya pada pemicu (pindah halaman, tab kembali
// terlihat), satu percobaan per versi, lalu spanduk.
// Halaman rusak (galat muat potongan): spanduk tampil walau aman.
let urgent = false;
// Percobaan otomatis sudah dilakukan pada halaman ini (satu percobaan per versi: setiap pemuatan halaman memuat
// satu versi, dan muat ulang yang berhasil membuang keadaan ini).
let autoAttempted = false;
// Sampai kapan percobaan otomatis diblokir oleh pembatas lintas muat ulang (epoch ms).
let autoGuardUntil = 0;
// Penanda macet dari muat ulang otomatis sebelumnya masih berlaku.
let autoStuck = false;
// sessionStorage tak dapat dipakai (tidak ada atau melempar): pembatas tak dapat dijamin, jadi hanya spanduk.
let autoStorageUnavailable = false;
// Muat ulang yang sedang menunggu dimulai otomatis (spanduk disembunyikan selama itu, kecuali halaman rusak).
let autoInitiated = false;
// Hindari memuat ulang dua kali untuk satu peristiwa (pendengar controllerchange sendiri + onNeedReload pustaka).
let reloading = false;
// Satu langganan tingkat `outdated`: `startPwaUpdates` yang dipanggil ulang mengganti, bukan menumpuk.
let offOutdatedWatch: (() => void) | undefined;
let offBuildWatch: (() => void) | undefined;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function markNeedRefresh(): void {
  if (needRefresh) return;
  needRefresh = true;
  emit();
}

function markUrgent(): void {
  if (urgent) return;
  urgent = true;
  emit();
}

/** SW baru masih mengunduh berkasnya: memuat ulang sekarang hanya membuka versi lama lagi. */
function isDownloading(): boolean {
  // `state` ikut diperiksa: saat pemasangan gagal, `redundant` diumumkan sebelum `installing` dikosongkan.
  return currentRegistration?.installing?.state === 'installing' && !currentRegistration.waiting;
}

/**
 * Menyembunyikan (atau menampilkan lagi) spanduk selama unduhan ini; ia kembali sendiri setelah unduhan selesai.
 * Menyembunyikan = lanjut bekerja, jadi klik "Muat ulang" yang masih menunggu dibatalkan (FR-P13); penantian otomatis
 * tidak perlu, karena ia memeriksa keadaan aman sendiri.
 */
export function setDownloadHidden(hidden: boolean): void {
  hiddenWorker = hidden ? (currentRegistration?.installing ?? undefined) : undefined;
  if (hidden && cancelPending && !autoInitiated) {
    cancelPending();
    stopWaiting();
  }
  emit();
}

/** Percobaan otomatis untuk versi ini sudah dilakukan (atau diblokir pembatas lintas muat ulang). */
function autoTried(): boolean {
  return autoAttempted || autoStuck || autoStorageUnavailable || Date.now() < autoGuardUntil;
}

/** Galat muat potongan JS/CSS dinamis (cangkang lama meminta berkas yang sudah diganti oleh deploy baru). */
export function isChunkLoadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'ChunkLoadError') return true;
  return /dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(
    error.message,
  );
}

/** Tanpa jaringan, potongan yang gagal dimuat bukan bukti ada versi baru (mis. membuka /qrcode saat offline). */
function isOffline(): boolean {
  return (currentWin ?? window).navigator.onLine === false;
}

/**
 * Menyalakan spanduk "Ada versi baru" karena muat potongan gagal dan memeriksa pembaruan; tidak memuat ulang apa
 * pun. Saat offline tidak melakukan apa-apa.
 */
export function notifyChunkLoadFailure(): void {
  if (isOffline()) return;
  markUrgent();
  markNeedRefresh();
  runCheck();
}

/**
 * Server menolak klien ini dengan 426 `CLIENT_OUTDATED`: sama seperti galat muat potongan, nyalakan spanduk "versi
 * baru", periksa pembaruan, dan muat ulang otomatis bila AMAN (`maybeAutoReload` memeriksa formulir belum tersimpan
 * dan penulisan berjalan; bila tidak aman, spanduk tetap tampil). Saat offline tidak melakukan apa-apa.
 */
export function notifyClientOutdated(): void {
  if (isOffline()) return;
  markUrgent();
  markNeedRefresh();
  runCheck();
  maybeAutoReload();
}

/**
 * Server menyajikan id build web lain (header `X-QC-Build`): ada versi baru. Minta peramban mengunduhnya sekarang; versi itu
 * dipakai pada pemicu aman berikutnya (`maybeAutoReload`, FR-P12). Saat offline tidak melakukan apa-apa.
 */
export function notifyBuildChanged(): void {
  if (isOffline()) return;
  markNeedRefresh();
  runCheck();
}

function setPending(cancel: (() => void) | undefined) {
  const changed = (cancelPending === undefined) !== (cancel === undefined);
  cancelPending = cancel;
  if (changed) for (const listener of listeners) listener();
}

/**
 * Muat ulang otomatis: periksa ulang "aman" (keadaan dapat berubah selama menunggu SW). Bila kini tidak aman,
 * batalkan dan kembalikan percobaannya untuk pemicu aman berikutnya. Klik pengguna sendiri tidak diperiksa
 * (keputusannya). Mengembalikan true bila dibatalkan. Dipakai SEBELUM mengaktifkan
 * SW yang baru selesai dipasang (SKIP_WAITING) dan sebelum memuat ulang.
 */
function abortAutoIfUnsafe(): boolean {
  if (!autoInitiated || isSafeToReload()) return false;
  returnAutoAttempt();
  stopWaiting();
  return true;
}

/** Percobaan otomatis yang tidak jadi memuat ulang boleh diulang (penanda macet tetap berlaku). */
function returnAutoAttempt(): void {
  clearAutoReloadGuard(currentWin ?? window);
  autoAttempted = false;
}

/** Membatalkan niat muat ulang; spanduk kembali ke keadaan biasa. */
function stopWaiting(): void {
  autoInitiated = false;
  reloadRequested = false;
  emit();
}

function reloadPage(win: Window, held = false) {
  if (reloading) return;
  if (abortAutoIfUnsafe()) return;
  reloading = true;
  if (held) markHeldBuild(win);
  win.location.reload();
  win.setTimeout(() => {
    reloading = false;
    takeHeldBuild(win);
    stopWaiting();
  }, RELOAD_CANCELLED_MS);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Mendaftarkan service worker dan memeriksa pembaruan: saat terdaftar (aplikasi dibuka), saat tab kembali terlihat,
 * dan berkala. Versi baru diunduh diam-diam dan baru dipakai pada pemicu aman (`maybeAutoReload`; FR-P11, FR-P12).
 * Tanpa dukungan service worker fungsi ini tidak melakukan apa pun. Mengembalikan fungsi pembersih.
 */
export function startPwaUpdates(options: {
  register: RegisterSW;
  win?: Window;
  intervalMs?: number;
}): () => void {
  const win = options.win ?? window;
  if (!('serviceWorker' in win.navigator)) return () => undefined;
  const intervalMs = Math.min(options.intervalMs ?? DEFAULT_INTERVAL_MS, MAX_INTERVAL_MS);

  let registration: ServiceWorkerRegistration | undefined;
  let stopped = false;
  let lastEventCheckAt = Number.NEGATIVE_INFINITY;
  currentWin = win;
  currentRegistration = undefined;
  autoGuardUntil = readAutoReloadGuard(win);
  autoStuck = readAutoStuck(win);
  autoStorageUnavailable = !storageUsable(win);
  heldReloadUntil = Date.now() + HELD_RELOAD_WINDOW_MS;
  reloadRequested = false;
  cancelPending = undefined;
  reloading = false;
  checking = false;
  // Pembatal pendengar statechange pada SW yang sedang dipasang (dilepas di pembersih).
  const disposers = new Set<() => void>();
  let watchedInstalling: ServiceWorker | null = null;

  function announceWaiting() {
    if (!stopped && registration?.waiting) markNeedRefresh();
  }

  // registration.update() selesai SAAT SW baru masih `installing` (`waiting` baru terisi sesudah pra-cache), jadi
  // pengumuman menunggu transisi ke `installed` alih-alih pemeriksaan berikutnya (sampai ±30 menit kemudian).
  function watchInstalling() {
    const installing = registration?.installing ?? null;
    if (stopped || !installing || installing === watchedInstalling) return;
    watchedInstalling = installing;
    const onChange = () => {
      if (installing.state === 'installed') announceWaiting();
      // Kegagalan sebelumnya hanya sesaat: versi ini boleh dipakai diam-diam lagi.
      if (installing.state === 'installed' && installFailed && !cancelPending) returnAutoAttempt();
      installFailed = installing.state === 'redundant';
      if (installing.state !== 'installing') dispose();
      emit();
    };
    const dispose = () => {
      installing.removeEventListener('statechange', onChange);
      disposers.delete(dispose);
    };
    installing.addEventListener('statechange', onChange);
    disposers.add(dispose);
    void trackDownload(installing);
    emit();
  }

  async function trackDownload(installing: ServiceWorker) {
    downloadedFiles = 0;
    downloadPercent = undefined;
    if (!installing.scriptURL) return;
    const active = () =>
      !stopped && watchedInstalling === installing && installing.state === 'installing';
    const keys = await loadPrecacheKeys(win, installing.scriptURL);
    while (keys.length > 0 && active()) {
      const done = await countCached(win, keys);
      if (done === undefined || !active()) return;
      downloadedFiles = done;
      downloadPercent = Math.floor((done / keys.length) * 100);
      emit();
      await new Promise((resolve) => win.setTimeout(() => resolve(undefined), PROGRESS_POLL_MS));
    }
  }

  function adopt(found: ServiceWorkerRegistration | undefined) {
    if (registration === found) return;
    registration = found;
    currentRegistration = found;
    // Pembaruan SW yang dimulai peramban sendiri (navigasi, pemeriksaan 24 jam) juga dipantau, tanpa menunggu
    // pemeriksaan kita berikutnya; pustaka berhenti memanggil onNeedRefresh setelah pembaruan eksternal pertama.
    if (!found?.addEventListener) return;
    const onUpdateFound = () => watchInstalling();
    found.addEventListener('updatefound', onUpdateFound);
    const disposeUpdateFound = () => {
      found.removeEventListener('updatefound', onUpdateFound);
      disposers.delete(disposeUpdateFound);
    };
    disposers.add(disposeUpdateFound);
  }

  function check() {
    if (stopped || !registration || win.navigator.onLine === false) return;
    checking = true;
    const settled = () => {
      checking = false;
    };
    try {
      // Galat jaringan/peramban pada pemeriksaan pembaruan tidak boleh mengganggu aplikasi.
      registration
        .update()
        .then(() => {
          settled();
          announceWaiting();
          watchInstalling();
        })
        .catch(settled);
    } catch {
      settled();
    }
  }

  function checkOnEvent() {
    const now = Date.now();
    if (now - lastEventCheckAt < EVENT_CHECK_DEBOUNCE_MS) return;
    lastEventCheckAt = now;
    check();
  }

  function onVisibility() {
    if (win.document.visibilityState !== 'visible') return;
    // Tab kembali terlihat: saat yang wajar untuk memakai versi baru bila aman (tanpa spanduk).
    maybeAutoReload();
    checkOnEvent();
  }

  updateSW = options.register({
    immediate: true,
    // Tanpa ini pustaka memuat ulang SETIAP tab saat salah satu mengaktifkan versi baru (draf tab lain hilang).
    onNeedReload: () => {
      if (reloadRequested) reloadPage(win);
    },
    onNeedRefresh: markNeedRefresh,
    onRegisteredSW: (_swUrl, registered) => {
      adopt(registered);
      // Halaman dimuat tanpa SW menunggu: yang macet sebelumnya sudah beres; percobaan otomatis boleh lagi.
      if (autoStuck && !registered?.waiting && !registered?.installing) {
        autoStuck = false;
        clearAutoStuck(win);
        emit();
      }
      if (!registered?.waiting && !registered?.installing) finishHeldReload(win);
      check();
    },
    onRegisterError: () => undefined,
  });
  runCheck = check;
  // Halaman dimuat ulang di tengah unduhan: `register()` baru selesai sesudah pemasangan yang berjalan, jadi registrasi
  // yang sudah ada diambil lebih dulu agar unduhan itu terlihat. Tanpa SW aktif = pemasangan pertama, bukan versi baru.
  win.navigator.serviceWorker
    .getRegistration?.()
    .then((found) => {
      if (stopped || registration || !found?.active) return;
      adopt(found);
      watchInstalling();
    })
    .catch(() => undefined);
  // Cangkang lama dapat meminta potongan lazy yang sudah tak ada di server setelah deploy: ajak pengguna memuat
  // ulang lewat spanduk (FR-P11/P12) dan periksa pembaruan. `preventDefault` menekan muat ulang otomatis
  // TanStack Router (isModuleNotFoundError), yang kini digantikan spanduk dan tombol "Muat ulang" (FR-P13);
  // impor rute itu sendiri lalu bernilai undefined dan ErrorView mengarahkan pengguna ke "Muat ulang".
  // Saat offline tidak ada bukti versi baru: biarkan penanganan bawaan.
  const onPreloadError = (event: Event) => {
    if (isOffline()) return;
    markUrgent();
    markNeedRefresh();
    event.preventDefault();
    check();
  };
  const onControllerChange = () => finishHeldReload(win);
  win.navigator.serviceWorker.addEventListener?.('controllerchange', onControllerChange);
  win.document.addEventListener('visibilitychange', onVisibility);
  win.addEventListener('focus', checkOnEvent);
  win.addEventListener('vite:preloadError', onPreloadError);
  const timer = win.setInterval(check, intervalMs);
  // 426 CLIENT_OUTDATED (fase 3 versi API): tingkat `outdated` memicu alur yang sama; `deprecated` hanya spanduk lain.
  offOutdatedWatch?.();
  offOutdatedWatch = subscribeOutdated(() => {
    if (getOutdatedLevel() === 'outdated') notifyClientOutdated();
  });
  // 426 yang datang sebelum pendaftaran selesai tetap ditangani.
  if (getOutdatedLevel() === 'outdated') notifyClientOutdated();
  offBuildWatch?.();
  offBuildWatch = subscribeBuildChanged(notifyBuildChanged);
  if (isBuildChanged()) notifyBuildChanged();

  return () => {
    stopped = true;
    for (const dispose of [...disposers]) dispose();
    win.navigator.serviceWorker.removeEventListener?.('controllerchange', onControllerChange);
    win.document.removeEventListener('visibilitychange', onVisibility);
    win.removeEventListener('focus', checkOnEvent);
    win.removeEventListener('vite:preloadError', onPreloadError);
    win.clearInterval(timer);
    offOutdatedWatch?.();
    offOutdatedWatch = undefined;
    offBuildWatch?.();
    offBuildWatch = undefined;
    // Lepas rujukan ke jendela/registrasi lama; status spanduk (needRefresh) sengaja dibiarkan.
    updateSW = undefined;
    currentWin = undefined;
    currentRegistration = undefined;
    cancelPending?.();
    reloadRequested = false;
    reloading = false;
    autoInitiated = false;
    runCheck = () => undefined;
  };
}

function readAutoReloadGuard(win: Window): number {
  try {
    const stored = Number(win.sessionStorage?.getItem(AUTO_RELOAD_GUARD_KEY));
    return Number.isFinite(stored) && stored > 0 ? stored + AUTO_RELOAD_GUARD_MS : 0;
  } catch {
    return 0;
  }
}

/** Menulis pembatas lintas muat ulang; false bila gagal (mis. kuota penuh di tengah sesi). */
function writeAutoReloadGuard(win: Window): boolean {
  try {
    win.sessionStorage?.setItem(AUTO_RELOAD_GUARD_KEY, String(Date.now()));
    return true;
  } catch {
    return false;
  }
}

function clearAutoReloadGuard(win: Window): void {
  try {
    win.sessionStorage?.removeItem(AUTO_RELOAD_GUARD_KEY);
  } catch {
    // Dibiarkan.
  }
}

function readAutoStuck(win: Window): boolean {
  try {
    return win.sessionStorage?.getItem(AUTO_STUCK_KEY) === '1';
  } catch {
    return false;
  }
}

function clearAutoStuck(win: Window): void {
  try {
    win.sessionStorage?.removeItem(AUTO_STUCK_KEY);
  } catch {
    // Dibiarkan.
  }
}

/** Percobaan otomatis berakhir di batas waktu tanpa SW mengambil alih: tandai macet (tanpa kedaluwarsa). */
function markAutoStuck(win: Window): void {
  if (!autoInitiated) return;
  autoStuck = true;
  try {
    win.sessionStorage?.setItem(AUTO_STUCK_KEY, '1');
  } catch {
    // Penyimpanan rusak di tengah sesi: pembatas tak terjamin, tidak ada percobaan otomatis lagi.
    autoStorageUnavailable = true;
  }
}

function clientBuildId(): string {
  return typeof __QC_BUILD_ID__ === 'undefined' ? 'dev' : __QC_BUILD_ID__;
}

/** SW baru masih tertahan saat halaman ini dimuat ulang: catat versinya untuk `finishHeldReload`. */
function markHeldBuild(win: Window): void {
  try {
    win.sessionStorage?.setItem(HELD_BUILD_KEY, clientBuildId());
  } catch {
    // Tanpa penyimpanan: spanduk yang tampil.
  }
}

/** Membaca catatan itu sekaligus menghapusnya. */
function takeHeldBuild(win: Window): string | null {
  try {
    const held = win.sessionStorage?.getItem(HELD_BUILD_KEY) ?? null;
    if (held) win.sessionStorage.removeItem(HELD_BUILD_KEY);
    return held;
  } catch {
    return null;
  }
}

/** Halaman ini hasil muat ulang yang masih membuka versi lama, dan SW barunya kini aktif: muat ulang sekali lagi. */
function finishHeldReload(win: Window): void {
  // Muat ulang yang menulis catatan itu masih berjalan: halaman berikutnya yang membacanya.
  if (reloading || takeHeldBuild(win) !== clientBuildId()) return;
  if (Date.now() < heldReloadUntil && isSafeToReload()) reloadPage(win);
  // Pengguna sudah mulai bekerja: pemicu aman berikutnya atau spanduk yang meneruskan.
  else markNeedRefresh();
}

/** sessionStorage dapat ditulis dan dibaca (pembatas lintas muat ulang bergantung padanya). */
function storageUsable(win: Window): boolean {
  try {
    const storage = win.sessionStorage;
    if (!storage) return false;
    storage.setItem('qc-pwa-probe', '1');
    const ok = storage.getItem('qc-pwa-probe') === '1';
    storage.removeItem('qc-pwa-probe');
    return ok;
  } catch {
    return false;
  }
}

/**
 * Muat ulang OTOMATIS pada "saat wajar" (pindah halaman, tab kembali terlihat) bila ada versi baru dan AMAN
 * (`isSafeToReload`: tanpa formulir belum tersimpan dan tanpa penulisan berjalan). Satu percobaan per versi; setelah
 * itu spanduk. Keamanan diperiksa lagi tepat sebelum memuat ulang (`reloadPage`).
 */
function maybeAutoReload(): void {
  const win = currentWin;
  restartQuiet?.();
  if (!win || !needRefresh || reloading || cancelPending) return;
  // Tanpa registrasi dikenal, "SKIP_WAITING" tak berarti (kecuali halaman rusak): jangan menebak.
  if (!currentRegistration && !urgent) return;
  // Versi baru belum selesai diunduh: tunggu pemicu berikutnya tanpa menghabiskan satu-satunya percobaan.
  if (!urgent && !currentRegistration?.waiting && (checking || isDownloading())) return;
  if (autoTried() || !isSafeToReload()) return;
  // Pembatas tak dapat ditulis: tanpa penyimpanan yang dapat dipakai tidak ada percobaan otomatis (hanya spanduk).
  if (!writeAutoReloadGuard(win)) {
    autoStorageUnavailable = true;
    emit();
    return;
  }
  autoAttempted = true;
  startReload(true);
  emit();
}

/**
 * Pemicu perpindahan halaman (dari router): muat ulang otomatis bila ada versi baru dan aman. Selalu
 * `location.reload()`: saat muat ulang berjalan, navigasi sudah dikomit sehingga URL saat ini = tujuan.
 */
export function notifyNavigation(): void {
  maybeAutoReload();
}

/** Router minimal yang dibutuhkan untuk mendengar perpindahan (dipenuhi `router.subscribe` TanStack). */
export interface NavigationSource {
  subscribe: (
    type: 'onBeforeNavigate',
    listener: (event: {
      fromLocation?: unknown;
      toLocation: { href: string };
      pathChanged: boolean;
    }) => void,
  ) => () => void;
}

/** Menghubungkan perpindahan halaman nyata (bukan muat awal, bukan ubah query/hash) ke `notifyNavigation`. */
export function attachNavigationTrigger(router: NavigationSource): () => void {
  return router.subscribe('onBeforeNavigate', (event) => {
    if (event.fromLocation && event.pathChanged) notifyNavigation();
  });
}

/**
 * Menunggu SW yang sedang dipasang selesai (installed/activated/redundant) lalu memanggil `done`; batas waktu hanya
 * berlaku bila unduhannya tidak maju.
 */
function waitForInstall(win: Window, worker: ServiceWorker, done: () => void) {
  let timer: ReturnType<Window['setTimeout']> | undefined;
  let extended = false;
  const dirtyAtStart = hasUnsavedChanges();
  let seenFiles = downloadedFiles;
  const cancel = () => {
    worker.removeEventListener('statechange', onChange);
    if (timer !== undefined) win.clearTimeout(timer);
    setPending(undefined);
  };
  const finish = () => {
    cancel();
    if (abortAutoIfUnsafe()) return;
    // Penantian panjang: pengguna mungkin sudah mengisi sesuatu sejak menekan tombol (FR-P13).
    if (extended && !dirtyAtStart && !isSafeToReload()) stopWaiting();
    else done();
  };
  const onTimeout = () => {
    if (downloadedFiles > seenFiles) {
      seenFiles = downloadedFiles;
      extended = true;
      timer = win.setTimeout(onTimeout, INSTALL_WAIT_MS);
      return;
    }
    markAutoStuck(win);
    finish();
  };
  const onChange = () => {
    if (
      worker.state === 'installed' ||
      worker.state === 'activated' ||
      worker.state === 'redundant'
    ) {
      finish();
    }
  };
  worker.addEventListener('statechange', onChange);
  timer = win.setTimeout(onTimeout, INSTALL_WAIT_MS);
  setPending(cancel);
}

/**
 * Menunggu SW yang sedang dipasang, lalu mengaktifkannya. Gagal dipasang = muat ulang biasa hanya membuka cangkang lama
 * lagi, jadi cangkang itu dibuang dulu; lewat batas waktu = muat ulang saja.
 */
function waitForNewWorker(
  win: Window,
  registration: ServiceWorkerRegistration,
  installing: ServiceWorker,
) {
  waitForInstall(win, installing, () => {
    if (currentRegistration?.waiting && updateSW) activateWaiting(win);
    else if (installing.state === 'redundant') purgeThenReload(win, registration);
    else reloadPage(win);
  });
}

/**
 * Belum ada SW baru yang terlihat: menunggu `registration.update()` (terbatas `RECOVER_UPDATE_WAIT_MS`); bila SW baru
 * muncul, pakai jalur aktivasi yang ada; bila tidak dan halaman rusak (`urgent`), lepas pendaftaran SW lama dan hapus
 * Cache Storage milik Workbox lalu muat ulang agar cangkang baru diambil dari jaringan (SW didaftarkan ulang saat boot). Hanya menyentuh cache
 * pra-cache/aset Workbox: tidak ada jawaban API atau isi berkas di sana (FR-P8, NFR-P3).
 */
function recoverStaleShell(win: Window, registration: ServiceWorkerRegistration) {
  let timer: ReturnType<Window['setTimeout']> | undefined;
  let cancelled = false;
  let settled = false;
  const cancel = () => {
    cancelled = true;
    if (timer !== undefined) win.clearTimeout(timer);
    setPending(undefined);
  };
  const settle = () => {
    if (settled || cancelled) return;
    settled = true;
    if (timer !== undefined) win.clearTimeout(timer);
    setPending(undefined);
    // Pemicu otomatis tidak boleh membuang apa pun bila kini tidak aman (formulir/penulisan); klik pengguna boleh.
    if (abortAutoIfUnsafe()) return;
    const current = currentRegistration ?? registration;
    if (current.waiting && updateSW) {
      activateWaiting(win);
      return;
    }
    if (current.installing && updateSW) {
      // Halaman masih utuh: jangan menahan niat muat ulang selama unduhan; spanduk menampilkan kemajuannya. Klik setelah
      // pemasangan gagal ditunggu sampai selesai, agar kegagalan berikutnya memulihkan cangkang.
      if (urgent || (installFailed && !autoInitiated)) {
        waitForNewWorker(win, current, current.installing);
      } else {
        // Percobaan otomatis dikembalikan untuk dipakai setelah unduhan selesai, kecuali pemasangan sudah pernah gagal
        // (spanduk tampil).
        if (autoInitiated && !installFailed) returnAutoAttempt();
        stopWaiting();
      }
      return;
    }
    // Halaman utuh tanpa SW baru (mis. sudah diaktifkan tab lain): cukup muat ulang, tanpa membuang cache.
    if (!urgent) {
      reloadPage(win);
      return;
    }
    purgeThenReload(win, registration);
  };
  timer = win.setTimeout(settle, RECOVER_UPDATE_WAIT_MS);
  setPending(cancel);
  try {
    void registration.update().then(settle, settle);
  } catch {
    settle();
  }
}

/** Tetap pending (tombol "Memuat…") selama pembersihan; pembersih halaman membatalkannya. */
function purgeThenReload(win: Window, registration: ServiceWorkerRegistration) {
  let cancelled = false;
  setPending(() => {
    cancelled = true;
    setPending(undefined);
  });
  void (async () => {
    // Server tak menjawab (offline, 502 saat deploy): cangkang lama satu-satunya yang bisa dibuka, jangan dibuang.
    const alive = await serverResponds(win);
    if (cancelled) return;
    // Selama menunggu, pengguna mungkin mulai mengisi formulir: jangan membuang apa pun.
    if (abortAutoIfUnsafe()) {
      setPending(undefined);
      return;
    }
    if (alive) await purgeStaleShell(win, registration);
    if (cancelled) return;
    setPending(undefined);
    reloadPage(win);
  })();
}

/** Melepas pendaftaran SW lama dan menghapus Cache Storage Workbox; galat apa pun diabaikan (muat ulang tetap jalan). */
async function purgeStaleShell(
  win: Window,
  registration: ServiceWorkerRegistration,
): Promise<void> {
  const work = (async () => {
    try {
      await registration.unregister();
    } catch {
      // Dibiarkan: tetap hapus cache dan muat ulang.
    }
    try {
      const store = win.caches;
      if (!store) return;
      const names = await store.keys();
      await Promise.all(names.filter(isWorkboxCache).map((name) => store.delete(name)));
    } catch {
      // Dibiarkan.
    }
  })();
  // Pembersihan yang macet tidak boleh membuat tombol buntu.
  await Promise.race([
    work,
    new Promise<void>((resolve) => win.setTimeout(resolve, RECOVER_PURGE_WAIT_MS)),
  ]);
}

async function serverResponds(win: Window): Promise<boolean> {
  try {
    const response = await win.fetch('/api/ping', {
      cache: 'no-store',
      signal: AbortSignal.timeout(RECOVER_PING_WAIT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** Cache milik Workbox di aplikasi ini: pra-cache (`workbox-precache*`) dan aset lazy (`qc-assets`, `pwa-config.ts`). */
function isWorkboxCache(name: string): boolean {
  return name.startsWith('workbox-precache') || name === 'qc-assets';
}

/**
 * Mengaktifkan SW yang menunggu dan memuat ulang begitu ia mengendalikan halaman. Pendengar `controllerchange`
 * dipasang sendiri karena pendengar `controlling` milik pustaka tak selalu terpasang (mis. spanduk dinyalakan oleh
 * pemeriksaan kami atau oleh galat muat potongan, bukan oleh peristiwa `waiting` pustaka). Bila peristiwa itu tak
 * kunjung datang, halaman dimuat ulang setelah batas waktu agar tombol tidak buntu.
 */
function activateWaiting(win: Window) {
  const container = win.navigator.serviceWorker;
  let timer: ReturnType<Window['setTimeout']> | undefined;
  const cancel = () => {
    container?.removeEventListener?.('controllerchange', onControllerChange);
    if (timer !== undefined) win.clearTimeout(timer);
    restartQuiet = undefined;
    setPending(undefined);
  };
  const onControllerChange = () => {
    cancel();
    reloadPage(win);
  };
  const activate = () => {
    restartQuiet = undefined;
    timer = win.setTimeout(() => {
      markAutoStuck(win);
      cancel();
      reloadPage(win, Boolean(currentRegistration?.waiting));
    }, ACTIVATE_WAIT_MS);
    void updateSW?.(true);
    // Pustaka baru dapat mengirim SKIP_WAITING setelah `register()`-nya selesai; registrasi kita bisa sudah ada lebih dulu.
    currentRegistration?.waiting?.postMessage?.({ type: 'SKIP_WAITING' });
  };
  container?.addEventListener?.('controllerchange', onControllerChange, { once: true });
  setPending(cancel);
  if (!autoInitiated) {
    activate();
    return;
  }
  const waitQuiet = () => {
    if (timer !== undefined) win.clearTimeout(timer);
    timer = win.setTimeout(() => {
      if (isSafeToReload()) {
        activate();
        return;
      }
      cancel();
      abortAutoIfUnsafe();
    }, QUIET_WAIT_MS);
  };
  restartQuiet = waitQuiet;
  waitQuiet();
}

/** Tombol Muat ulang (klik pengguna). */
function reload() {
  startReload(false);
}

function startReload(auto: boolean) {
  // Klik pengguna (juga dari spanduk lain) memunculkan spanduk ini agar kemajuannya terlihat.
  if (!auto) setDownloadHidden(false);
  // Sudah menunggu (installing/pengambilalihan): klik ulang tidak menumpuk penunggu.
  if (cancelPending) return;
  if (!auto) autoAttempted = true;
  autoInitiated = auto;
  reloadRequested = true;
  const win = currentWin ?? window;
  const registration = currentRegistration;
  // SKIP_WAITING hanya berefek bila ada SW yang menunggu pada registrasi yang terpakai.
  if (registration?.waiting && updateSW) {
    activateWaiting(win);
    return;
  }
  // SW baru masih dipasang (mis. potongan gagal sebelum selesai): tunggu dulu, jangan memuat ulang cangkang lama.
  if (registration?.installing && updateSW) {
    waitForNewWorker(win, registration, registration.installing);
    return;
  }
  // Halaman rusak (potongan lazy hilang di server) dan belum ada SW baru: pemeriksaan pembaruan mungkin belum selesai,
  // dan muat ulang biasa akan dijawab SW LAMA dengan index.html lama dari pra-cache (galat yang sama berulang sampai
  // hard refresh). Tunggu hasil pemeriksaan (terbatas waktu), lalu pulihkan cangkang bila tetap tak ada SW baru.
  // Server yang sudah berganti build diperlakukan sama, tetapi tanpa pemulihan (halaman masih utuh).
  if ((urgent || isBuildChanged()) && registration && updateSW) {
    recoverStaleShell(win, registration);
    return;
  }
  // Selain itu (tak ada registrasi: gagal/belum selesai/dev/tanpa serviceWorker; atau SW sudah diaktifkan jendela
  // lain) SKIP_WAITING no-op dan tombol tampak mati: muat ulang halaman langsung.
  reloadPage(win);
}

// Snapshot primitif (bit): 1 = ada pembaruan, 2 = spanduk disembunyikan selama unduhan, 4 = muat ulang tertunda, 16 = halaman rusak (galat muat potongan), 32 = percobaan otomatis versi ini sudah dilakukan,
// 64 = muat ulang yang tertunda dimulai otomatis, 128 = SW baru masih mengunduh, bit 8 ke atas = persen + 1 (0 = tak terukur).
function snapshot(): number {
  return (
    (needRefresh ? 1 : 0) |
    (isDownloading() && currentRegistration?.installing === hiddenWorker ? 2 : 0) |
    (cancelPending ? 4 : 0) |
    (urgent ? 16 : 0) |
    (autoTried() ? 32 : 0) |
    (autoInitiated && cancelPending ? 64 : 0) |
    (isDownloading() ? 128 | (((downloadPercent ?? -1) + 1) << 8) : 0)
  );
}

/**
 * Status pembaruan: `needRefresh` menyala bila ada versi baru (mungkin masih `downloading`);
 * `reload` mengaktifkannya dan memuat ulang.
 */
export function usePwaUpdate(): {
  needRefresh: boolean;
  /**
   * Spanduk harus tampil: ada versi baru DAN (halaman rusak, atau percobaan otomatis sudah dilakukan). Selain itu versi
   * baru diunduh diam-diam dan dipakai pada pemicu aman berikutnya (keputusan pemilik 2026-12-24).
   */
  visible: boolean;
  /** Spanduk yang seharusnya tampil disembunyikan pengguna selama unduhan: kemajuannya ada di header. */
  hidden: boolean;
  /** Muat ulang sedang menunggu (SW dipasang/mengambil alih): tombol memberi umpan balik dan klik ulang diabaikan. */
  pending: boolean;
  /** Versi baru masih diunduh: Muat ulang belum berguna. */
  downloading: boolean;
  /** Persen unduhan 0-100; undefined bila tidak terukur. */
  percent: number | undefined;
  reload: () => void;
} {
  const value = useSyncExternalStore(subscribe, snapshot, () => 0);
  return useMemo(() => {
    const due =
      (value & 1) !== 0 && ((value & 16) !== 0 || ((value & 32) !== 0 && (value & 64) === 0));
    return {
      needRefresh: (value & 1) !== 0,
      visible: due && (value & 2) === 0,
      hidden: due && (value & 2) !== 0,
      pending: (value & 4) !== 0,
      downloading: (value & 128) !== 0,
      percent: value >> 8 ? (value >> 8) - 1 : undefined,
      reload,
    };
  }, [value]);
}

/** Hanya untuk tes: membaca status tanpa memasang hook. */
export function usePwaUpdateSnapshotForTests(): boolean {
  return needRefresh;
}

export function resetPwaUpdateForTests(): void {
  offOutdatedWatch?.();
  offOutdatedWatch = undefined;
  offBuildWatch?.();
  offBuildWatch = undefined;
  needRefresh = false;
  updateSW = undefined;
  currentWin = undefined;
  currentRegistration = undefined;
  reloadRequested = false;
  cancelPending?.();
  cancelPending = undefined;
  reloading = false;
  urgent = false;
  autoAttempted = false;
  autoGuardUntil = 0;
  autoStuck = false;
  autoStorageUnavailable = false;
  autoInitiated = false;
  checking = false;
  installFailed = false;
  downloadedFiles = 0;
  downloadPercent = undefined;
  hiddenWorker = undefined;
  heldReloadUntil = 0;
  runCheck = () => undefined;
  for (const listener of listeners) listener();
}
