import type { ScanEntry, ScanOutcome } from '@countrylock/credentials/pool';
import type { OcrWord } from '@countrylock/ocr/assets';
import { DEFAULT_LABEL_FORMAT } from '@countrylock/ocr/label-format';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { OcrEngine, OcrLoadError } from './ocr-engine';
import { type UseOcrScanOptions, type UseOcrScanResult, useOcrScan } from './use-ocr-scan';

function fakeStream(caps: Record<string, unknown> = {}) {
  const track = {
    stop: vi.fn(),
    getCapabilities: () => caps,
    getSettings: () => ({ deviceId: 'cam-1' }),
    applyConstraints: vi.fn(async () => undefined),
  };
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
  return { stream, track };
}

function setMediaDevices(stream: MediaStream, devices: Array<{ id: string; label: string }> = []) {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => stream),
      enumerateDevices: vi.fn(async () =>
        devices.map((d) => ({ kind: 'videoinput', deviceId: d.id, label: d.label })),
      ),
    },
  });
}

function word(text: string, x: number, y: number): OcrWord {
  return { text, x, y, width: text.length * 10, height: 20, confidence: 0.99 };
}

const VALID_WORDS: OcrWord[] = [
  word('User:', 0, 0),
  word('admin', 60, 0),
  word('Password:', 0, 30),
  word('A0B1X9K2', 100, 30),
];

const fakeBitmap = () => ({ width: 100, height: 100, close: vi.fn() }) as unknown as ImageBitmap;

let latest: UseOcrScanResult;

function Harness(props: UseOcrScanOptions) {
  const scan = useOcrScan(props);
  latest = scan;
  return (
    <div>
      {/* biome-ignore lint/a11y/useMediaCaption: video palsu untuk tes */}
      <video ref={scan.camera.videoRef} aria-label="video-ocr" />
      <p data-testid="status">{scan.statusText}</p>
      <p data-testid="candidates">
        {scan.candidates.map((c) => `${c.username}/${c.count}`).join(',')}
      </p>
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'mediaDevices');
  localStorage.clear();
});

describe('useOcrScan', () => {
  test('5 bacaan sama memanggil onAddScan sekali dengan source ocr-computer dan tidak menulis password ke localStorage', async () => {
    const media = fakeStream();
    setMediaDevices(media.stream);
    let calls = 0;
    const dispose = vi.fn();
    const recognize = vi.fn(async () => {
      calls += 1;
      return calls <= 5 ? VALID_WORDS : [];
    });
    const engine: OcrEngine = { recognize, dispose };
    const onAddScan = vi.fn(async (_entry: ScanEntry): Promise<ScanOutcome> => 'added');

    render(
      <Harness
        cameraId=""
        rotate={0}
        format={DEFAULT_LABEL_FORMAT}
        onAddScan={onAddScan}
        createEngine={async () => engine}
        captureFrame={async () => fakeBitmap()}
        frameIntervalMs={5}
      />,
    );

    await waitFor(() => expect(onAddScan).toHaveBeenCalledTimes(1));
    expect(onAddScan).toHaveBeenCalledWith({
      username: 'admin',
      password: 'A0B1X9K2',
      seen: [],
      charset: 'upper',
      source: 'ocr-computer',
    });

    // Tidak ada password yang masuk localStorage.
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i) ?? '';
      expect(localStorage.getItem(key) ?? '').not.toContain('A0B1X9K2');
    }
  });

  test('outdated menampilkan "Perbarui aplikasi desktop"', async () => {
    const media = fakeStream();
    setMediaDevices(media.stream);

    render(
      <Harness
        cameraId=""
        rotate={0}
        format={DEFAULT_LABEL_FORMAT}
        onAddScan={vi.fn(async (): Promise<ScanOutcome> => 'added')}
        createEngine={() => Promise.reject<OcrEngine>('outdated' satisfies OcrLoadError)}
        captureFrame={async () => fakeBitmap()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('Perbarui aplikasi desktop'),
    );
    expect(latest.canRetry).toBe(false);
  });

  test('gagal memuat model menampilkan "Kamera atau model gagal dimuat" dan Coba lagi memuat ulang', async () => {
    const media = fakeStream();
    setMediaDevices(media.stream);
    const engine: OcrEngine = { recognize: vi.fn(async () => []), dispose: vi.fn() };
    const createEngine = vi
      .fn<() => Promise<OcrEngine>>()
      .mockRejectedValueOnce('failed' satisfies OcrLoadError)
      .mockResolvedValueOnce(engine);

    render(
      <Harness
        cameraId=""
        rotate={0}
        format={DEFAULT_LABEL_FORMAT}
        onAddScan={vi.fn(async (): Promise<ScanOutcome> => 'added')}
        createEngine={createEngine}
        captureFrame={async () => fakeBitmap()}
        frameIntervalMs={5}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('Kamera atau model gagal dimuat'),
    );
    expect(latest.canRetry).toBe(true);

    act(() => latest.retry());
    await waitFor(() => expect(createEngine).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('Belum ada teks'));
  });

  test('panel dilepas menghentikan kamera dan memanggil dispose pada mesin', async () => {
    const media = fakeStream();
    setMediaDevices(media.stream);
    const dispose = vi.fn();
    const engine: OcrEngine = { recognize: vi.fn(async () => []), dispose };

    const view = render(
      <Harness
        cameraId=""
        rotate={0}
        format={DEFAULT_LABEL_FORMAT}
        onAddScan={vi.fn(async (): Promise<ScanOutcome> => 'added')}
        createEngine={async () => engine}
        captureFrame={async () => fakeBitmap()}
        frameIntervalMs={5}
      />,
    );

    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('Belum ada teks'));
    expect(media.track.stop).not.toHaveBeenCalled();
    expect(dispose).not.toHaveBeenCalled();

    view.unmount();
    expect(media.track.stop).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  test('teks tidak cocok format menampilkan "Label tidak cocok dengan format"; ketuk kandidat memanggil onAddScan', async () => {
    const media = fakeStream();
    setMediaDevices(media.stream);
    let step = 0;
    const recognize = vi.fn(async () => {
      step += 1;
      if (step === 1) return [word('Hello', 0, 0), word('World', 60, 0)];
      if (step === 2) return VALID_WORDS;
      return [];
    });
    const engine: OcrEngine = { recognize, dispose: vi.fn() };
    const onAddScan = vi.fn(async (): Promise<ScanOutcome> => 'exists');

    render(
      <Harness
        cameraId=""
        rotate={0}
        format={DEFAULT_LABEL_FORMAT}
        onAddScan={onAddScan}
        createEngine={async () => engine}
        captureFrame={async () => fakeBitmap()}
        frameIntervalMs={20}
      />,
    );

    await waitFor(() => expect(latest.candidates).toHaveLength(1));
    expect(latest.statusText).toBe('Sedang membaca');

    const picked = latest.candidates[0];
    expect(picked).toBeDefined();
    if (picked) {
      await act(async () => {
        await latest.pick(picked);
      });
    }
    expect(onAddScan).toHaveBeenCalledTimes(1);
    expect(latest.statusText).toBe('Sudah ada di antrean');
  });
});

describe('useOcrScan: galat sesudah siap', () => {
  const renderScan = (engine: OcrEngine, onAddScan: () => Promise<ScanOutcome>) =>
    render(
      <Harness
        cameraId=""
        rotate={0}
        format={DEFAULT_LABEL_FORMAT}
        onAddScan={onAddScan}
        createEngine={async () => engine}
        captureFrame={async () => fakeBitmap()}
        frameIntervalMs={5}
      />,
    );

  test('worker rusak sesudah siap: galat + Coba lagi, bukan terus "Belum ada teks"', async () => {
    setMediaDevices(fakeStream().stream);
    const dispose = vi.fn();
    const engine: OcrEngine = {
      recognize: vi.fn(async () => {
        throw new Error('Worker OCR berhenti karena galat');
      }),
      dispose,
    };
    renderScan(engine, async () => 'added');
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('Kamera atau model gagal dimuat'),
    );
    expect(latest.canRetry).toBe(true);
    expect(dispose).toHaveBeenCalled();
  });

  test('galat addScan tidak ditampilkan sebagai label tidak cocok', async () => {
    setMediaDevices(fakeStream().stream);
    let calls = 0;
    const engine: OcrEngine = {
      recognize: vi.fn(async () => {
        calls += 1;
        return calls <= 5 ? VALID_WORDS : [];
      }),
      dispose: vi.fn(),
    };
    renderScan(engine, async () => {
      throw new Error('IPC rahasia A0B1X9K2');
    });
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('Gagal menambahkan ke antrean'),
    );
    expect(screen.getByTestId('status')).not.toHaveTextContent('A0B1X9K2');
  });
});
