// Pembaca SSE lewat `fetch` + stream (bukan `EventSource`: perlu header sendiri dan lewat proksi `app://qc`).
// Dipakai sambungan OCR ponsel <-> komputer di kedua sisi. Menyambung ulang sendiri dengan jeda bertambah.

/** Server mengirim detak tiap 5 detik; diam selama ini = sambungan dianggap mati. */
export const SSE_SILENCE_MS = 15_000;
const BACKOFF_MIN_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;

export interface SseOptions {
  url: string;
  headers?: Record<string, string>;
  /** Membatalkan aliran dan jeda sambung ulang. */
  signal: AbortSignal;
  /** `data` sudah di-parse JSON; bingkai dengan data bukan JSON diabaikan. `ready` = tersambung. */
  onEvent(event: string, data: unknown): void;
  /** Aliran putus atau ditolak; `status` = status HTTP bila ditolak, `null` bila jaringan/aliran berakhir. */
  onDisconnect?(status: number | null): void;
}

export async function connectSse(options: SseOptions): Promise<void> {
  const { signal } = options;
  let delay = BACKOFF_MIN_MS;
  while (!signal.aborted) {
    const status = await readOnce(options, () => {
      delay = BACKOFF_MIN_MS;
    });
    if (signal.aborted) return;
    options.onDisconnect?.(status);
    if (signal.aborted) return;
    await sleep(delay, signal);
    delay = Math.min(delay * 2, BACKOFF_MAX_MS);
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function readOnce(options: SseOptions, onReady: () => void): Promise<number | null> {
  const attempt = new AbortController();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const stop = () => {
    attempt.abort();
    reader?.cancel().catch(() => undefined);
  };
  options.signal.addEventListener('abort', stop, { once: true });
  let watchdog = setTimeout(stop, SSE_SILENCE_MS);
  try {
    const response = await fetch(options.url, {
      headers: { accept: 'text/event-stream', ...options.headers },
      cache: 'no-store',
      signal: attempt.signal,
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      return response.status;
    }
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let event = 'message';
    let data: string[] = [];
    while (!attempt.signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      clearTimeout(watchdog);
      watchdog = setTimeout(stop, SSE_SILENCE_MS);
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const raw of lines) {
        const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        else if (line === '') {
          if (data.length > 0 && !options.signal.aborted) {
            if (event === 'ready') onReady();
            const parsed = parseJson(data.join('\n'));
            if (parsed !== undefined) options.onEvent(event, parsed);
          }
          event = 'message';
          data = [];
        }
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(watchdog);
    options.signal.removeEventListener('abort', stop);
    reader?.cancel().catch(() => undefined);
  }
}
