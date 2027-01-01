import type { OcrWord } from '@countrylock/ocr/assets';
import { describe, expect, test, vi } from 'vitest';
import { createOcrEngine } from './ocr-engine';

type MsgHandler = (event: MessageEvent<unknown>) => void;
type ErrHandler = (event: ErrorEvent) => void;

interface FakeWorker {
  postMessage: ReturnType<typeof vi.fn>;
  terminate: ReturnType<typeof vi.fn>;
  onmessage: MsgHandler | null;
  onerror: ErrHandler | null;
  emit(data: unknown): void;
  emitError(message?: string): void;
}

function makeFakeWorker(): FakeWorker {
  const worker: FakeWorker = {
    postMessage: vi.fn(),
    terminate: vi.fn(),
    onmessage: null,
    onerror: null,
    emit(data) {
      worker.onmessage?.({ data } as MessageEvent<unknown>);
    },
    emitError(message = 'worker crash') {
      worker.onerror?.({ message } as ErrorEvent);
    },
  };
  return worker;
}

function fakeBitmap(): ImageBitmap {
  return { width: 320, height: 180, close: vi.fn() } as unknown as ImageBitmap;
}

describe('createOcrEngine', () => {
  test('galat worker sesudah siap: mesin dianggap rusak, recognize berikutnya ditolak', async () => {
    const worker = makeFakeWorker();
    const enginePromise = createOcrEngine(undefined, {
      createWorker: () => worker as unknown as Worker,
    });
    worker.emit({ type: 'ready' });
    const engine = await enginePromise;
    const running = engine.recognize(fakeBitmap());
    worker.emitError();
    await expect(running).rejects.toThrow();
    await expect(engine.recognize(fakeBitmap())).rejects.toThrow();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  test('meneruskan kemajuan muat dan mengembalikan OcrWord[] dari worker', async () => {
    const worker = makeFakeWorker();
    const progress: Array<[number, number]> = [];
    const enginePromise = createOcrEngine((loaded, total) => progress.push([loaded, total]), {
      createWorker: () => worker as unknown as Worker,
    });

    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'init' });
    worker.emit({ type: 'progress', loaded: 50, total: 100 });
    worker.emit({ type: 'progress', loaded: 100, total: 100 });
    worker.emit({ type: 'ready' });

    const engine = await enginePromise;
    expect(progress).toEqual([
      [50, 100],
      [100, 100],
    ]);

    const bitmap = fakeBitmap();
    const words: OcrWord[] = [
      { text: 'User:', x: 10, y: 20, width: 40, height: 16, confidence: 0.98 },
      { text: 'admin', x: 56, y: 20, width: 48, height: 16, confidence: 0.95 },
    ];
    const recognizePromise = engine.recognize(bitmap);
    const call = worker.postMessage.mock.calls[1];
    expect(call?.[0]).toMatchObject({ type: 'recognize', id: 1, image: bitmap });
    expect(call?.[1]).toEqual([bitmap]);

    worker.emit({ type: 'result', id: 1, words });
    await expect(recognizePromise).resolves.toEqual(words);

    engine.dispose();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  test('jawaban error outdated (404) menolak dengan outdated dan menghentikan worker', async () => {
    const worker = makeFakeWorker();
    const enginePromise = createOcrEngine(undefined, {
      createWorker: () => worker as unknown as Worker,
    });

    worker.emit({ type: 'init-error', code: 'outdated' });
    await expect(enginePromise).rejects.toBe('outdated');
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  test('galat init lain atau onerror menolak dengan failed dan menghentikan worker', async () => {
    const worker1 = makeFakeWorker();
    const p1 = createOcrEngine(undefined, {
      createWorker: () => worker1 as unknown as Worker,
    });
    worker1.emit({ type: 'init-error', code: 'failed', message: 'boom' });
    await expect(p1).rejects.toBe('failed');
    expect(worker1.terminate).toHaveBeenCalledTimes(1);

    const worker2 = makeFakeWorker();
    const p2 = createOcrEngine(undefined, {
      createWorker: () => worker2 as unknown as Worker,
    });
    worker2.emitError('script failed');
    await expect(p2).rejects.toBe('failed');
    expect(worker2.terminate).toHaveBeenCalledTimes(1);
  });

  test('galat recognize menolak permintaan terkait tanpa membocorkan data gambar', async () => {
    const worker = makeFakeWorker();
    const p = createOcrEngine(undefined, {
      createWorker: () => worker as unknown as Worker,
    });
    worker.emit({ type: 'ready' });
    const engine = await p;

    const r = engine.recognize(fakeBitmap());
    worker.emit({ type: 'recognize-error', id: 1, message: 'gagal inference' });
    await expect(r).rejects.toThrow('gagal inference');
    engine.dispose();
  });

  test('dispose saat recognize berjalan menolak permintaan yang menunggu', async () => {
    const worker = makeFakeWorker();
    const p = createOcrEngine(undefined, {
      createWorker: () => worker as unknown as Worker,
    });
    worker.emit({ type: 'ready' });
    const engine = await p;

    const r = engine.recognize(fakeBitmap());
    engine.dispose();
    await expect(r).rejects.toThrow();
  });
});
