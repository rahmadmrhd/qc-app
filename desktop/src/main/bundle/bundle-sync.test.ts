import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BundleStatus } from '@countrylock/bundle-types';
import type { ClFileRole, ClManifest } from '@shared/countrylock-bundle';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { defaultSettings } from '../../../test-support/make-bundle';
import { removeTempDirSync } from '../../../test-support/safe-rm';
import { type BundleStore, createBundleStore } from './bundle-store';
import { createBundleSync } from './bundle-sync';

const SERVER = 'https://qc.test';
const API = `${SERVER}/api/desktop/countrylock`;
const TOKEN = 't'.repeat(40);
const T0 = Date.parse('2026-11-28T00:00:00.000Z');

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

interface Served {
  manifest: ClManifest;
  blobs: Map<string, Uint8Array>;
  etag: string;
}

function serve(
  entries: { path: string; role: ClFileRole; bytes: Uint8Array }[],
  options: { number?: number; minApp?: string } = {},
): Served {
  const number = options.number ?? 1;
  const blobs = new Map<string, Uint8Array>();
  const files = entries.map((entry) => {
    blobs.set(sha(entry.bytes), entry.bytes);
    return {
      path: entry.path,
      role: entry.role,
      sha256: sha(entry.bytes),
      size: entry.bytes.length,
    };
  });
  const manifest: ClManifest = {
    schema: 2,
    minApp: options.minApp ?? '0.0.0',
    number,
    computerHash: 'c'.repeat(64),
    routerHash: 'd'.repeat(64),
    files,
    firmwares: [],
  };
  return { manifest, blobs, etag: `${number}-abcdef` };
}

const SETTINGS = utf8(JSON.stringify(defaultSettings()));
const SCRIPT = utf8('/ip address print\r\n');
const simple = (): Served =>
  serve([
    { path: 'settings.json', role: 'settings', bytes: SETTINGS },
    { path: 'mikrotik/v7.rsc', role: 'script', bytes: SCRIPT },
  ]);

function streamOf(
  bytes: Uint8Array,
  options: { chunk?: number; cutAt?: number } = {},
): ReadableStream<Uint8Array> {
  const chunk = options.chunk ?? 64 * 1024;
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (options.cutAt !== undefined && offset >= options.cutAt) {
        controller.error(new Error('koneksi putus'));
        return;
      }
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      const end = Math.min(
        offset + chunk,
        bytes.length,
        options.cutAt !== undefined ? options.cutAt : Number.POSITIVE_INFINITY,
      );
      controller.enqueue(bytes.slice(offset, end));
      offset = end;
    },
  });
}

interface FileBehavior {
  cutAt?: number;
  ignoreRange?: boolean;
  wrongContentRangeStart?: boolean;
  chunk?: number;
  status?: number;
  /** Isi pengganti (ukuran sama) agar sha256 tak cocok. */
  swap?: Uint8Array;
}

interface Call {
  url: string;
  headers: Record<string, string>;
  credentials: string | undefined;
  cache: string | undefined;
}

let dir: string;
let clock: number;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qc-bundle-sync-'));
  clock = T0;
});
afterEach(() => {
  removeTempDirSync(dir);
});

function setup(
  handler: (url: string, call: Call) => Response | Promise<Response>,
  options: {
    token?: string | null;
    appVersion?: string;
    minIntervalMs?: number;
    progressIntervalMs?: number;
    tickMs?: number;
    wrapStore?: (store: BundleStore) => BundleStore;
    watch?: (status: BundleStatus) => void;
  } = {},
) {
  const calls: Call[] = [];
  const statuses: BundleStatus[] = [];
  const base = createBundleStore(dir);
  const store = options.wrapStore?.(base) ?? base;
  const sync = createBundleSync({
    serverUrl: () => SERVER,
    token: options.token === undefined ? TOKEN : options.token,
    appVersion: options.appVersion ?? '0.1.0',
    store,
    onStatus: (status) => {
      statuses.push(status);
      options.watch?.(status);
    },
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const call: Call = {
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
        credentials: init?.credentials,
        cache: init?.cache,
      };
      calls.push(call);
      return handler(call.url, call);
    }) as typeof fetch,
    now: () => clock,
    ...(options.minIntervalMs === undefined ? {} : { minIntervalMs: options.minIntervalMs }),
    ...(options.progressIntervalMs === undefined
      ? {}
      : { progressIntervalMs: options.progressIntervalMs }),
    ...(options.tickMs === undefined ? {} : { tickMs: options.tickMs }),
  });
  return { sync, store, calls, statuses };
}

/** Server palsu yang mengikuti protokol: ETag/304 di manifest, Range di berkas. */
function server(served: Served, files: (sha: string) => FileBehavior = () => ({})) {
  return (url: string, call: Call): Response => {
    if (url === `${API}/manifest`) {
      if (call.headers['If-None-Match'] === `"${served.etag}"`) {
        return new Response(null, { status: 304 });
      }
      return new Response(JSON.stringify(served.manifest), {
        status: 200,
        headers: { etag: `"${served.etag}"`, 'content-type': 'application/json' },
      });
    }
    const hash = url.slice(`${API}/files/`.length);
    const real = served.blobs.get(hash);
    if (!real) return new Response(null, { status: 404 });
    const behavior = files(hash);
    if (behavior.status) return new Response(null, { status: behavior.status });
    const bytes = behavior.swap ?? real;
    const range = /^bytes=(\d+)-$/.exec(call.headers.Range ?? '');
    if (range && !behavior.ignoreRange) {
      const start = Number(range[1]);
      const part = bytes.slice(start);
      const shown = behavior.wrongContentRangeStart ? start + 1 : start;
      return new Response(streamOf(part, behavior), {
        status: 206,
        headers: { 'content-range': `bytes ${shown}-${bytes.length - 1}/${bytes.length}` },
      });
    }
    return new Response(streamOf(bytes, behavior), { status: 200 });
  };
}

const phasesOf = (statuses: BundleStatus[]): (string | null)[] => {
  const out: (string | null)[] = [];
  for (const status of statuses) {
    if (status.phase !== null && out.at(-1) !== status.phase) out.push(status.phase);
  }
  return out;
};

describe('createBundleSync', () => {
  test('(a) tanpa token: disabled dan nol panggilan', async () => {
    const { sync, calls } = setup(() => new Response('x'), { token: null });
    expect(sync.status().state).toBe('disabled');
    expect((await sync.refresh()).state).toBe('disabled');
    expect((await sync.refresh({ force: true })).state).toBe('disabled');
    expect(calls).toHaveLength(0);
  });

  test('(b) bundel pertama: fase berurutan, state.ready, etag, header dan credentials omit', async () => {
    const served = simple();
    const { sync, store, calls, statuses } = setup(server(served));
    const status = await sync.refresh();
    expect(status.state).toBe('ok');
    expect(status.error).toBeNull();
    expect(status.readyNumber).toBe(1);
    expect(status.activeNumber).toBeNull();
    expect(status.syncedAt).toBe('2026-11-28T00:00:00.000Z');
    expect(phasesOf(statuses)).toEqual(['manifest', 'download', 'verify', 'activate']);
    expect(statuses.at(-1)?.state).toBe('ok');
    const progress = statuses.filter((s) => s.progress).map((s) => s.progress);
    const bytes = SETTINGS.length + SCRIPT.length;
    expect(progress.at(-1)).toEqual({
      done: 2,
      total: 2,
      doneBytes: bytes,
      totalBytes: bytes,
      active: [],
    });

    const state = store.readState();
    expect(state.ready).toBe(1);
    expect(state.active).toBeNull();
    expect(state.etag).toBe('1-abcdef');
    expect(store.readManifest(1)).toEqual(served.manifest);
    for (const [hash, bytes] of served.blobs) {
      expect(store.readBlob(hash)?.equals(Buffer.from(bytes))).toBe(true);
    }
    expect(calls.length).toBe(3);
    for (const call of calls) {
      expect(call.headers.Authorization).toBe(`Bearer ${TOKEN}`);
      expect(call.credentials).toBe('omit');
      expect(call.url).not.toContain(TOKEN);
    }
    expect(JSON.stringify(statuses)).not.toContain(TOKEN);
    expect(JSON.stringify(sync.status())).not.toContain(TOKEN);
  });

  test('(c) 304 dengan semua blob utuh = ok tanpa unduhan; blob hilang diunduh ulang', async () => {
    const served = simple();
    const first = setup(server(served));
    await first.sync.refresh();

    clock += 60_000;
    const second = setup(server(served));
    const ok = await second.sync.refresh();
    expect(ok.state).toBe('ok');
    expect(second.calls).toHaveLength(1);
    expect(second.calls[0]?.headers['If-None-Match']).toBe('"1-abcdef"');
    expect(second.store.readState().ready).toBe(1);

    clock += 60_000;
    const missing = sha(SCRIPT);
    rmSync(join(dir, 'blobs', missing));
    const third = setup(server(served));
    const again = await third.sync.refresh();
    expect(again.state).toBe('ok');
    expect(third.calls.map((call) => call.url)).toEqual([
      `${API}/manifest`,
      `${API}/files/${missing}`,
    ]);
    expect(third.store.hasBlob(missing, SCRIPT.length)).toBe(true);
  });

  test('(d) sha256 tak cocok = CORRUPT, .part dibuang, state tak berubah', async () => {
    const served = simple();
    const wrong = utf8('/ip address print\r\n'.replace('print', 'prinx'));
    const target = sha(SCRIPT);
    const { sync, store } = setup(
      server(served, (hash) => (hash === target ? { swap: wrong } : {})),
    );
    const before = store.readState();
    const status = await sync.refresh();
    expect(status.state).toBe('error');
    expect(status.error).toBe('CORRUPT');
    expect(store.partSize(target)).toBe(0);
    expect(store.hasBlob(target, SCRIPT.length)).toBe(false);
    expect(store.readState()).toEqual(before);
    expect(store.readManifest(1)).toBeNull();
  });

  test('(e) aliran putus = UNAVAILABLE dengan .part tertinggal; sinkron berikutnya melanjutkan lewat Range', async () => {
    const big = utf8('x'.repeat(300));
    const served = serve([
      { path: 'settings.json', role: 'settings', bytes: SETTINGS },
      { path: 'os/big.cfg', role: 'router', bytes: big },
    ]);
    const bigSha = sha(big);
    const first = setup(
      server(served, (hash) => (hash === bigSha ? { cutAt: 100, chunk: 50 } : {})),
    );
    const failed = await first.sync.refresh();
    expect(failed.error).toBe('UNAVAILABLE');
    expect(first.store.partSize(bigSha)).toBe(100);
    expect(first.store.readState().ready).toBeNull();

    const second = setup(server(served), { minIntervalMs: 0 });
    const ok = await second.sync.refresh();
    expect(ok.state).toBe('ok');
    const fileCalls = second.calls.filter((call) => call.url.endsWith(bigSha));
    expect(fileCalls).toHaveLength(1);
    expect(fileCalls[0]?.headers.Range).toBe('bytes=100-');
    expect(second.store.readBlob(bigSha)?.equals(Buffer.from(big))).toBe(true);
    expect(second.store.partSize(bigSha)).toBe(0);
  });

  test('(f) 200 untuk permintaan Range = mulai dari nol; content-range awal salah = ulang dari nol sekali', async () => {
    const big = utf8('y'.repeat(300));
    const served = serve([
      { path: 'settings.json', role: 'settings', bytes: SETTINGS },
      { path: 'os/big.cfg', role: 'router', bytes: big },
    ]);
    const bigSha = sha(big);
    const cut = setup(server(served, (hash) => (hash === bigSha ? { cutAt: 120, chunk: 60 } : {})));
    await cut.sync.refresh();
    expect(cut.store.partSize(bigSha)).toBe(120);

    // 200 untuk Range
    const ignore = setup(
      server(served, (hash) => (hash === bigSha ? { ignoreRange: true } : {})),
      {
        minIntervalMs: 0,
      },
    );
    expect((await ignore.sync.refresh()).state).toBe('ok');
    expect(ignore.store.readBlob(bigSha)?.equals(Buffer.from(big))).toBe(true);

    // 206 dengan content-range salah
    rmSync(join(dir, 'blobs', bigSha));
    rmSync(join(dir, 'state.json'));
    const cut2 = setup(
      server(served, (hash) => (hash === bigSha ? { cutAt: 120, chunk: 60 } : {})),
    );
    await cut2.sync.refresh();
    expect(cut2.store.partSize(bigSha)).toBe(120);
    const wrong = setup(
      server(served, (hash) => (hash === bigSha ? { wrongContentRangeStart: true } : {})),
      { minIntervalMs: 0 },
    );
    expect((await wrong.sync.refresh()).state).toBe('ok');
    const bigCalls = wrong.calls.filter((call) => call.url.endsWith(bigSha));
    expect(bigCalls.map((call) => call.headers.Range)).toEqual(['bytes=120-', undefined]);
    expect(wrong.store.readBlob(bigSha)?.equals(Buffer.from(big))).toBe(true);
  });

  test('(g) 429 + Retry-After ditahan: force pun tak mengirim apa pun sampai waktunya', async () => {
    const served = simple();
    let limited = true;
    const { sync, calls } = setup((url, call) =>
      limited
        ? new Response(null, { status: 429, headers: { 'retry-after': '120' } })
        : server(served)(url, call),
    );
    const status = await sync.refresh();
    expect(status.state).toBe('error');
    expect(status.error).toBe('RATE_LIMITED');
    expect(status.retryAfterSeconds).toBe(120);
    expect(calls).toHaveLength(1);

    clock += 60_000;
    const held = await sync.refresh({ force: true });
    expect(held.error).toBe('RATE_LIMITED');
    expect(held.retryAfterSeconds).toBe(60);
    expect(sync.status().retryAfterSeconds).toBe(60);
    await sync.refresh();
    expect(calls).toHaveLength(1);

    clock += 61_000;
    limited = false;
    const free = await sync.refresh({ force: true });
    expect(free.state).toBe('ok');
    expect(free.retryAfterSeconds).toBeNull();
    expect(calls.length).toBeGreaterThan(1);
  });

  test('(g2) 429 tanpa Retry-After yang sah = 600 detik', async () => {
    const { sync } = setup(
      () => new Response(null, { status: 429, headers: { 'retry-after': 'besok' } }),
    );
    expect((await sync.refresh()).retryAfterSeconds).toBe(600);
  });

  test('pemeriksaan berkala (quiet): tanpa status "memeriksa", galat yang sama tak berkedip, bundel baru tetap terunduh', async () => {
    const served = simple();
    let online = false;
    const respond = server(served);
    const { sync, statuses } = setup(
      (url, call) => {
        if (!online) throw new Error('luring');
        return respond(url, call);
      },
      { minIntervalMs: 0 },
    );
    await sync.refresh({ quiet: true });
    await sync.refresh({ quiet: true });
    expect(statuses.map((status) => status.state)).toEqual(['error', 'error']);
    online = true;
    await sync.refresh({ quiet: true });
    expect(statuses.some((status) => status.phase === 'manifest')).toBe(false);
    expect(statuses.some((status) => status.phase === 'download')).toBe(true);
    expect(sync.status().state).toBe('ok');
    expect(sync.status().readyNumber).not.toBeNull();
  });

  test('(h) jarak minimum: dua refresh dalam 30 dtk = satu panggilan; force melewatinya', async () => {
    const served = simple();
    const { sync, calls } = setup(server(served));
    await sync.refresh();
    const count = calls.length;
    clock += 10_000;
    await sync.refresh();
    expect(calls).toHaveLength(count);
    await sync.refresh({ force: true });
    expect(calls).toHaveLength(count + 1);
    clock += 31_000;
    await sync.refresh();
    expect(calls).toHaveLength(count + 2);
  });

  test('(i) dua refresh bersamaan berbagi satu proses', async () => {
    const served = simple();
    const { sync, calls } = setup(server(served));
    const [a, b] = await Promise.all([sync.refresh(), sync.refresh({ force: true })]);
    expect(a).toEqual(b);
    expect(calls).toHaveLength(3);
  });

  test('(j) manifest 404, 401, dan 403 = REJECTED; state tak berubah, dengan atau tanpa bundel tersimpan', async () => {
    for (const code of [404, 401, 403]) {
      const empty = setup(() => new Response(null, { status: code }));
      expect((await empty.sync.refresh()).error).toBe('REJECTED');
      expect(empty.store.readState().ready).toBeNull();
      rmSync(join(dir, 'state.json'), { force: true });
    }
    const served = simple();
    const first = setup(server(served));
    await first.sync.refresh();
    const before = first.store.readState();
    for (const code of [404, 401, 403]) {
      clock += 60_000;
      const again = setup(() => new Response(null, { status: code }));
      const status = await again.sync.refresh();
      expect(status.error).toBe('REJECTED');
      expect(status.readyNumber).toBe(1);
      expect(again.store.readState()).toEqual(before);
    }
  });

  test('(k) schema salah atau minApp lebih tinggi = APP_TOO_OLD; manifest tak sah = INVALID; bundel tersimpan tetap', async () => {
    const served = simple();
    const good = setup(server(served));
    await good.sync.refresh();
    const before = good.store.readState();

    const respondWith = (body: unknown) => () =>
      new Response(JSON.stringify(body), { status: 200, headers: { etag: '"9-zz"' } });
    const cases: [unknown, string][] = [
      [{ ...served.manifest, number: 2, minApp: '99.0.0' }, 'APP_TOO_OLD'],
      [{ ...served.manifest, number: 2, schema: 1 }, 'APP_TOO_OLD'],
      [{ ...served.manifest, number: 2, schema: 3 }, 'APP_TOO_OLD'],
      [{ ...served.manifest, number: 2, files: [] }, 'INVALID'],
      [{ ...served.manifest, number: 2, computerHash: 'x' }, 'INVALID'],
    ];
    for (const [body, expected] of cases) {
      clock += 60_000;
      const run = setup(respondWith(body));
      const status = await run.sync.refresh();
      expect(status.state).toBe('error');
      expect(status.error).toBe(expected);
      expect(run.store.readState()).toEqual(before);
      expect(run.store.readManifest(2)).toBeNull();
    }
    clock += 60_000;
    const notJson = setup(() => new Response('<html>', { status: 200 }));
    expect((await notJson.sync.refresh()).error).toBe('INVALID');
    clock += 60_000;
    const huge = setup(() => new Response('{'.padEnd(600 * 1024, ' '), { status: 200 }));
    expect((await huge.sync.refresh()).error).toBe('INVALID');
  });

  test('(l) berkas multi-MiB lulus verifikasi lewat aliran potongan 64 KiB', async () => {
    const big = new Uint8Array(randomBytes(3 * 1024 * 1024));
    const served = serve([
      { path: 'settings.json', role: 'settings', bytes: SETTINGS },
      { path: 'os/big.npk', role: 'router', bytes: big },
    ]);
    const { sync, store } = setup(server(served));
    const status = await sync.refresh();
    expect(status.state).toBe('ok');
    expect(store.hasBlob(sha(big), big.length)).toBe(true);
    expect(sha(store.readBlob(sha(big)) ?? new Uint8Array())).toBe(sha(big));
  });

  test('(m) teks ber-CRLF, BOM, dan non-ASCII lulus karena byte persis', async () => {
    const text = utf8('﻿# skrip\r\n:put "ä€ 日本"\r\n');
    const served = serve([
      { path: 'settings.json', role: 'settings', bytes: SETTINGS },
      { path: 'mikrotik/v7.rsc', role: 'script', bytes: text },
    ]);
    const { sync, store } = setup(server(served));
    expect((await sync.refresh()).state).toBe('ok');
    expect(readFileSync(join(dir, 'blobs', sha(text))).equals(Buffer.from(text))).toBe(true);
    expect(store.readBlob(sha(text))?.equals(Buffer.from(text))).toBe(true);
  });

  test('(n) /files/ 404 di tengah sinkron = UNAVAILABLE dan state tak berubah', async () => {
    const served = simple();
    const target = sha(SCRIPT);
    const { sync, store } = setup(
      server(served, (hash) => (hash === target ? { status: 404 } : {})),
    );
    const before = store.readState();
    const status = await sync.refresh();
    expect(status.error).toBe('UNAVAILABLE');
    expect(store.readState()).toEqual(before);
    expect(store.readManifest(1)).toBeNull();
  });

  test('server mati (fetch gagal) dan 5xx = UNAVAILABLE', async () => {
    const down = setup(() => {
      throw new TypeError('fetch failed');
    });
    expect((await down.sync.refresh()).error).toBe('UNAVAILABLE');
    clock += 60_000;
    const broken = setup(() => new Response(null, { status: 503 }));
    expect((await broken.sync.refresh()).error).toBe('UNAVAILABLE');
  });

  const coded = (code: string): Error => Object.assign(new Error(`${code} palsu`), { code });

  test('galat jaringan ber-.code (ECONNRESET di tengah unduhan, ENOTFOUND saat meminta) tetap UNAVAILABLE', async () => {
    const served = simple();
    const settingsSha = sha(SETTINGS);
    const dropped = setup((url, call) => {
      if (!url.endsWith(settingsSha)) return server(served)(url, call);
      let sent = false;
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            if (sent) return controller.error(coded('ECONNRESET'));
            sent = true;
            controller.enqueue(SETTINGS.slice(0, 5));
          },
        }),
        { status: 200 },
      );
    });
    expect(await dropped.sync.refresh()).toMatchObject({ state: 'error', error: 'UNAVAILABLE' });

    const offline = setup(() => {
      throw coded('ENOTFOUND');
    });
    expect(await offline.sync.refresh()).toMatchObject({ state: 'error', error: 'UNAVAILABLE' });
  });

  test.each<[string, (base: BundleStore, fail: () => void) => Partial<BundleStore>]>([
    [
      'mkdir folder blob',
      (base, fail) => ({
        partPath: (hash) => {
          fail();
          return base.partPath(hash);
        },
      }),
    ],
    [
      'rename .part menjadi blob',
      (base, fail) => ({
        commitPart: (hash, size) => {
          fail();
          base.commitPart(hash, size);
        },
      }),
    ],
    [
      'tulis manifest',
      (base, fail) => ({
        writeManifest: (manifest) => {
          fail();
          base.writeManifest(manifest);
        },
      }),
    ],
    [
      'tulis state',
      (base, fail) => ({
        writeState: (state) => {
          fail();
          base.writeState(state);
        },
      }),
    ],
  ])(
    'galat berkas lokal (%s) = DISK, bukan UNAVAILABLE; sinkron berikutnya mencoba lagi',
    async (_name, patch) => {
      let broken = true;
      const fail = (): void => {
        if (broken) throw coded('ENOSPC');
      };
      const { sync, store } = setup(server(simple()), {
        wrapStore: (base) => ({ ...base, ...patch(base, fail) }),
      });
      expect(await sync.refresh()).toMatchObject({ state: 'error', error: 'DISK' });
      expect(store.readState().ready).toBeNull();

      broken = false;
      expect(await sync.refresh({ force: true })).toMatchObject({
        state: 'ok',
        error: null,
        readyNumber: 1,
      });
    },
  );

  test('.part yang tak dapat dibuka untuk ditulis = DISK', async () => {
    const { sync } = setup(server(simple()), {
      // Jalur `.part` menunjuk folder: membukanya untuk ditulis gagal di sisi berkas lokal.
      wrapStore: (base) => ({ ...base, partPath: () => dir }),
    });
    expect(await sync.refresh()).toMatchObject({ state: 'error', error: 'DISK' });
  });

  test('.part basi yang tak dapat dibuang = DISK', async () => {
    const { sync } = setup(server(simple()), {
      wrapStore: (base) => ({
        ...base,
        partSize: () => Number.MAX_SAFE_INTEGER,
        removePart: () => {
          throw coded('EPERM');
        },
      }),
    });
    expect(await sync.refresh()).toMatchObject({ state: 'error', error: 'DISK' });
  });

  test('304 tetapi waktu sinkron tak dapat ditulis = DISK', async () => {
    let broken = false;
    const { sync } = setup(server(simple()), {
      wrapStore: (base) => ({
        ...base,
        writeState: (state) => {
          if (broken) throw coded('EACCES');
          base.writeState(state);
        },
      }),
    });
    expect((await sync.refresh()).state).toBe('ok');
    broken = true;
    expect(await sync.refresh({ force: true })).toMatchObject({ state: 'error', error: 'DISK' });
  });

  test('bundel baru menggantikan ready lama, prune membuang blob yang tak dirujuk', async () => {
    const v1 = simple();
    const first = setup(server(v1));
    await first.sync.refresh();
    clock += 60_000;
    const v2 = serve(
      [
        { path: 'settings.json', role: 'settings', bytes: SETTINGS },
        { path: 'mikrotik/v7.rsc', role: 'script', bytes: utf8('/system reboot\n') },
      ],
      { number: 2 },
    );
    const second = setup(server(v2));
    const status = await second.sync.refresh();
    expect(status.readyNumber).toBe(2);
    expect(second.store.readState().etag).toBe('2-abcdef');
    expect(second.store.readManifest(2)).toEqual(v2.manifest);
    // ready lama (1) tak dijaga lagi karena hanya satu ready; blob skrip lama dibuang
    expect(second.store.hasBlob(sha(SCRIPT), SCRIPT.length)).toBe(false);
    expect(existsSync(join(dir, 'manifests', '1.json'))).toBe(false);
  });

  test('server kembali menyajikan nomor aktif: ready yang menunggu dibatalkan dan dibuang', async () => {
    const v5 = serve(
      [
        { path: 'settings.json', role: 'settings', bytes: SETTINGS },
        { path: 'mikrotik/v7.rsc', role: 'script', bytes: SCRIPT },
      ],
      { number: 5 },
    );
    const first = setup(server(v5));
    await first.sync.refresh();
    first.store.writeState({ ...first.store.readState(), active: 5, ready: null });
    const v6 = serve(
      [
        { path: 'settings.json', role: 'settings', bytes: SETTINGS },
        {
          path: 'mikrotik/v7.rsc',
          role: 'script',
          bytes: utf8('/system reboot\n'),
        },
      ],
      { number: 6 },
    );
    clock += 60_000;
    const second = setup(server(v6));
    expect((await second.sync.refresh()).readyNumber).toBe(6);

    // Admin menarik 6: server menyajikan 5 lagi.
    clock += 60_000;
    const third = setup(server(v5));
    const status = await third.sync.refresh();
    expect(status.state).toBe('ok');
    expect(status.activeNumber).toBe(5);
    expect(status.readyNumber).toBeNull();
    expect(third.store.readState().ready).toBeNull();
    expect(third.store.readManifest(6)).toBeNull();
  });

  test('prune gagal setelah ready ditulis tidak mengubah sinkron menjadi galat', async () => {
    const { sync, store } = setup(server(simple()), {
      wrapStore: (base) => ({
        ...base,
        prune: () => {
          throw new Error('EBUSY');
        },
      }),
    });
    const status = await sync.refresh();
    expect(status.state).toBe('ok');
    expect(status.error).toBeNull();
    expect(status.readyNumber).toBe(1);
    expect(store.readState().ready).toBe(1);
  });

  test('416 saat melanjutkan membatalkan badan respons lalu mengulang dari nol', async () => {
    const big = utf8('z'.repeat(300));
    const served = serve([
      { path: 'settings.json', role: 'settings', bytes: SETTINGS },
      { path: 'os/big.cfg', role: 'router', bytes: big },
    ]);
    const bigSha = sha(big);
    const cut = setup(server(served, (hash) => (hash === bigSha ? { cutAt: 100, chunk: 50 } : {})));
    await cut.sync.refresh();
    expect(cut.store.partSize(bigSha)).toBe(100);

    let cancelled = 0;
    const normal = server(served);
    const again = setup(
      (url, call) => {
        if (url.endsWith(bigSha) && call.headers.Range !== undefined) {
          const body = new ReadableStream<Uint8Array>({
            cancel() {
              cancelled++;
            },
          });
          return new Response(body, { status: 416 });
        }
        return normal(url, call);
      },
      { minIntervalMs: 0 },
    );
    expect((await again.sync.refresh()).state).toBe('ok');
    expect(cancelled).toBe(1);
  });

  test('settings.json yang tak dapat dimuat sesi = INVALID, tak pernah ready', async () => {
    const served = serve([
      { path: 'settings.json', role: 'settings', bytes: utf8('{"schema":2}') },
      { path: 'mikrotik/v7.rsc', role: 'script', bytes: SCRIPT },
    ]);
    const { sync, store } = setup(server(served));
    const before = store.readState();
    const status = await sync.refresh();
    expect(status.state).toBe('error');
    expect(status.error).toBe('INVALID');
    expect(store.readState()).toEqual(before);
    expect(store.readManifest(1)).toBeNull();
  });

  test('skrip rujukan yang beda huruf besar/kecil dengan berkasnya tetap menjadi ready', async () => {
    const served = simple();
    served.manifest.firmwares = [
      { brandId: 'b1', code: 'AC', label: 'AC', scriptPath: 'Mikrotik/V7.rsc' },
    ];
    const { sync } = setup(server(served));
    expect((await sync.refresh()).readyNumber).toBe(1);
  });

  test('sessionChanged menerbitkan nomor terbaru setelah promosi, dan diam bila tak ada yang berubah', async () => {
    const { sync, store, statuses } = setup(server(simple()));
    await sync.refresh();
    store.writeState({ ...store.readState(), active: 1, ready: null });
    const before = statuses.length;
    sync.sessionChanged({ corrupt: false });
    expect(statuses).toHaveLength(before + 1);
    expect(statuses.at(-1)).toMatchObject({ state: 'ok', activeNumber: 1, readyNumber: null });
    expect(sync.status().activeNumber).toBe(1);
    sync.sessionChanged({ corrupt: false });
    expect(statuses).toHaveLength(before + 1);
  });

  test('bundel lokal rusak = status CORRUPT dengan damaged, bertahan walau sinkron gagal karena hal lain', async () => {
    const served = simple();
    let down = false;
    const { sync, store, statuses } = setup((url, call) =>
      down ? new Response(null, { status: 503 }) : server(served)(url, call),
    );
    await sync.refresh();
    store.writeState({ ...store.readState(), active: 1, ready: null });
    sync.sessionChanged({ corrupt: true });
    expect(sync.status()).toMatchObject({
      state: 'error',
      error: 'CORRUPT',
      damaged: true,
      activeNumber: 1,
    });
    const count = statuses.length;
    sync.sessionChanged({ corrupt: true });
    expect(statuses).toHaveLength(count);

    down = true;
    clock += 60_000;
    expect(await sync.refresh()).toMatchObject({ error: 'UNAVAILABLE', damaged: true });

    // Sinkron berhasil lalu sesi masih mendapati rusak: status kembali CORRUPT.
    down = false;
    clock += 60_000;
    expect(await sync.refresh()).toMatchObject({ state: 'ok', damaged: true });
    sync.sessionChanged({ corrupt: true });
    expect(sync.status()).toMatchObject({ state: 'error', error: 'CORRUPT', damaged: true });

    // Bundel dapat dimuat lagi: tanda rusak dan galat dari sesi hilang.
    sync.sessionChanged({ corrupt: false });
    expect(sync.status().damaged).toBeUndefined();
    expect(sync.status()).toMatchObject({ state: 'idle', error: null });
  });

  test('bundel rusak saat ditahan 429: galat dan sisa waktu tunggu dipertahankan, tanda rusak ditambah', async () => {
    const served = simple();
    let limited = false;
    const { sync, calls, statuses } = setup((url, call) =>
      limited
        ? new Response(null, { status: 429, headers: { 'retry-after': '600' } })
        : server(served)(url, call),
    );
    await sync.refresh();
    limited = true;
    clock += 60_000;
    await sync.refresh();
    const sent = calls.length;

    clock += 100_000;
    sync.sessionChanged({ corrupt: true });
    expect(statuses.at(-1)).toMatchObject({
      state: 'error',
      error: 'RATE_LIMITED',
      retryAfterSeconds: 500,
      damaged: true,
    });
    clock += 100_000;
    expect(await sync.refresh({ force: true })).toMatchObject({
      error: 'RATE_LIMITED',
      retryAfterSeconds: 400,
      damaged: true,
    });
    expect(calls).toHaveLength(sent);

    // Sesudah penahanan habis, temuan rusak tampil sebagai CORRUPT seperti biasa.
    clock += 500_000;
    sync.sessionChanged({ corrupt: false });
    sync.sessionChanged({ corrupt: true });
    expect(sync.status()).toMatchObject({ error: 'CORRUPT', retryAfterSeconds: null });
  });

  test('sessionChanged saat sinkron berjalan tidak mengubah tahapnya', async () => {
    const served = simple();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { sync, statuses } = setup(async (url, call) => {
      await gate;
      return server(served)(url, call);
    });
    const running = sync.refresh();
    sync.sessionChanged({ corrupt: true });
    expect(statuses.at(-1)).toMatchObject({ state: 'syncing', phase: 'manifest', damaged: true });
    release();
    expect(await running).toMatchObject({ state: 'ok', damaged: true });
  });

  test('manifest yang sama dengan bundel aktif tidak menjadi ready', async () => {
    const served = simple();
    const first = setup(server(served));
    await first.sync.refresh();
    first.store.writeState({ ...first.store.readState(), active: 1, ready: null, etag: null });
    clock += 60_000;
    const again = setup(server(served));
    const status = await again.sync.refresh();
    expect(status.state).toBe('ok');
    expect(status.activeNumber).toBe(1);
    expect(status.readyNumber).toBeNull();
  });
});

describe('createBundleSync: tanpa cache HTTP (spek §9 butir 28)', () => {
  test('manifest dan setiap berkas diminta dengan cache no-store, juga saat 304', async () => {
    const served = simple();
    const { sync, calls } = setup(server(served), { minIntervalMs: 0 });
    await sync.refresh();
    await sync.refresh();
    expect(calls.length).toBeGreaterThanOrEqual(4);
    expect(new Set(calls.map((call) => call.cache))).toEqual(new Set(['no-store']));
    expect(calls.at(-1)?.headers['If-None-Match']).toBe(`"${served.etag}"`);
  });
});

describe('createBundleSync: kemajuan menurut ukuran (spek §9 butir 29)', () => {
  const BIG = new Uint8Array(300_000).fill(7);
  const SMALL = new Uint8Array(100_000).fill(9);
  const large = (): Served =>
    serve([
      { path: 'settings.json', role: 'settings', bytes: SETTINGS },
      { path: 'mikrotik/v7.rsc', role: 'script', bytes: SCRIPT },
      { path: 'besar.bin', role: 'router', bytes: BIG },
      { path: 'kecil.bin', role: 'router', bytes: SMALL },
    ]);
  const total = SETTINGS.length + SCRIPT.length + BIG.length + SMALL.length;
  const downloads = (statuses: BundleStatus[]) =>
    statuses.flatMap((s) => (s.phase === 'download' && s.progress ? [s.progress] : []));

  test('tiap berkas yang sedang diunduh dilaporkan dengan nama, ukuran, dan byte diterima', async () => {
    const { sync, statuses } = setup(
      server(large(), () => ({ chunk: 50_000 })),
      {
        progressIntervalMs: 0,
      },
    );
    expect((await sync.refresh()).state).toBe('ok');
    const seen = downloads(statuses);
    expect(seen.every((p) => p.totalBytes === total)).toBe(true);
    expect(seen.every((p) => (p.active?.length ?? 0) <= 3)).toBe(true);
    const big = seen.flatMap((p) => p.active ?? []).filter((f) => f.name === 'besar.bin');
    expect(big.every((f) => f.size === BIG.length)).toBe(true);
    expect(big.some((f) => f.received > 0 && f.received < BIG.length)).toBe(true);
    const bytes = seen.map((p) => p.doneBytes as number);
    expect([...bytes].sort((a, b) => a - b)).toEqual(bytes);
    expect(seen.at(-1)).toMatchObject({ done: 4, total: 4, doneBytes: total, active: [] });
  });

  test('tanpa jeda yang cukup, potongan data tidak membanjiri status', async () => {
    const { sync, statuses } = setup(
      server(large(), () => ({ chunk: 1_000 })),
      {
        progressIntervalMs: 500,
      },
    );
    await sync.refresh();
    // Jam tes diam: hanya awal tahap unduh dan saat semua berkas selesai.
    expect(downloads(statuses)).toHaveLength(2);
    expect(downloads(statuses).at(-1)).toMatchObject({ done: 4, total: 4, active: [] });
  });

  test('lanjutan unduhan: byte yang sudah ada ikut dihitung', async () => {
    let cut = true;
    const served = large();
    const { sync, statuses } = setup(
      server(served, (hash) => (cut && hash === sha(BIG) ? { cutAt: 120_000, chunk: 60_000 } : {})),
      { progressIntervalMs: 0, minIntervalMs: 0 },
    );
    expect((await sync.refresh()).state).toBe('error');
    cut = false;
    statuses.length = 0;
    expect((await sync.refresh({ force: true })).state).toBe('ok');
    const first = downloads(statuses)
      .flatMap((p) => p.active ?? [])
      .find((f) => f.name === 'besar.bin');
    // Sudah tampil sebelum potongan pertama datang, dengan sisa unduhan lama.
    expect(first?.received).toBe(120_000);
  });

  test('waktu menghitung hash sisa unduhan tidak dihitung sebagai menunggu server', async () => {
    let cut = true;
    let jumped = false;
    const served = large();
    const base = server(served, (hash) =>
      cut && hash === sha(BIG) ? { cutAt: 120_000, chunk: 60_000 } : {},
    );
    const big = (status: BundleStatus) =>
      status.progress?.active?.find((f) => f.name === 'besar.bin');
    const { sync, statuses } = setup(
      async (url, call) => {
        if (!cut && url.endsWith(sha(BIG))) await new Promise((resolve) => setTimeout(resolve, 40));
        return base(url, call);
      },
      {
        progressIntervalMs: 0,
        tickMs: 5,
        minIntervalMs: 0,
        // Jam melompat tepat saat baris sisa unduhan pertama tampil, yaitu sebelum hash `.part` dihitung.
        watch: (status) => {
          if (!cut && !jumped && big(status)?.received === 120_000) {
            jumped = true;
            clock += 20_000;
          }
        },
      },
    );
    expect((await sync.refresh()).state).toBe('error');
    cut = false;
    statuses.length = 0;
    expect((await sync.refresh({ force: true })).state).toBe('ok');
    expect(jumped).toBe(true);
    expect(statuses.some((status) => big(status)?.stalled === true)).toBe(false);
  });

  test('server mengabaikan Range atau menjawab 416: hitungan kembali ke nol, tanpa tanda menunggu warisan', async () => {
    for (const mode of ['abaikan', '416'] as const) {
      let cut = true;
      const served = large();
      const base = server(served, (hash) => {
        if (hash !== sha(BIG)) return {};
        if (cut) return { cutAt: 120_000, chunk: 60_000 };
        return { ignoreRange: mode === 'abaikan', chunk: 60_000 };
      });
      const { sync, statuses } = setup(
        (url, call) => {
          if (!cut && mode === '416' && url.endsWith(sha(BIG)) && call.headers.Range) {
            clock += 20_000;
            return new Response(null, { status: 416 });
          }
          return base(url, call);
        },
        { progressIntervalMs: 0, minIntervalMs: 0 },
      );
      expect((await sync.refresh()).state).toBe('error');
      cut = false;
      statuses.length = 0;
      expect((await sync.refresh({ force: true })).state).toBe('ok');
      const big = downloads(statuses)
        .flatMap((p) => p.active ?? [])
        .filter((f) => f.name === 'besar.bin');
      const received = big.map((f) => f.received);
      expect(received[0]).toBe(120_000);
      expect(received).toContain(0);
      expect(received.at(-1)).toBe(BIG.length);
      expect(big.filter((f) => f.received === 0).some((f) => f.stalled)).toBe(false);
      removeTempDirSync(dir);
      dir = mkdtempSync(join(tmpdir(), 'qc-bundle-sync-'));
    }
  });

  test('potongan yang tertahan pembatas tetap disusulkan oleh pemeriksaan berkala', async () => {
    let feed: ReadableStreamDefaultController<Uint8Array> | undefined;
    const served = serve([
      { path: 'settings.json', role: 'settings', bytes: SETTINGS },
      { path: 'mikrotik/v7.rsc', role: 'script', bytes: SCRIPT },
      { path: 'besar.bin', role: 'router', bytes: BIG },
    ]);
    const base = server(served);
    const { sync, statuses } = setup(
      (url, call) => {
        if (!url.endsWith(sha(BIG))) return base(url, call);
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              feed = controller;
              controller.enqueue(BIG.slice(0, 1_000));
            },
          }),
          { status: 200 },
        );
      },
      { progressIntervalMs: 500, tickMs: 5 },
    );
    const running = sync.refresh();
    const shown = () =>
      downloads(statuses)
        .at(-1)
        ?.active?.find((f) => f.name === 'besar.bin')?.received;
    await vi.waitFor(() => expect(feed).toBeDefined());
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(shown() ?? 0).toBe(0);
    clock += 600;
    await vi.waitFor(() => expect(shown()).toBe(1_000));
    feed?.enqueue(BIG.slice(1_000));
    feed?.close();
    expect((await running).state).toBe('ok');
  });

  test('pemeriksa berkala dibersihkan, juga saat unduhan gagal', async () => {
    const started = vi.spyOn(globalThis, 'setInterval');
    const cleared = vi.spyOn(globalThis, 'clearInterval');
    try {
      const good = setup(server(large()), { tickMs: 7 });
      expect((await good.sync.refresh()).state).toBe('ok');
      removeTempDirSync(dir);
      dir = mkdtempSync(join(tmpdir(), 'qc-bundle-sync-'));
      const bad = setup(
        server(large(), (hash) => (hash === sha(BIG) ? { status: 500 } : {})),
        { tickMs: 7 },
      );
      expect((await bad.sync.refresh()).state).toBe('error');
      const timers = started.mock.results.filter((_, i) => started.mock.calls[i]?.[1] === 7);
      expect(timers).toHaveLength(2);
      for (const timer of timers) {
        expect(cleared).toHaveBeenCalledWith(timer.value);
      }
    } finally {
      started.mockRestore();
      cleared.mockRestore();
    }
  });

  test('berkas yang 10 detik tidak menerima data ditandai menunggu', async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const served = serve([
      { path: 'settings.json', role: 'settings', bytes: SETTINGS },
      { path: 'mikrotik/v7.rsc', role: 'script', bytes: SCRIPT },
      { path: 'besar.bin', role: 'router', bytes: BIG },
    ]);
    const base = server(served);
    const { sync, statuses } = setup(
      async (url, call) => {
        if (url.endsWith(sha(BIG))) await held;
        return base(url, call);
      },
      { progressIntervalMs: 0, tickMs: 5 },
    );
    const running = sync.refresh();
    const waiting = () =>
      downloads(statuses)
        .at(-1)
        ?.active?.find((f) => f.name === 'besar.bin');
    await vi.waitFor(() => expect(waiting()).toBeDefined());
    expect(waiting()?.stalled).toBeUndefined();
    clock += 10_000;
    await vi.waitFor(() => expect(waiting()?.stalled).toBe(true));
    release();
    expect((await running).state).toBe('ok');
    const count = statuses.length;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(statuses.length).toBe(count);
  });
});
