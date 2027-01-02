// Server OCR link tiruan untuk tes: aliran SSE yang dikendalikan dan catatan semua POST.
import { vi } from 'vitest';

export function fakeOcrServer() {
  const streams: { url: string; send(event: string, data?: unknown): void; aborted: boolean }[] =
    [];
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  /** Status gagal berikutnya per jalur, dipakai sekali per entri. */
  const failures: Record<string, number[]> = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('computer-stream')) {
        const refused = failures['computer-stream']?.shift();
        if (refused !== undefined) return new Response('', { status: refused });
        let controller!: ReadableStreamDefaultController<Uint8Array>;
        const body = new ReadableStream<Uint8Array>({
          start: (c) => {
            controller = c;
          },
        });
        const stream = {
          url,
          aborted: false,
          send(event: string, data: unknown = {}) {
            controller.enqueue(
              new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
            );
          },
        };
        init?.signal?.addEventListener('abort', () => {
          stream.aborted = true;
        });
        streams.push(stream);
        stream.send('ready');
        return new Response(body);
      }
      const path = url.replace('/api/v1/ocr-link/', '');
      posts.push({ path, body: JSON.parse(String(init?.body ?? 'null')) });
      const status = failures[path]?.shift();
      // 0 = permintaan menggantung sampai dibatalkan.
      if (status === 0) {
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
        });
      }
      if (status !== undefined) return new Response('', { status });
      return new Response(
        JSON.stringify(path === 'codes' ? { code: 'k'.repeat(43), expiresAt: '' } : null),
        { headers: { 'content-type': 'application/json' } },
      );
    }),
  );
  return {
    streams,
    posts,
    failures,
    stream: () => {
      const last = streams.at(-1);
      if (!last) throw new Error('belum ada aliran');
      return last;
    },
    of: (path: string) => posts.filter((post) => post.path === path).map((post) => post.body),
  };
}
