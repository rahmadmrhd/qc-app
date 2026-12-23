// Mesin sinkron bundel Country Lock dari server (spek bundel §5.3, Ruling 2 dan 6): manifest (ETag) -> unduh berkas yang
// belum utuh (lanjutkan lewat `Range`, SHA-256 inkremental, tanpa menahan seluruh berkas di memori) -> verifikasi -> tulis
// manifest + `state.ready`. Bundel aktif TIDAK PERNAH disentuh di sini: pergantian ke `ready` hanya di `BundleSession`
// saat tak ada inject/Multi. Galat apa pun tidak mengubah `state.active`/`ready`. Respons server TIDAK dipercaya (manifest
// lewat `parseClManifest`, tiap berkas diverifikasi ukuran dan sha256). Token hanya di header; tak pernah masuk status/galat.

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import type {
  BundlePhase,
  BundleProgress,
  BundleStatus,
  BundleSyncError,
} from '@countrylock/bundle-types';
import type { ClManifest } from '@shared/countrylock-bundle';
import { manifestNeedsNewerApp, parseClManifest } from '@shared/countrylock-manifest';
import { type BundleSessionChange, readBundleContents } from './bundle-session';
import { BundleReadError, type BundleState, type BundleStore } from './bundle-store';

export interface BundleSyncDeps {
  serverUrl: () => string;
  /** Token bersama; `null` = build tanpa token (sinkron nonaktif). */
  token: string | null;
  appVersion: string;
  store: BundleStore;
  onStatus: (status: BundleStatus) => void;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Jarak minimum antar-sinkron (bawaan 30 dtk); `force` melewatinya. */
  minIntervalMs?: number;
  /** Jarak minimum antar-status selama unduhan (bawaan 500 ms); awal tahap dan selesainya semua berkas selalu diterbitkan. */
  progressIntervalMs?: number;
  /** Jeda pemeriksaan berkas yang diam selama tahap unduh (bawaan 1 dtk). */
  tickMs?: number;
}

export interface BundleSync {
  /** Sinkron sekarang; panggilan serentak berbagi satu proses. Tidak pernah melempar. */
  /** `quiet` = pemeriksaan berkala: tahap "Memeriksa" tidak diterbitkan, jadi status dan galat terakhir tak berkedip. */
  refresh(options?: { force?: boolean; quiet?: boolean }): Promise<BundleStatus>;
  status(): BundleStatus;
  /** Dipanggil `BundleSession`: terbitkan nomor aktif/siap terbaru dan tanda bundel lokal rusak atau tak terbaca. */
  sessionChanged(change: BundleSessionChange): void;
}

const MANIFEST_TIMEOUT_MS = 20_000;
/** Batas diam (tanpa byte baru) untuk satu permintaan berkas; dihitung ulang tiap potongan diterima. */
const FILE_IDLE_TIMEOUT_MS = 60_000;
const MAX_MANIFEST_BYTES = 512 * 1024;
const DOWNLOAD_CONCURRENCY = 3;
const DEFAULT_MIN_INTERVAL_MS = 30_000;
const DEFAULT_PROGRESS_INTERVAL_MS = 500;
const DEFAULT_TICK_MS = 1_000;
/** Berkas yang selama ini tak menerima data ditandai `stalled`; batas gagalnya tetap `FILE_IDLE_TIMEOUT_MS`. */
const STALLED_AFTER_MS = 10_000;
const DEFAULT_RETRY_AFTER_SECONDS = 600;
const MAX_RETRY_AFTER_SECONDS = 3600;
const API = '/api/desktop/countrylock';

class SyncFailure extends Error {
  constructor(
    readonly kind: BundleSyncError,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(kind);
  }
}

/**
 * Menjalankan SATU operasi berkas lokal (tulis, rename, mkdir, tulis `.part`, state): galatnya = `DISK`. Golongan
 * ditentukan oleh asal galat, bukan `.code` (galat jaringan juga punya `.code`), jadi jangan membungkus kerja jaringan.
 */
async function onDisk<T>(operation: () => T | Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw error instanceof SyncFailure ? error : new SyncFailure('DISK');
  }
}

/** Galat apa pun dalam satu sinkron menjadi kode: berkas lokal yang tak terbaca = `DISK`, selebihnya dari asalnya. */
function failureOf(error: unknown): SyncFailure {
  if (error instanceof SyncFailure) return error;
  return new SyncFailure(error instanceof BundleReadError ? 'DISK' : 'UNAVAILABLE');
}

/** Membaca badan hingga `max` byte; melebihi batas = galat (server salah isi tak boleh memenuhi memori). */
async function readLimited(
  response: Response,
  max: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) throw new SyncFailure('INVALID');
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      if (signal.aborted) throw new SyncFailure('UNAVAILABLE');
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > max) {
        await reader.cancel().catch(() => undefined);
        throw new SyncFailure('INVALID');
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof SyncFailure) throw error;
    throw new SyncFailure('UNAVAILABLE');
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function retryAfterOf(response: Response): number {
  const raw = response.headers.get('retry-after');
  if (raw !== null && /^\d{1,7}$/.test(raw.trim())) {
    const seconds = Number(raw.trim());
    if (seconds >= 1) return Math.min(seconds, MAX_RETRY_AFTER_SECONDS);
  }
  return DEFAULT_RETRY_AFTER_SECONDS;
}

/**
 * Memetakan status HTTP yang bukan sukses menjadi galat sinkron; sukses (2xx dan 304) dikembalikan apa adanya. 416 atas
 * permintaan ber-`Range` juga diteruskan: pemanggil membuang `.part` lalu mengulang dari nol.
 */
function checkStatus(response: Response, missingFile: boolean, ranged: boolean): void {
  const status = response.status;
  if (status === 416 && ranged) return;
  if (status === 429) throw new SyncFailure('RATE_LIMITED', retryAfterOf(response));
  if (status >= 500) throw new SyncFailure('UNAVAILABLE');
  if (status === 404) throw new SyncFailure(missingFile ? 'UNAVAILABLE' : 'REJECTED');
  if (status === 401 || status === 403) throw new SyncFailure('REJECTED');
  if (status >= 300 && status !== 304) throw new SyncFailure('REJECTED');
}

function hashOfFile(path: string): Promise<ReturnType<typeof createHash>> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash));
  });
}

interface WantedFile {
  sha256: string;
  size: number;
  name: string;
}

/** Dipanggil `downloadBlob` untuk satu berkas. */
interface Tracker {
  /** Sisa unduhan sedang diperiksa di disk: tampil, tetapi tak dihitung "menunggu server". */
  checking(received: number): void;
  /** Posisi terbaru (awal percobaan, 0 bila `.part` dibuang, atau potongan data); hitungan "menunggu" mulai lagi. */
  at(received: number): void;
}

interface DownloadBoard {
  track(file: WantedFile): Tracker;
  finished(file: WantedFile): void;
  /** Menghentikan pemeriksaan berkala; tak ada status lagi sesudahnya. */
  close(): void;
}

/** Kemajuan satu tahap unduh: berkas selesai, byte, dan berkas yang sedang berjalan. */
function createDownloadBoard(
  files: readonly WantedFile[],
  options: {
    now: () => number;
    intervalMs: number;
    tickMs: number;
    publish: (progress: BundleProgress) => void;
  },
): DownloadBoard {
  const { now, intervalMs } = options;
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const active = new Map<string, { name: string; size: number; received: number; at: number }>();
  let done = 0;
  let finishedBytes = 0;
  let publishedAt = 0;
  let publishedStalled = '';
  let unpublished = false;

  const stalledKeys = (): string =>
    [...active]
      .filter(([, f]) => now() - f.at >= STALLED_AFTER_MS)
      .map(([key]) => key)
      .join();
  const report = (): void => {
    publishedAt = now();
    publishedStalled = stalledKeys();
    unpublished = false;
    const list = [...active.values()].map(({ name, size, received, at }) => ({
      name,
      received,
      size,
      ...(now() - at >= STALLED_AFTER_MS ? { stalled: true } : {}),
    }));
    options.publish({
      done,
      total: files.length,
      doneBytes: list.reduce((sum, f) => sum + f.received, finishedBytes),
      totalBytes,
      active: list,
    });
  };

  /** Perubahan biasa: diterbitkan paling sering tiap `intervalMs`; sisanya disusulkan pemeriksa berkala. */
  const changed = (): void => {
    unpublished = true;
    if (now() - publishedAt >= intervalMs) report();
  };

  report();
  const ticker = setInterval(() => {
    if (stalledKeys() !== publishedStalled || (unpublished && now() - publishedAt >= intervalMs)) {
      report();
    }
  }, options.tickMs);

  return {
    track(file) {
      const entry = () => {
        let found = active.get(file.sha256);
        if (!found) {
          found = { name: file.name, size: file.size, received: 0, at: now() };
          active.set(file.sha256, found);
        }
        return found;
      };
      const set = (received: number, since: number): void => {
        const found = entry();
        found.received = received;
        found.at = since;
        changed();
      };
      return {
        checking: (received) => set(received, Number.POSITIVE_INFINITY),
        at: (received) => set(received, now()),
      };
    },
    finished(file) {
      active.delete(file.sha256);
      done++;
      finishedBytes += file.size;
      if (done === files.length) report();
      else changed();
    },
    close() {
      clearInterval(ticker);
    },
  };
}

export function createBundleSync(deps: BundleSyncDeps): BundleSync {
  const doFetch = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const minInterval = deps.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
  const { store } = deps;
  let running: Promise<BundleStatus> | null = null;
  let lastStartedAt: number | null = null;
  let holdUntil: number | null = null;

  /** Untuk jalur yang tak boleh melempar (pembukaan aplikasi, pelaporan galat): `null` = state tak terbaca. */
  const readableState = (): BundleState | null => {
    try {
      return store.readState();
    } catch (error) {
      if (error instanceof BundleReadError) return null;
      throw error;
    }
  };

  const initial = readableState();
  const unreadableAtStart = initial === null && deps.token !== null;
  let current: BundleStatus = {
    state: deps.token === null ? 'disabled' : unreadableAtStart ? 'error' : 'idle',
    phase: null,
    progress: null,
    activeNumber: initial?.active ?? null,
    readyNumber: initial?.ready ?? null,
    syncedAt: initial?.syncedAt ?? null,
    error: unreadableAtStart ? 'DISK' : null,
    retryAfterSeconds: null,
  };
  /** `DISK` yang sedang tampil berasal dari berkas tak terbaca menurut sesi; muat berikutnya yang berhasil membersihkannya. */
  let sessionUnreadable = unreadableAtStart;

  const damagedFlag = (): Pick<BundleStatus, 'damaged'> =>
    current.damaged ? { damaged: true } : {};
  const publish = (next: BundleStatus): BundleStatus => {
    current = next;
    deps.onStatus({ ...next });
    return next;
  };
  const progressTo = (phase: BundlePhase, progress: BundleStatus['progress'] = null): void => {
    publish({
      ...current,
      state: 'syncing',
      phase,
      progress,
      error: null,
      retryAfterSeconds: null,
    });
  };
  const remainingHold = (): number | null => {
    if (holdUntil === null) return null;
    const left = Math.ceil((holdUntil - now()) / 1000);
    return left > 0 ? left : null;
  };

  async function request(
    path: string,
    headers: Record<string, string>,
    signal: AbortSignal,
    missingFile: boolean,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await doFetch(`${deps.serverUrl()}${API}${path}`, {
        method: 'GET',
        headers,
        credentials: 'omit',
        // Tanpa cache HTTP (spek §9 butir 28): bila tidak, `net.fetch` menyimpan salinan kedua bundel (termasuk berkas
        // pengaturan bersandi) di folder `Cache` profil.
        cache: 'no-store',
        redirect: 'manual',
        signal,
      });
    } catch {
      throw new SyncFailure('UNAVAILABLE');
    }
    checkStatus(response, missingFile, headers.Range !== undefined);
    return response;
  }

  /** Mengunduh satu blob ke `.part` (lanjut bila ada), memverifikasi, lalu `commitPart`. */
  async function downloadBlob(
    token: string,
    file: { sha256: string; size: number },
    stop: AbortSignal,
    tracker: Tracker,
  ): Promise<void> {
    const { sha256, size } = file;
    const partPath = await onDisk(() => store.partPath(sha256));
    let allowRange = true;
    for (let attempt = 0; attempt < 2; attempt++) {
      let have = store.partSize(sha256);
      if (have > size || !allowRange) {
        await onDisk(() => store.removePart(sha256));
        have = 0;
      }
      // Sebelum menghitung hash `.part`: untuk sisa unduhan besar hitungan itu makan waktu, dan berkasnya harus sudah
      // tampil beserta byte-nya.
      tracker.checking(have);
      const hash = have > 0 ? await onDisk(() => hashOfFile(partPath)) : createHash('sha256');
      tracker.at(have);

      if (have < size || size === 0) {
        const idle = new AbortController();
        let timer = setTimeout(() => idle.abort(), FILE_IDLE_TIMEOUT_MS);
        const touch = (): void => {
          clearTimeout(timer);
          timer = setTimeout(() => idle.abort(), FILE_IDLE_TIMEOUT_MS);
        };
        const signal = AbortSignal.any([idle.signal, stop]);
        try {
          const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
          if (have > 0) headers.Range = `bytes=${have}-`;
          const response = await request(`/files/${sha256}`, headers, signal, true);
          let resume = have > 0;
          if (resume && response.status === 200) {
            // Server mengabaikan Range: mulai dari nol.
            await onDisk(() => store.removePart(sha256));
            resume = false;
            tracker.at(0);
          } else if (resume && response.status === 416) {
            await response.body?.cancel().catch(() => undefined);
            await onDisk(() => store.removePart(sha256));
            allowRange = false;
            continue;
          } else if (resume) {
            const match = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(
              response.headers.get('content-range') ?? '',
            );
            const total = match?.[3] === '*' ? size : Number(match?.[3]);
            if (
              response.status !== 206 ||
              !match ||
              Number(match[1]) !== have ||
              Number(match[2]) + 1 !== size ||
              total !== size
            ) {
              await response.body?.cancel().catch(() => undefined);
              await onDisk(() => store.removePart(sha256));
              allowRange = false;
              continue;
            }
          } else if (response.status !== 200) {
            throw new SyncFailure('UNAVAILABLE');
          }

          const sink = await onDisk(() => open(partPath, resume ? 'a' : 'w'));
          const fresh = resume ? hash : createHash('sha256');
          let written = resume ? have : 0;
          let completed = false;
          try {
            const reader = response.body?.getReader();
            if (reader) {
              for (;;) {
                // Sisi baca = jaringan; sisi tulis (di bawah) = disk.
                const { done, value } = await reader.read().catch(() => {
                  throw new SyncFailure('UNAVAILABLE');
                });
                if (done) break;
                touch();
                written += value.length;
                if (written > size) {
                  await reader.cancel().catch(() => undefined);
                  throw new SyncFailure('CORRUPT');
                }
                fresh.update(value);
                await onDisk(() => sink.write(value));
                tracker.at(written);
              }
            }
            completed = true;
          } finally {
            // Gagal menutup setelah galat lain tidak menimpa sebab aslinya.
            await onDisk(() => sink.close()).catch((error: unknown) => {
              if (completed) throw error;
            });
          }
          if (written > size) throw new SyncFailure('CORRUPT');
          // Aliran selesai tetapi kurang: koneksi terputus bersih; `.part` dipertahankan untuk dilanjutkan.
          if (written < size) throw new SyncFailure('UNAVAILABLE');
          if (fresh.digest('hex') !== sha256) throw new SyncFailure('CORRUPT');
          await onDisk(() => store.commitPart(sha256, size));
          return;
        } catch (error) {
          if (error instanceof SyncFailure && error.kind === 'CORRUPT') {
            await onDisk(() => store.removePart(sha256));
          }
          throw error;
        } finally {
          clearTimeout(timer);
        }
      }

      // `.part` sudah selengkap ukuran (unduhan sebelumnya terputus tepat sebelum rename): cukup verifikasi.
      if (hash.digest('hex') !== sha256) {
        await onDisk(() => store.removePart(sha256));
        throw new SyncFailure('CORRUPT');
      }
      await onDisk(() => store.commitPart(sha256, size));
      return;
    }
    throw new SyncFailure('UNAVAILABLE');
  }

  async function downloadMissing(token: string, manifest: ClManifest): Promise<void> {
    const wanted = new Map<string, WantedFile>();
    for (const file of manifest.files) {
      if (!store.hasBlob(file.sha256, file.size) && !wanted.has(file.sha256)) {
        wanted.set(file.sha256, { sha256: file.sha256, size: file.size, name: file.path });
      }
    }
    const queue = [...wanted.values()];
    if (queue.length === 0) return;
    const board = createDownloadBoard(queue, {
      now,
      intervalMs: deps.progressIntervalMs ?? DEFAULT_PROGRESS_INTERVAL_MS,
      tickMs: deps.tickMs ?? DEFAULT_TICK_MS,
      publish: (progress) => progressTo('download', progress),
    });
    const stop = new AbortController();
    let failure: SyncFailure | null = null;
    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        if (failure) return;
        const file = queue[next++];
        if (!file) return;
        try {
          await downloadBlob(token, file, stop.signal, board.track(file));
        } catch (error) {
          if (!failure) {
            failure = failureOf(error);
            stop.abort();
          }
          return;
        }
        board.finished(file);
      }
    };
    try {
      await Promise.all(Array.from({ length: DOWNLOAD_CONCURRENCY }, worker));
    } finally {
      board.close();
    }
    if (failure) throw failure;
  }

  function finishOk(): BundleStatus {
    const state = store.readState();
    return publish({
      state: 'ok',
      phase: null,
      progress: null,
      activeNumber: state.active,
      readyNumber: state.ready,
      syncedAt: state.syncedAt,
      error: null,
      retryAfterSeconds: null,
      ...damagedFlag(),
    });
  }

  async function run(quiet: boolean): Promise<BundleStatus> {
    const token = deps.token;
    if (token === null) return publish({ ...current, state: 'disabled', error: null });
    if (!quiet) progressTo('manifest');
    try {
      const state = store.readState();
      const latest = state.ready ?? state.active;
      const known = latest !== null ? store.readManifest(latest) : null;
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (state.etag !== null && known !== null) headers['If-None-Match'] = `"${state.etag}"`;
      const signal = AbortSignal.timeout(MANIFEST_TIMEOUT_MS);
      const response = await request('/manifest', headers, signal, false);

      if (response.status === 304) {
        if (known === null) throw new SyncFailure('UNAVAILABLE');
        // Manifest sama; blob yang hilang dari disk (dibuang pengguna) diunduh ulang.
        await downloadMissing(token, known);
        await onDisk(() =>
          store.writeState({ ...store.readState(), syncedAt: new Date(now()).toISOString() }),
        );
        return finishOk();
      }
      if (response.status !== 200) throw new SyncFailure('UNAVAILABLE');

      const raw = new TextDecoder().decode(await readLimited(response, MAX_MANIFEST_BYTES, signal));
      const parsed = parseClManifest(raw);
      if (!parsed.ok) {
        throw new SyncFailure(parsed.reason === 'unsupported-schema' ? 'APP_TOO_OLD' : 'INVALID');
      }
      const manifest = parsed.manifest;
      if (manifestNeedsNewerApp(manifest.minApp, deps.appVersion))
        throw new SyncFailure('APP_TOO_OLD');
      const etag = (response.headers.get('etag') ?? '').replace(/^W\//, '').replace(/"/g, '');

      await downloadMissing(token, manifest);

      progressTo('verify');
      for (const file of manifest.files) {
        if (!store.hasBlob(file.sha256, file.size)) throw new SyncFailure('CORRUPT');
      }
      // Aturan yang sama dengan pemuat sesi: bundel yang tak dapat dimuat tak pernah ditandai siap.
      const contents = readBundleContents(store, manifest);
      if (!contents.ok)
        throw new SyncFailure(contents.reason === 'corrupt' ? 'CORRUPT' : 'INVALID');

      progressTo('activate');
      await onDisk(() => store.writeManifest(manifest));
      const before = store.readState();
      // Server menyajikan nomor yang sedang aktif: bundel `ready` yang lebih lama sudah ditarik admin, jangan dipromosikan.
      const ready = manifest.number === before.active ? null : manifest.number;
      await onDisk(() =>
        store.writeState({
          ...before,
          ready,
          etag: etag === '' ? null : etag,
          syncedAt: new Date(now()).toISOString(),
        }),
      );
      const after = store.readState();
      try {
        store.prune(
          [after.active, after.previous, after.ready].filter((n): n is number => n !== null),
        );
      } catch {
        // Pembersihan hanya usaha terbaik (mis. berkas lama sedang dipindai antivirus): bundel baru sudah tercatat siap.
      }
      return finishOk();
    } catch (error) {
      const failure = failureOf(error);
      if (failure.kind === 'RATE_LIMITED') {
        holdUntil = now() + (failure.retryAfterSeconds ?? DEFAULT_RETRY_AFTER_SECONDS) * 1000;
      }
      const state = readableState();
      return publish({
        state: 'error',
        phase: null,
        progress: null,
        activeNumber: state ? state.active : current.activeNumber,
        readyNumber: state ? state.ready : current.readyNumber,
        syncedAt: state ? state.syncedAt : current.syncedAt,
        error: failure.kind,
        retryAfterSeconds: failure.kind === 'RATE_LIMITED' ? failure.retryAfterSeconds : null,
        ...damagedFlag(),
      });
    }
  }

  /** Keadaan galat `CORRUPT`, atau sisa waktu tunggu bila sinkron ulang masih ditahan 429. */
  function afterHold(): Partial<BundleStatus> | null {
    const left = remainingHold();
    return left === null
      ? null
      : { state: 'error', error: 'RATE_LIMITED', retryAfterSeconds: left };
  }

  function sessionChanged(change: BundleSessionChange): void {
    const state = readableState();
    const next: BundleStatus = state
      ? { ...current, activeNumber: state.active, readyNumber: state.ready }
      : { ...current };
    // Tak terbaca tak membuktikan apa pun tentang isi bundel: tanda rusak dibiarkan apa adanya.
    if (!change.unreadable) {
      if (change.corrupt) next.damaged = true;
      else delete next.damaged;
    }
    // Selama sinkron berjalan tahapnya dibiarkan; hasil akhirnya membawa tanda rusak ini.
    if (running === null && current.state !== 'disabled') {
      const recovered = sessionUnreadable && !change.unreadable && current.error === 'DISK';
      sessionUnreadable = change.unreadable === true;
      if (change.unreadable) {
        Object.assign(next, { state: 'error', error: 'DISK', retryAfterSeconds: null });
      } else if (change.corrupt) {
        // Selama ditahan 429, sisa waktu tunggu tetap yang ditampilkan: sinkron ulang belum dapat dikirim, dan tanda
        // `damaged` sudah memberi tahu bahwa bundelnya rusak.
        Object.assign(
          next,
          afterHold() ?? { state: 'error', error: 'CORRUPT', retryAfterSeconds: null },
        );
      } else if (recovered) {
        Object.assign(next, afterHold() ?? { state: 'idle', error: null });
      } else if (current.damaged && current.error === 'CORRUPT') {
        Object.assign(next, { state: 'idle', error: null });
      }
    }
    const keys = ['state', 'activeNumber', 'readyNumber', 'error', 'damaged'] as const;
    if (keys.some((key) => next[key] !== current[key])) publish(next);
  }

  return {
    sessionChanged,
    status() {
      const left = remainingHold();
      return left !== null && current.error === 'RATE_LIMITED'
        ? { ...current, retryAfterSeconds: left }
        : { ...current };
    },
    refresh(options) {
      if (deps.token === null) return Promise.resolve(publish({ ...current, state: 'disabled' }));
      if (running) return running;
      // Penahanan 429 berlaku juga untuk `force`: server sedang membatasi, tombol manual tak boleh memperparah.
      if (remainingHold() !== null) return Promise.resolve(this.status());
      if (
        options?.force !== true &&
        lastStartedAt !== null &&
        now() - lastStartedAt < minInterval
      ) {
        return Promise.resolve(this.status());
      }
      lastStartedAt = now();
      running = run(options?.quiet === true).finally(() => {
        running = null;
      });
      return running;
    },
  };
}
