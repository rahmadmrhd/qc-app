import { describe, expect, it, vi } from 'vitest';

// Electron hanya ada di dalam proses Electron; tes ini menggantinya dengan pencatat opsi jendela.
const created: Array<Record<string, unknown>> = [];

vi.mock('electron', () => {
  class FakeBrowserWindow {
    constructor(opts: Record<string, unknown>) {
      created.push(opts);
    }
    on(): void {}
    removeMenu(): void {}
    isFullScreen(): boolean {
      return false;
    }
    setFullScreen(): void {}
    loadURL(): Promise<void> {
      return Promise.resolve();
    }
    webContents = {
      setWindowOpenHandler(): void {},
      on(): void {},
      getZoomLevel(): number {
        return 0;
      },
      setZoomLevel(): void {},
    };
  }
  return { BrowserWindow: FakeBrowserWindow, session: { defaultSession: {} } };
});

describe('createMainWindow', () => {
  it('WINDOW_MIN bernilai 800 x 560', async () => {
    const { WINDOW_MIN } = await import('./window');
    expect(WINDOW_MIN).toEqual({ width: 800, height: 560 });
  });

  it('jendela dibuat dengan ukuran minimal WINDOW_MIN', async () => {
    const { createMainWindow, WINDOW_MIN } = await import('./window');
    created.length = 0;
    createMainWindow({ preloadPath: '/p.cjs', route: '/country-lock', show: false });
    expect(created).toHaveLength(1);
    expect(created[0]?.minWidth).toBe(WINDOW_MIN.width);
    expect(created[0]?.minHeight).toBe(WINDOW_MIN.height);
    expect(created[0]?.width).toBe(1280);
    expect(created[0]?.height).toBe(800);
    expect(created[0]?.title).toBe('QC App (Desktop)');
  });
});
