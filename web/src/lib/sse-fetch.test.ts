import { afterEach, describe, expect, test, vi } from 'vitest';
import { connectSse, SSE_SILENCE_MS } from './sse-fetch';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const streamOf = (...chunks: string[]) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    }),
  );

describe('connectSse', () => {
  test('bingkai terpotong, CRLF, data bersambung, dan komentar detak', async () => {
    const controller = new AbortController();
    const events: [string, unknown][] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        streamOf(
          'retry: 3000\nevent: rea',
          'dy\ndata: {}\n\n: ping\n\n',
          'event: x\r\ndata: {"a":\r\ndata: 1}\r\n\r\nevent: y\ndata: rusak\n\n',
        ),
      ),
    );
    await connectSse({
      url: '/s',
      signal: controller.signal,
      onEvent: (event, data) => events.push([event, data]),
      onDisconnect: () => controller.abort(),
    });
    expect(events).toEqual([
      ['ready', {}],
      ['x', { a: 1 }],
    ]);
  });

  test('ditolak: status dilaporkan, jeda bertambah, abort saat jeda menghentikan', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async () => new Response('', { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    const onDisconnect = vi.fn();
    const done = connectSse({
      url: '/s',
      signal: controller.signal,
      onEvent: () => {},
      onDisconnect,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(onDisconnect).toHaveBeenLastCalledWith(404);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetch).toHaveBeenCalledTimes(2);
    controller.abort();
    await done;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test('aliran diam melewati batas disambung ulang', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async () => new Response(new ReadableStream()));
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    const done = connectSse({ url: '/s', signal: controller.signal, onEvent: () => {} });
    await vi.advanceTimersByTimeAsync(SSE_SILENCE_MS + 1_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    controller.abort();
    await done;
  });
});
