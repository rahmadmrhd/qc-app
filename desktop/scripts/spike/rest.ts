// Klien REST RouterOS v7 minimal untuk spike: Basic auth, batas waktu, tidak pernah melempar karena status
// HTTP. Jalur selalu literal di kode pemanggil; `id` objek divalidasi bentuknya sebelum masuk URL.

export interface RestOptions {
  host: string;
  port: number;
  user: string;
  /** Kata sandi hanya hidup di closure ini; tak pernah dicatat. */
  password: string;
  timeoutMs?: number;
  /** Dipanggil untuk tiap respons (sudah dalam bentuk bersih dari header). Untuk berkas mentah. */
  onResponse?: (info: RestResult & { method: string; path: string }) => void;
}

export interface RestResult {
  ok: boolean;
  /** 0 = tidak ada respons HTTP (jaringan, waktu habis). */
  status: number;
  ms: number;
  /** JSON terurai, `undefined` bila badan kosong atau bukan JSON. */
  json: unknown;
  text: string;
  error?: string;
}

// Dua bentuk `.id` (terukur di RouterOS 7.22.2, spike 2026-12-06): objek biasa `*1A` (hex), sedangkan berkas
// (/file) memakai `**<karakter alfanumerik>` (mis. `**2akN9OK1f4oJO90tIeblXTFtoYE34r6`). Keduanya tetap ketat:
// tanpa `/` atau `.`, jadi id tak dapat menyelipkan segmen jalur.
const ID_SOURCE = String.raw`(?:\*[0-9A-F]+|\*\*[A-Za-z0-9_+=-]{8,})`;
const PATH = new RegExp(String.raw`^\/rest\/[a-z0-9]+(?:[/-][a-z0-9]+)*(?:\/${ID_SOURCE})?$`);
const ID = new RegExp(`^${ID_SOURCE}$`);

export function isRestId(id: unknown): id is string {
  return typeof id === 'string' && ID.test(id);
}

/** Galat REST RouterOS: `{ error, message, detail }`. */
export function describeRestError(result: RestResult): string {
  const body = result.json as Record<string, unknown> | undefined;
  if (body && typeof body === 'object') {
    const parts = [body.error, body.message, body.detail].filter((p) => p !== undefined);
    if (parts.length > 0) return parts.join(' / ');
  }
  return result.error ?? `HTTP ${result.status}`;
}

export class RestClient {
  private readonly authorization: string;

  constructor(private readonly options: RestOptions) {
    this.authorization = `Basic ${Buffer.from(`${options.user}:${options.password}`).toString('base64')}`;
  }

  private readonly inflight = new Set<Promise<unknown>>();

  /** Menunggu semua permintaan yang sedang terbang (maks. `maxMs`); PUT yang efeknya sudah terjadi tetapi responsnya belum datang. */
  async whenIdle(maxMs: number): Promise<void> {
    const deadline = Date.now() + maxMs;
    while (this.inflight.size > 0 && Date.now() < deadline) {
      await Promise.race([
        Promise.allSettled([...this.inflight]),
        new Promise((resolve) => setTimeout(resolve, Math.max(0, deadline - Date.now()))),
      ]);
    }
  }

  request(
    method: 'GET' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<RestResult> {
    if (!PATH.test(path)) throw new Error(`jalur REST tidak sah: ${path}`);
    const promise = this.send(method, path, body);
    this.inflight.add(promise);
    void promise.finally(() => this.inflight.delete(promise));
    return promise;
  }

  private async send(
    method: 'GET' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<RestResult> {
    const url = `http://${this.options.host}:${this.options.port}${path}`;
    const t0 = performance.now();
    let result: RestResult;
    try {
      const response = await fetch(url, {
        method,
        headers: {
          Authorization: this.authorization,
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
      });
      const text = await response.text();
      let json: unknown;
      if (text.trim() !== '') {
        try {
          json = JSON.parse(text);
        } catch {
          json = undefined;
        }
      }
      result = {
        ok: response.status >= 200 && response.status < 300,
        status: response.status,
        ms: Math.round(performance.now() - t0),
        json,
        text,
      };
    } catch (error) {
      result = {
        ok: false,
        status: 0,
        ms: Math.round(performance.now() - t0),
        json: undefined,
        text: '',
        error: error instanceof Error ? error.message : String(error),
      };
    }
    this.options.onResponse?.({ ...result, method, path });
    return result;
  }

  get(path: string): Promise<RestResult> {
    return this.request('GET', path);
  }

  put(path: string, body: unknown): Promise<RestResult> {
    return this.request('PUT', path, body);
  }

  patch(path: string, id: string, body: unknown): Promise<RestResult> {
    if (!isRestId(id)) throw new Error(`id REST tidak sah: ${id}`);
    return this.request('PATCH', `${path}/${id}`, body);
  }

  getById(path: string, id: string): Promise<RestResult> {
    if (!isRestId(id)) throw new Error(`id REST tidak sah: ${id}`);
    return this.request('GET', `${path}/${id}`);
  }

  delete(path: string, id: string): Promise<RestResult> {
    if (!isRestId(id)) throw new Error(`id REST tidak sah: ${id}`);
    return this.request('DELETE', `${path}/${id}`);
  }

  /** Daftar objek (larik); bukan larik/galat = `[]` disertai hasil mentahnya. */
  async list(path: string): Promise<{ rows: Record<string, unknown>[]; result: RestResult }> {
    const result = await this.get(path);
    const rows =
      result.ok && Array.isArray(result.json)
        ? (result.json as unknown[]).filter(
            (r): r is Record<string, unknown> => r !== null && typeof r === 'object',
          )
        : [];
    return { rows, result };
  }
}

/** `.id` dari respons PUT (objek) atau undefined. */
export function createdId(result: RestResult): string | undefined {
  const json = result.json;
  if (json && typeof json === 'object' && !Array.isArray(json)) {
    const id = (json as Record<string, unknown>)['.id'];
    if (isRestId(id)) return id;
  }
  return undefined;
}
