import type { OcrWord } from '@countrylock/ocr/assets';
import type { OcrWorkerRequest, OcrWorkerResponse } from './ocr.worker';

export interface OcrEngine {
  recognize(image: ImageBitmap): Promise<OcrWord[]>;
  dispose(): void;
}

export type OcrLoadError = 'outdated' | 'failed';

export interface CreateOcrEngineOptions {
  /** Suntikan worker untuk tes unit; bawaan membuat Web Worker modul `ocr.worker.ts`. */
  createWorker?: () => Worker;
}

interface PendingRequest {
  resolve(words: OcrWord[]): void;
  reject(error: Error): void;
}

function defaultCreateWorker(): Worker {
  return new Worker(new URL('./ocr.worker.ts', import.meta.url), { type: 'module' });
}

export function createOcrEngine(
  onProgress?: (loaded: number, total: number) => void,
  options: CreateOcrEngineOptions = {},
): Promise<OcrEngine> {
  const worker = (options.createWorker ?? defaultCreateWorker)();
  let nextId = 1;
  let disposed = false;
  let ready = false;
  const pending = new Map<number, PendingRequest>();

  const rejectAll = (error: Error): void => {
    for (const req of pending.values()) {
      req.reject(error);
    }
    pending.clear();
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
    rejectAll(new Error('Mesin OCR telah dihentikan'));
  };

  return new Promise<OcrEngine>((resolveInit, rejectInit) => {
    const failInit = (code: OcrLoadError): void => {
      if (ready || disposed) return;
      dispose();
      rejectInit(code);
    };

    worker.onerror = () => {
      if (!ready) {
        failInit('failed');
        return;
      }
      // Worker bisa mati total: recognize berikutnya tak boleh menggantung.
      rejectAll(new Error('Worker OCR berhenti karena galat'));
      dispose();
    };

    worker.onmessage = (event: MessageEvent<OcrWorkerResponse>) => {
      const msg = event.data;
      if (msg.type === 'progress') {
        onProgress?.(msg.loaded, msg.total);
        return;
      }
      if (msg.type === 'ready') {
        if (disposed) return;
        ready = true;
        resolveInit({
          recognize(image: ImageBitmap): Promise<OcrWord[]> {
            if (disposed) {
              return Promise.reject(new Error('Mesin OCR telah dihentikan'));
            }
            const id = nextId++;
            return new Promise<OcrWord[]>((resolve, reject) => {
              pending.set(id, { resolve, reject });
              const request: OcrWorkerRequest = { type: 'recognize', id, image };
              worker.postMessage(request, [image]);
            });
          },
          dispose,
        });
        return;
      }
      if (msg.type === 'init-error') {
        failInit(msg.code === 'outdated' ? 'outdated' : 'failed');
        return;
      }
      if (msg.type === 'result') {
        const req = pending.get(msg.id);
        if (!req) return;
        pending.delete(msg.id);
        req.resolve(msg.words);
        return;
      }
      if (msg.type === 'recognize-error') {
        const req = pending.get(msg.id);
        if (!req) return;
        pending.delete(msg.id);
        req.reject(new Error(msg.message));
      }
    };

    const initMsg: OcrWorkerRequest = { type: 'init' };
    worker.postMessage(initMsg);
  });
}
