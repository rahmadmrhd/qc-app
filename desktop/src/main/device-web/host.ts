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
  destroy(): void;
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
  /** Inject sedang berjalan pada perangkat itu: penampil tidak dibuka. */
  blocked(target: DeviceWebTarget): boolean;
}

export type DeviceWebCloseReason = 'navigation' | 'crash' | 'mode' | 'bundle' | 'quit';

export interface DeviceWebHost {
  open(target: DeviceWebTarget): Promise<DeviceWebStatus>;
  reload(): DeviceWebStatus;
  close(): DeviceWebStatus;
  setBounds(rect: Rect): void;
  setVisible(visible: boolean): void;
  status(): DeviceWebStatus;
  closeFor(reason: DeviceWebCloseReason): void;
}

/** Galat yang dikirim ke renderer: sengaja generik (tanpa URL, kode jaringan, atau isi halaman). */
export const DEVICE_WEB_ERRORS = {
  refused: 'Perangkat tidak dapat dibuka',
  failed: 'Perangkat tidak menjawab',
} as const;

const IDLE: DeviceWebStatus = { state: 'idle', host: null, visible: false, error: null };

export function createDeviceWebHost(deps: DeviceWebHostDeps): DeviceWebHost {
  let view: DeviceWebView | null = null;
  let status: DeviceWebStatus = IDLE;
  /** Keinginan renderer (bawaan tampil); tampilan baru benar-benar terlihat bila ada kotak yang layak. */
  let wantVisible = true;
  let usable: Rect | null = null;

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

  function applyVisibility(): void {
    if (view === null) return;
    const show = wantVisible && usable !== null;
    view.setVisible(show);
    publish({ visible: show });
  }

  function destroyView(): void {
    const old = view;
    view = null;
    usable = null;
    if (old !== null) {
      old.setVisible(false);
      old.destroy();
      deps.focusMain();
    }
  }

  function close(): DeviceWebStatus {
    destroyView();
    publish({ state: 'idle', host: null, visible: false, error: null });
    return { ...status };
  }

  function attach(created: DeviceWebView): void {
    created.onEvent((event) => {
      // Peristiwa dari tampilan yang sudah diganti atau ditutup diabaikan.
      if (view !== created) return;
      switch (event.type) {
        case 'loading':
          publish({ state: 'loading', error: null });
          break;
        case 'loaded':
          publish({ state: 'loaded', error: null });
          break;
        case 'failed':
          // Isi galat dari tampilan (kode jaringan, URL) tidak diteruskan.
          publish({ state: 'failed', error: DEVICE_WEB_ERRORS.failed });
          break;
        case 'gone':
          close();
          break;
      }
    });
  }

  return {
    async open(target) {
      // Satu tampilan sekaligus: yang lama ditutup dulu, apa pun hasil pembukaan yang baru.
      destroyView();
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
      attach(created);
      publish({ state: 'loading', host: resolved.host, visible: false, error: null });
      // Tidak ditunggu: perangkat yang tak menjawab dapat memakan puluhan detik; status berjalan lewat peristiwa.
      created.load(resolved.url).catch(() => {
        if (view === created) publish({ state: 'failed', error: DEVICE_WEB_ERRORS.failed });
      });
      return { ...status };
    },

    reload() {
      if (view === null) return { ...status };
      publish({ state: 'loading', error: null });
      view.reload();
      return { ...status };
    },

    close,

    setBounds(rect) {
      if (view === null) return;
      const dip = clampRect(toDip(rect, deps.zoomFactor()), deps.contentSize());
      if (dip === null || !isUsableRect(dip)) {
        const wasShown = status.visible;
        usable = null;
        view.setVisible(false);
        publish({ visible: false });
        if (wasShown) deps.focusMain();
        return;
      }
      usable = dip;
      view.setBounds(dip);
      applyVisibility();
    },

    setVisible(visible) {
      wantVisible = visible;
      if (view === null) return;
      if (!visible) {
        view.setVisible(false);
        publish({ visible: false });
        deps.focusMain();
        return;
      }
      applyVisibility();
    },

    status() {
      return { ...status };
    },

    closeFor() {
      if (view === null) return;
      close();
    },
  };
}
