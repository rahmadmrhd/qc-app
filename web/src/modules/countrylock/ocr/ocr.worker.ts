import { OCR_BASE_PATH, OCR_FILES, OCR_RUNTIME_FILES, type OcrWord } from '@countrylock/ocr/assets';
import * as ort from 'onnxruntime-web';
import { PaddleOcrService } from 'ppu-paddle-ocr/web';

// Pastikan ORT selalu memakai berkas lokal dari asal sendiri (bukan CDN) dengan 1 thread WASM.
ort.env.wasm.wasmPaths = OCR_BASE_PATH;
ort.env.wasm.numThreads = 1;

export type OcrWorkerRequest =
  | { type: 'init' }
  | { type: 'recognize'; id: number; image: ImageBitmap };

export type OcrWorkerResponse =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready' }
  | { type: 'init-error'; code: 'outdated' | 'failed'; message?: string }
  | { type: 'result'; id: number; words: OcrWord[] }
  | { type: 'recognize-error'; id: number; message: string };

class OutdatedAssetError extends Error {
  constructor(url: string) {
    super(`Aset OCR tidak ditemukan (404): ${url}`);
    this.name = 'OutdatedAssetError';
  }
}

let service: PaddleOcrService | null = null;

// Pustaka menelan galat deteksi/pengenalan (hanya `console.error`) lalu mengembalikan []: tanpa ini mesin rusak
// (mis. kehabisan memori) tampak sebagai "Belum ada teks".
let swallowed = false;
const logError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  if (/^(Error (during|processing)|Text detection failed)/.test(String(args[0]))) swallowed = true;
  logError(...args);
};

function post(msg: OcrWorkerResponse): void {
  self.postMessage(msg);
}

async function fetchWithProgress(
  url: string,
  onChunk: (bytes: number) => void,
  onContentLength: (len: number) => void,
): Promise<ArrayBuffer> {
  const response = await fetch(url, { cache: 'default' });
  if (response.status === 404) {
    throw new OutdatedAssetError(url);
  }
  if (!response.ok) {
    throw new Error(`Gagal memuat aset OCR (${response.status}): ${url}`);
  }
  const headerLen = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(headerLen) && headerLen > 0) {
    onContentLength(headerLen);
  }
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (headerLen <= 0) onContentLength(buffer.byteLength);
    onChunk(buffer.byteLength);
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      onChunk(value.byteLength);
    }
  }
  if (headerLen <= 0 && received > 0) {
    onContentLength(received);
  }
  const out = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer;
}

async function ensureMjsExists(url: string): Promise<void> {
  const response = await fetch(url, { method: 'HEAD', cache: 'default' });
  if (response.status === 404) {
    throw new OutdatedAssetError(url);
  }
}

async function initOcr(): Promise<void> {
  const urls = {
    detection: `${OCR_BASE_PATH}${OCR_FILES.detection}`,
    recognition: `${OCR_BASE_PATH}${OCR_FILES.recognition}`,
    dictionary: `${OCR_BASE_PATH}${OCR_FILES.dictionary}`,
    wasm: `${OCR_BASE_PATH}${OCR_RUNTIME_FILES.wasm}`,
    mjs: `${OCR_BASE_PATH}${OCR_RUNTIME_FILES.mjs}`,
  };

  let loaded = 0;
  let total = 0;
  const onChunk = (bytes: number) => {
    loaded += bytes;
    post({ type: 'progress', loaded, total: Math.max(total, loaded) });
  };
  const onLength = (len: number) => {
    total += len;
    post({ type: 'progress', loaded, total: Math.max(total, loaded) });
  };

  await ensureMjsExists(urls.mjs);

  const [detection, recognition, charactersDictionary, wasmBinary] = await Promise.all([
    fetchWithProgress(urls.detection, onChunk, onLength),
    fetchWithProgress(urls.recognition, onChunk, onLength),
    fetchWithProgress(urls.dictionary, onChunk, onLength),
    fetchWithProgress(urls.wasm, onChunk, onLength),
  ]);

  ort.env.wasm.wasmPaths = OCR_BASE_PATH;
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = new Uint8Array(wasmBinary);

  const next = new PaddleOcrService({
    model: {
      detection,
      recognition,
      charactersDictionary,
    },
    session: {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    },
    recognition: {
      charactersDictionary: [],
      mainThreadYieldMs: 0,
    },
  });
  await next.initialize();
  service = next;
  post({ type: 'ready' });
}

async function recognizeBitmap(id: number, bitmap: ImageBitmap): Promise<void> {
  try {
    if (!service) {
      throw new Error('Mesin OCR belum siap');
    }
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Konteks canvas 2D tidak tersedia di worker');
    }
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();

    swallowed = false;
    const result = await service.recognize(canvas, { flatten: true, noCache: true });
    if (swallowed && result.results.length === 0) throw new Error('Pembacaan OCR gagal');
    const words: OcrWord[] = result.results.map((item) => ({
      text: item.text,
      x: item.box.x,
      y: item.box.y,
      width: item.box.width,
      height: item.box.height,
      confidence: item.confidence,
    }));
    post({ type: 'result', id, words });
  } catch (error) {
    bitmap.close();
    const message = error instanceof Error ? error.message : String(error);
    post({ type: 'recognize-error', id, message });
  }
}

self.onmessage = (event: MessageEvent<OcrWorkerRequest>) => {
  const msg = event.data;
  if (msg.type === 'init') {
    initOcr().catch((error: unknown) => {
      if (error instanceof OutdatedAssetError) {
        post({ type: 'init-error', code: 'outdated', message: error.message });
      } else {
        post({
          type: 'init-error',
          code: 'failed',
          message: error instanceof Error ? error.message : String(error),
        });
      }
    });
    return;
  }
  if (msg.type === 'recognize') {
    void recognizeBitmap(msg.id, msg.image);
  }
};
