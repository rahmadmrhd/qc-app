import type { OcrWord } from '@countrylock/ocr/assets';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { OcrEngine } from '../../ocr/ocr-engine';
import { OcrScanPage } from './ocr-scan-page';

const stop = vi.fn();

const word = (text: string, x: number, y: number): OcrWord => ({
  text,
  x,
  y,
  width: text.length * 10,
  height: 20,
  confidence: 0.99,
});

const WORDS = [
  word('User:', 0, 0),
  word('admin', 60, 0),
  word('Password:', 0, 30),
  word('A0B1X9K2', 100, 30),
];

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const track = {
    stop,
    getCapabilities: () => ({}),
    getSettings: () => ({ deviceId: 'cam-1' }),
    applyConstraints: vi.fn(async () => undefined),
  };
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => ({
        getTracks: () => [track],
        getVideoTracks: () => [track],
      })),
      enumerateDevices: vi.fn(async () => []),
    },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  stop.mockClear();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

function renderPage(recognize = vi.fn(async () => WORDS)) {
  const engine: OcrEngine = { recognize, dispose: vi.fn() };
  render(
    <OcrScanPage
      createEngine={async () => engine}
      captureFrame={async () => ({ width: 640, height: 480, close() {} }) as ImageBitmap}
      frameIntervalMs={1}
    />,
  );
}

const results = () => screen.queryByRole('list', { name: 'Hasil scan', hidden: true });

describe('OcrScanPage', () => {
  test('scan masuk sekali dengan lama baca, kamera mati saat ditutup, lalu bisa diulang', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Mulai scan' }));
    await waitFor(() => expect(results()).not.toBeNull());
    await screen.findByText('Sudah ada di daftar');
    const list = results() as HTMLElement;
    expect(within(list).getAllByRole('listitem', { hidden: true })).toHaveLength(1);
    expect(list.textContent).toContain('admin');
    expect(list.textContent).toContain('dtk');
    expect(screen.getByText(/Bingkai 640×480/)).toBeDefined();

    await user.click(screen.getByRole('button', { name: 'Tutup Kamera OCR' }));
    await waitFor(() => expect(stop).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Hapus semua' }));
    expect(results()).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Mulai scan' }));
    await waitFor(() => expect(results()).not.toBeNull());
  });

  test('hasil tidak ditulis ke localStorage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    renderPage();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Mulai scan' }));
    await waitFor(() => expect(results()).not.toBeNull());
    expect(JSON.stringify(setItem.mock.calls)).not.toContain('A0B1X9K2');
  });

  test('kandidat yang diketuk ditandai manual, tanpa lama baca', async () => {
    let calls = 0;
    renderPage(vi.fn(async () => (calls++ === 0 ? WORDS : [])));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Mulai scan' }));
    await user.click(await screen.findByRole('button', { name: /admin \// }));
    await waitFor(() => expect(results()).not.toBeNull());
    expect(results()?.textContent).toContain('dipilih manual');
    expect(results()?.textContent).not.toContain('dtk');
  });
});
