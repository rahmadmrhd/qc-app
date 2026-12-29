// Host penampil web perangkat: satu tampilan sekaligus, URL hanya dari proses utama. Murni terhadap Electron: tampilan
// nyata disuntik lewat `createView` (electron-view.ts), jadi seluruh aturan (penolakan, letak, siklus hidup) dapat dites.

import {
  clampRect,
  type DeviceWebStatus,
  type DeviceWebTarget,
  isUsableRect,
  type Rect,
  toDip,
} from '@countrylock/device-web';

export interface DeviceWebView {
  load(url: string): Promise<void>;
  reload(): void;
  setBounds(rect: Rect): void;
  setVisible(visible: boolean): void;
  /** Membuang tampilan dan SEMUA keadaan sesinya (penyimpanan, cache HTTP, autentikasi, koneksi); selesai bila tuntas. */
  destroy(): Promise<void>;
  onEvent(
    cb: (event: { type: 'loading' | 'loaded' | 'failed' | 'gone'; error?: string }) => void,
  ): void;
}

export interface DeviceWebHostDeps {
  createView(host: string): DeviceWebView;
  resolve(target: DeviceWebTarget): { url: string; host: string } | null;
  zoomFactor(): number;
  contentSize(): { width: number; height: number };
  focusMain(): void;
  emit(status: DeviceWebStatus): void;
  openExternal(url: string): Promise<void>;
  /** Inject sedang berjalan pada perangkat itu: penampil tidak dibuka. */
  blocked(target: DeviceWebTarget): boolean;
}

export type DeviceWebCloseReason = 'navigation' | 'crash' | 'mode' | 'bundle' | 'quit';

export interface DeviceWebHost {
  open(target: DeviceWebTarget): Promise<DeviceWebStatus>;
  reload(): DeviceWebStatus;
  /** Alamat yang dibuka (hasil `resolve`, bukan alamat dari renderer) ke peramban sistem; tanpa tampilan = diam. */
  openExternal(): Promise<void>;
  close(reason?: DeviceWebCloseReason): DeviceWebStatus;
  setBounds(rect: Rect): void;
  setVisible(visible: boolean): void;
  status(): DeviceWebStatus;
  closeFor(reason: DeviceWebCloseReason): void;
  /** Sasaran yang sedang dibuka (null bila tak ada tampilan). */
  target(): DeviceWebTarget | null;
  /**
   * Menilai ulang `deps.blocked` untuk sasaran yang dibuka (inject mulai atau selesai pada perangkat itu): tampilan
   * disembunyikan oleh proses utama sendiri selama diblokir dan ditampilkan lagi sesudahnya.
   */
  refreshBlocked(): void;
  /**
   * Snapshot Multi berubah: bila perangkat yang dilihat kini beralamat IP lain, tampilan ditutup. `ipOf` mengembalikan
   * `null` untuk perangkat yang tak ada di snapshot (tampilan dibiarkan: perangkat mungkin sedang restart).
   */
  checkIp(ipOf: (mac: string) => string | null): void;
}

/** Galat yang dikirim ke renderer: sengaja generik (tanpa URL, kode jaringan, atau isi halaman). */
export const DEVICE_WEB_ERRORS = {
  refused: 'Perangkat tidak dapat dibuka',
  failed: 'Perangkat tidak menjawab',
} as const;

/** Batas menunggu pembuangan satu tampilan (storage/cache/koneksi); lewat ini open berikutnya tetap jalan. */
export const TEARDOWN_TIMEOUT_MS = 2000;

/** Menunggu `promise` paling lama `ms`; tak pernah menolak. */
function settleWithin(promise: Promise<void>, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    promise.then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      () => {
        clearTimeout(timer);
        resolve();
      },
    );
  });
}

const IDLE: DeviceWebStatus = { state: 'idle', host: null, visible: false, error: null };

export function createDeviceWebHost(deps: DeviceWebHostDeps): DeviceWebHost {
  let view: DeviceWebView | null = null;
  let current: DeviceWebTarget | null = null;
  let currentUrl = '';
  let status: DeviceWebStatus = IDLE;
  /** Keinginan renderer (bawaan tampil); tampilan baru benar-benar terlihat bila ada kotak yang layak. */
  let wantVisible = true;
  let usable: Rect | null = null;
  /**
   * Kotak mentah (piksel CSS) terakhir dari renderer, juga yang tiba selagi tampilan sedang diganti (tampilan lama sedang
   * dibuang dan yang baru belum ada): diterapkan ke tampilan baru begitu dibuat, karena renderer menganggapnya terkirim.
   * Dilepas saat ditutup sungguhan.
   */
  let lastRect: Rect | null = null;
  /** Inject berjalan pada perangkat yang dilihat: disembunyikan oleh proses utama, apa pun keinginan renderer. */
  let held = false;
  let shown = false;
  /** Pembuangan tampilan lama berjalan berantai; `open` menunggunya sebelum membuat tampilan baru (tanpa sesi bersama). */
  let teardown: Promise<void> = Promise.resolve();
  /** Setiap open/close menaikkan angka ini; open yang tertinggal (ada yang lebih baru) berhenti. */
  let generation = 0;

  function publish(next: Partial<DeviceWebStatus>): void {
    const merged = { ...status, ...next };
    const changed =
      merged.state !== status.state ||
      merged.host !== status.host ||
      merged.visible !== status.visible ||
      merged.error !== status.error;
    status = merged;
    if (changed) deps.emit({ ...status });
  }

  /**
   * Satu-satunya tempat yang menentukan terlihat atau tidak: ada kotak layak, renderer menginginkannya, tidak diblokir
   * inject, dan halaman tidak gagal (supaya keterangan "tidak menjawab" di HTML terlihat). Fokus kembali ke halaman utama
   * hanya saat tampilan benar-benar berpindah dari terlihat ke tersembunyi.
   */
  function applyVisibility(): void {
    if (view === null) return;
    const show = wantVisible && usable !== null && !held && status.state !== 'failed';
    const wasShown = shown;
    shown = show;
    view.setVisible(show);
    publish({ visible: show });
    if (wasShown && !show) deps.focusMain();
  }

  function destroyView(reason?: DeviceWebCloseReason): void {
    const old = view;
    view = null;
    current = null;
    usable = null;
    held = false;
    shown = false;
    if (old === null) return;
    old.setVisible(false);
    // `destroy` dipanggil seketika (sinkron); yang berantai hanya penantiannya.
    // Dibatasi waktu: pembersihan yang tak pernah selesai tak boleh menahan setiap open berikutnya.
    const done = settleWithin(
      (async () => {
        try {
          await old.destroy();
        } catch {
          // Pembuangan yang gagal tak boleh menahan pembukaan berikutnya.
        }
      })(),
      TEARDOWN_TIMEOUT_MS,
    );
    teardown = Promise.all([teardown, done]).then(() => undefined);
    // Penutupan selalu mengembalikan fokus (tampilan asli mungkin memegangnya) — KECUALI saat `reason === 'quit'`:
    // dipanggil dari `mainWindow.webContents.on('destroyed', ...)`, jadi jendela utama itu SENDIRI sudah hancur dan
    // `focusMain()` (`mainWindow.webContents.focus()`) melempar "Object has been destroyed" (bug nyata yang dilaporkan
    // pemilik produk saat menutup window, 2026-12-10).
    if (reason !== 'quit') deps.focusMain();
  }

  /** Menerapkan kotak mentah ke tampilan yang ada: zoom, jepit, lalu terlihat atau tersembunyi. */
  function applyRect(rect: Rect): void {
    if (view === null) return;
    const dip = clampRect(toDip(rect, deps.zoomFactor()), deps.contentSize());
    if (dip === null || !isUsableRect(dip)) {
      usable = null;
      applyVisibility();
      return;
    }
    usable = dip;
    view.setBounds(dip);
    applyVisibility();
  }

  function close(reason?: DeviceWebCloseReason): DeviceWebStatus {
    generation += 1;
    lastRect = null;
    destroyView(reason);
    // Saat keluar, jendela penerima sudah hancur: status diperbarui tanpa dikirim.
    if (reason === 'quit') status = IDLE;
    else publish({ state: 'idle', host: null, visible: false, error: null });
    return { ...status };
  }

  function attach(created: DeviceWebView): void {
    created.onEvent((event) => {
      // Peristiwa dari tampilan yang sudah diganti atau ditutup diabaikan.
      if (view !== created) return;
      switch (event.type) {
        case 'loading':
          publish({ state: 'loading', error: null });
          applyVisibility();
          break;
        case 'loaded':
          publish({ state: 'loaded', error: null });
          applyVisibility();
          break;
        case 'failed':
          // Isi galat dari tampilan (kode jaringan, URL) tidak diteruskan.
          publish({ state: 'failed', error: DEVICE_WEB_ERRORS.failed });
          applyVisibility();
          break;
        case 'gone':
          close();
          break;
      }
    });
  }

  return {
    async open(target) {
      // Satu tampilan sekaligus: yang lama dibuang dulu, dan pembuangannya TUNTAS sebelum yang baru dibuat (sesi tak
      // dipakai bersama antar perangkat di IP yang sama).
      generation += 1;
      const mine = generation;
      destroyView();
      await teardown;
      if (mine !== generation) return { ...status };
      const resolved = deps.blocked(target) ? null : deps.resolve(target);
      if (resolved === null) {
        publish({ state: 'failed', host: null, visible: false, error: DEVICE_WEB_ERRORS.refused });
        return { ...status };
      }
      let created: DeviceWebView;
      try {
        created = deps.createView(resolved.host);
      } catch {
        publish({ state: 'failed', host: null, visible: false, error: DEVICE_WEB_ERRORS.refused });
        return { ...status };
      }
      view = created;
      current = target;
      currentUrl = resolved.url;
      attach(created);
      publish({ state: 'loading', host: resolved.host, visible: false, error: null });
      // Kotak yang tiba selama pergantian langsung diterapkan (tanpa menunggu renderer mengirim ulang).
      if (lastRect !== null) applyRect(lastRect);
      // Tidak ditunggu: perangkat yang tak menjawab dapat memakan puluhan detik; status berjalan lewat peristiwa.
      created.load(resolved.url).catch(() => {
        if (view !== created) return;
        publish({ state: 'failed', error: DEVICE_WEB_ERRORS.failed });
        applyVisibility();
      });
      return { ...status };
    },

    reload() {
      if (view === null) return { ...status };
      publish({ state: 'loading', error: null });
      applyVisibility();
      view.reload();
      return { ...status };
    },

    async openExternal() {
      if (view !== null) await deps.openExternal(currentUrl);
    },

    close,

    setBounds(rect) {
      lastRect = rect;
      applyRect(rect);
    },

    setVisible(visible) {
      wantVisible = visible;
      applyVisibility();
    },

    status() {
      return { ...status };
    },

    closeFor(reason) {
      if (view === null) return;
      close(reason);
    },

    target() {
      return view === null ? null : current;
    },

    refreshBlocked() {
      if (view === null || current === null) return;
      const next = deps.blocked(current);
      if (next === held) return;
      held = next;
      applyVisibility();
    },

    checkIp(ipOf) {
      if (view === null || current === null || current.kind !== 'multi') return;
      const ip = ipOf(current.mac);
      if (ip !== null && ip !== status.host) close();
    },
  };
}
