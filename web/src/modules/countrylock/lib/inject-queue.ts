// Hasil inject yang menyusul sesudah baris draft tersimpan (spek 2026-12-31 bagian B). `waiting` = tersimpan di server,
// hasilnya belum terverifikasi; `queue` = terverifikasi, menunggu dikirim. Sengaja tidak dibuang saat keluar akun.
// Modul ini ikut bundel utama (dipakai aktivator): jaga tetap ringan.

import { normalizeSerial, readSerialInject, type SerialInject } from '@shared/serials';
import { injectNeedsRecheck } from './device-records';

const KEY = 'qc.countrylock.inject-queue';
export const INJECT_QUEUE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** `inject` `null` = baris tersimpan selagi inject masih diverifikasi; hasilnya belum ada. */
interface Waiting {
  savedAt: string;
  inject: SerialInject | null;
  /** Bukti pencatat baris; dikirim bersama hasilnya. */
  recorder?: string;
}

interface Queued {
  inject: SerialInject;
  recorder?: string;
  /** Penolakan pertama server; batas 7 hari dihitung dari sini. */
  rejectedAt?: string;
}

interface Store {
  waiting: Map<string, Waiting>;
  queue: Map<string, Queued>;
}

const optional = <K extends string>(name: K, value: unknown) =>
  (typeof value === 'string' && value !== '' ? { [name]: value } : {}) as Partial<
    Record<K, string>
  >;

/** Salinan memori bila `localStorage` menolak ditulis. */
let memory: string | null = null;
const listeners = new Set<() => void>();

function entries(value: unknown): [string, unknown][] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry): entry is [string, unknown] => Array.isArray(entry) && typeof entry[0] === 'string',
  );
}

function read(): Store {
  const store: Store = { waiting: new Map(), queue: new Map() };
  try {
    const raw = JSON.parse(memory ?? localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    for (const [serial, value] of entries(raw?.waiting)) {
      const { savedAt, inject, recorder } = (value ?? {}) as Record<string, unknown>;
      if (typeof savedAt !== 'string') continue;
      store.waiting.set(serial, {
        savedAt,
        inject: readSerialInject(inject),
        ...optional('recorder', recorder),
      });
    }
    for (const [serial, value] of entries(raw?.queue)) {
      const wrapped = (value ?? {}) as Record<string, unknown>;
      // Bentuk lama: hasilnya langsung, tanpa pembungkus.
      const inject = readSerialInject(wrapped.inject ?? value);
      if (!inject) continue;
      store.queue.set(serial, {
        inject,
        ...optional('recorder', wrapped.recorder),
        ...optional('rejectedAt', wrapped.rejectedAt),
      });
    }
  } catch {
    // Rusak atau tak terbaca = kosong.
  }
  return store;
}

function write(store: Store): void {
  const raw = JSON.stringify({ waiting: [...store.waiting], queue: [...store.queue] });
  try {
    localStorage.setItem(KEY, raw);
    memory = null;
  } catch {
    memory = raw;
  }
}

/** Hasil yang lebih baru menggantikan, sekaligus mengulang hitungan penolakan. */
function enqueue(store: Store, serial: string, inject: SerialInject, recorder?: string): void {
  const known = store.queue.get(serial);
  if (known && Date.parse(known.inject.at) >= Date.parse(inject.at)) return;
  store.queue.set(serial, { inject, ...optional('recorder', recorder) });
}

function announce(): void {
  for (const listener of listeners) listener();
}

/** Baris Country Lock benar-benar tersimpan. `mayDiffer` = server mungkin memegang hasil yang lain. */
export function noteSavedInject(
  serial: string,
  inject: SerialInject | undefined,
  mayDiffer: boolean,
  recorder?: string,
): void {
  const key = normalizeSerial(serial);
  const store = read();
  store.waiting.delete(key);
  const unverified = !inject || injectNeedsRecheck(inject);
  if (unverified) {
    store.waiting.set(key, {
      savedAt: new Date().toISOString(),
      inject: inject ?? null,
      ...optional('recorder', recorder),
    });
  } else if (mayDiffer) enqueue(store, key, inject, recorder);
  write(store);
  if (!unverified && mayDiffer) announce();
}

/** Hasil baru untuk serial yang barisnya sudah tidak ada di draft; yang tak ditunggu diabaikan. */
export function noteLateInject(serial: string, inject: SerialInject): void {
  const key = normalizeSerial(serial);
  const store = read();
  const waiting = store.waiting.get(key);
  if (!waiting) return;
  if (waiting.inject && Date.parse(waiting.inject.at) > Date.parse(inject.at)) return;
  const unverified = injectNeedsRecheck(inject);
  if (unverified) store.waiting.set(key, { ...waiting, inject });
  else {
    store.waiting.delete(key);
    enqueue(store, key, inject, waiting.recorder);
  }
  write(store);
  if (!unverified) announce();
}

export function waitingInject(serial: string): SerialInject | undefined {
  return read().waiting.get(normalizeSerial(serial))?.inject ?? undefined;
}

/** `[serial, hasil]`, ditambah bukti pencatat bila ada. */
export function queuedInjects(): [string, SerialInject, string?][] {
  return [...read().queue].map(([serial, { inject, recorder }]) =>
    recorder ? [serial, inject, recorder] : [serial, inject],
  );
}

/** Hanya membuang entri yang sama: hasil lebih baru dapat masuk selagi kiriman berjalan. */
export function dropQueuedInject(serial: string, at: string): void {
  const store = read();
  if (store.queue.get(serial)?.inject.at !== at) return;
  store.queue.delete(serial);
  write(store);
}

export const isInjectExpired = (at: string, now: number): boolean =>
  !(now - Date.parse(at) <= INJECT_QUEUE_MAX_AGE_MS);

/** Server menolak hasil ini. `expired` = sudah 7 hari sejak penolakan pertama, dan entrinya dibuang. */
export function markInjectRejected(serial: string, at: string, now: number): 'kept' | 'expired' {
  const store = read();
  const entry = store.queue.get(serial);
  if (entry?.inject.at !== at) return 'kept';
  const expired = entry.rejectedAt !== undefined && isInjectExpired(entry.rejectedAt, now);
  if (expired) store.queue.delete(serial);
  else entry.rejectedAt ??= new Date(now).toISOString();
  write(store);
  return expired ? 'expired' : 'kept';
}

/** Yang tak kunjung terverifikasi dalam 7 hari dibuang diam-diam. */
export function purgeWaitingInjects(now: number): void {
  const store = read();
  let changed = false;
  for (const [serial, entry] of store.waiting) {
    if (isInjectExpired(entry.savedAt, now)) changed = store.waiting.delete(serial);
  }
  if (changed) write(store);
}

/** Dipanggil tiap antrean bertambah. */
export function onInjectQueued(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
