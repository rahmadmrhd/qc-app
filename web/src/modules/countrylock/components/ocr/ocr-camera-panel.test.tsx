import type { ScanEntry, ScanOutcome } from '@countrylock/credentials/pool';
import type { OcrWord } from '@countrylock/ocr/assets';
import { DEFAULT_LABEL_FORMAT } from '@countrylock/ocr/label-format';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { pickSelect } from '@/test/link-field';
import type { OcrEngine, OcrLoadError } from '../../ocr/ocr-engine';
import { OcrCameraPanel } from './ocr-camera-panel';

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
  word('A0B1C2', 100, 30),
];

const fakeBitmap = () => ({ width: 100, height: 100, close: vi.fn() }) as unknown as ImageBitmap;

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'mediaDevices');
  localStorage.clear();
});

describe('OcrCameraPanel', () => {
  test('menampilkan pilih kamera (Select), putar, zoom, kandidat n/5, ketuk kandidat -> addScan, dan tombol X', async () => {
    const media = fakeStream({ zoom: { min: 1, max: 4, step: 0.5 } });
    setMediaDevices(media.stream, [
      { id: 'cam-1', label: 'Webcam Utama' },
      { id: 'cam-2', label: 'Webcam USB' },
    ]);
    let calls = 0;
    const dispose = vi.fn();
    const engine: OcrEngine = {
      recognize: vi.fn(async () => {
        calls += 1;
        return calls <= 2 ? VALID_WORDS : [];
      }),
      dispose,
    };
    const onAddScan = vi.fn(async (_e: ScanEntry): Promise<ScanOutcome> => 'added');
    const onCameraChange = vi.fn();
    const onRotate = vi.fn();
    const onClose = vi.fn();
    const user = userEvent.setup();

    const view = render(
      <OcrCameraPanel
        cameraId="cam-1"
        rotate={0}
        format={DEFAULT_LABEL_FORMAT}
        onCameraChange={onCameraChange}
        onRotate={onRotate}
        onClose={onClose}
        onAddScan={onAddScan}
        createEngine={async () => engine}
        captureFrame={async () => fakeBitmap()}
        frameIntervalMs={10}
      />,
    );

    expect(screen.getByText('Kamera OCR')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('2/5')).toBeInTheDocument());
    expect(screen.getByTestId('zoom-slider')).toBeInTheDocument();

    // Pilih kamera lewat Select.
    await pickSelect(screen, 'Kamera', 'Webcam USB');
    expect(onCameraChange).toHaveBeenCalledWith('cam-2');

    // Putar 90 derajat.
    await user.click(screen.getByRole('button', { name: /putar/i }));
    expect(onRotate).toHaveBeenCalledOnce();

    // Ketuk kandidat langsung memasukkan ke antrean.
    await user.click(screen.getByRole('button', { name: /admin.*A0B1C2/i }));
    await waitFor(() => expect(onAddScan).toHaveBeenCalledTimes(1));

    // Tombol X mematikan OCR.
    await user.click(screen.getByRole('button', { name: /tutup kamera ocr/i }));
    expect(onClose).toHaveBeenCalledOnce();

    // Dilepas -> hentikan kamera dan dispose mesin.
    view.unmount();
    expect(media.track.stop).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  test('outdated menampilkan teks Perbarui aplikasi desktop; failed menampilkan Coba lagi', async () => {
    const media = fakeStream();
    setMediaDevices(media.stream);

    const first = render(
      <OcrCameraPanel
        cameraId=""
        rotate={0}
        format={DEFAULT_LABEL_FORMAT}
        onCameraChange={vi.fn()}
        onRotate={vi.fn()}
        onClose={vi.fn()}
        onAddScan={vi.fn(async (): Promise<ScanOutcome> => 'added')}
        createEngine={() => Promise.reject<OcrEngine>('outdated' satisfies OcrLoadError)}
        captureFrame={async () => fakeBitmap()}
      />,
    );

    await waitFor(() => expect(screen.getByText('Perbarui aplikasi desktop')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Coba lagi' })).not.toBeInTheDocument();
    first.unmount();

    const engine: OcrEngine = { recognize: vi.fn(async () => []), dispose: vi.fn() };
    const createEngine = vi
      .fn<() => Promise<OcrEngine>>()
      .mockRejectedValueOnce('failed' satisfies OcrLoadError)
      .mockResolvedValueOnce(engine);
    const user = userEvent.setup();

    render(
      <OcrCameraPanel
        cameraId=""
        rotate={0}
        format={DEFAULT_LABEL_FORMAT}
        onCameraChange={vi.fn()}
        onRotate={vi.fn()}
        onClose={vi.fn()}
        onAddScan={vi.fn(async (): Promise<ScanOutcome> => 'added')}
        createEngine={createEngine}
        captureFrame={async () => fakeBitmap()}
        frameIntervalMs={10}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText('Kamera atau model gagal dimuat')).toBeInTheDocument(),
    );
    await user.click(screen.getByRole('button', { name: 'Coba lagi' }));
    await waitFor(() => expect(createEngine).toHaveBeenCalledTimes(2));
  });
});

test('kamera tersimpan yang sudah dicabut: pilihan dikosongkan agar kamera bawaan dicoba', async () => {
  const media = fakeStream();
  setMediaDevices(media.stream);
  vi.mocked(navigator.mediaDevices.getUserMedia).mockImplementation(async (constraints) => {
    const video = constraints?.video as MediaTrackConstraints | undefined;
    if (video?.deviceId) {
      throw Object.assign(new Error('x'), { name: 'OverconstrainedError' });
    }
    return media.stream;
  });
  const onCameraChange = vi.fn();
  render(
    <OcrCameraPanel
      cameraId="dicabut"
      rotate={0}
      format={DEFAULT_LABEL_FORMAT}
      onCameraChange={onCameraChange}
      onRotate={vi.fn()}
      onClose={vi.fn()}
      onAddScan={vi.fn(async (): Promise<ScanOutcome> => 'added')}
      createEngine={async () => ({ recognize: async () => [], dispose: () => undefined })}
      captureFrame={async () => fakeBitmap()}
    />,
  );
  await waitFor(() => expect(onCameraChange).toHaveBeenCalledWith(''));
});
