// Kolam kredensial tambahan (legacy L4.4, L4.6; spek ruang kerja 2026-12-07 §5.10): ID 0 = kredensial bawaan profil Merk
// (sandinya ada di port proses utama, bukan di data perangkat), ID >= 1 = entri antrean tambahan bersama. ID entri tetap:
// membuang satu entri tidak menggeser perangkat lain ke password lain. Entri kedaluwarsa sejak terakhir dipakai (spek
// 2026-11-19, keputusan pemilik 2026-12-04). Murni: tanpa I/O dan tanpa API Node/DOM; mesin Multi dan jalur Tunggal di proses
// utama memakai kolam yang sama lewat `CredentialStore`.

import type { Credential } from '../multi/types';
import type { Charset } from '../ocr/label-format';
import { ALTERNATIVES_MAX, buildAlternatives, sameUpToSimilar } from '../ocr/similar';
import { pairKey } from './attempt-memory';

/** Masa berlaku entri antrean sejak terakhir dipakai. */
export const CREDENTIAL_TTL_MS = 30 * 60_000;
/** Jeda antar pembersihan entri kedaluwarsa. */
export const CREDENTIAL_SWEEP_MS = 60_000;

export type CredentialSource = 'manual' | 'ocr-computer' | 'ocr-phone';
export type RowState = 'waiting' | 'trying' | 'rejected' | 'success';

export interface QueuedCredential extends Credential {
  /** Nomor urut penambahan (mulai 1); tak pernah dipakai ulang. */
  id: number;
  /** Terakhir dipakai (ms, jam pemanggil). */
  usedAt: number;
  source?: CredentialSource;
  alternatives?: string[];
  rejected?: string[];
  state?: RowState;
  altIndex?: number;
  successSerial?: string;
  original?: string;
  charset?: Charset;
}

export interface ScanEntry {
  username: string;
  password: string;
  seen: string[];
  charset: Charset;
  source: 'ocr-computer' | 'ocr-phone';
}

export type ScanOutcome = 'added' | 'replaced' | 'exists' | 'already-rejected' | 'invalid';

export interface AlternativeCandidate {
  id: number;
  username: string;
  password: string;
  index: number;
  total: number;
}

/** `null` = entri itu sudah tak ada (pemanggil tak boleh menggantinya dengan kredensial lain). */
export function credentialById(
  id: number,
  base: Credential,
  queue: readonly QueuedCredential[],
): Credential | null {
  if (id === 0) return base;
  const entry = queue.find((c) => c.id === id);
  return entry ? { username: entry.username, password: entry.password } : null;
}

/** ID terkecil di antrean yang lebih besar dari `id`, atau `null` bila antrean sudah habis. */
export function nextCredentialId(id: number, queue: readonly QueuedCredential[]): number | null {
  let next: number | null = null;
  for (const entry of queue) {
    if (entry.id > id && (next === null || entry.id < next)) next = entry.id;
  }
  return next;
}

export function credentialSource(id: number): string {
  return id <= 0 ? 'Default' : `Antrian #${id}`;
}

/**
 * Menambah kredensial manual ke ujung antrean dengan ID `id`. Username dan sandi wajib terisi; pada penolakan antrean yang
 * SAMA dikembalikan. Pasangan yang sudah ada tak menambah entri (`id` tak dipakai): waktunya saja yang disegarkan.
 */
export function addCredential(
  queue: readonly QueuedCredential[],
  cred: Credential,
  id: number,
  now: number,
): QueuedCredential[] {
  if (cred.username.trim() === '' || cred.password === '') return queue as QueuedCredential[];
  const same = (c: Credential) => c.username === cred.username && c.password === cred.password;
  if (queue.some(same)) return queue.map((c) => (same(c) ? { ...c, usedAt: now } : c));
  return [...queue, { id, username: cred.username, password: cred.password, usedAt: now }];
}

/** Menyegarkan waktu pakai entri ber-ID di `ids`. */
export function touchCredentials(
  queue: readonly QueuedCredential[],
  ids: ReadonlySet<number>,
  now: number,
): QueuedCredential[] {
  return queue.map((c) => (ids.has(c.id) ? { ...c, usedAt: now } : c));
}

/**
 * Membuang entri kedaluwarsa yang tak di `held`. Waktu pakai di masa depan (jam dimundurkan) diperlakukan sebagai `now`,
 * agar umurnya tak memanjang sampai jam menyusul. Bila tak ada yang berubah, antrean yang SAMA dikembalikan.
 */
export function pruneCredentials(
  queue: readonly QueuedCredential[],
  held: ReadonlySet<number>,
  now: number,
): QueuedCredential[] {
  let changed = false;
  const kept: QueuedCredential[] = [];
  for (const entry of queue) {
    const future = entry.usedAt > now;
    if (!held.has(entry.id) && !future && now - entry.usedAt >= CREDENTIAL_TTL_MS) {
      changed = true;
      continue;
    }
    changed ||= future;
    kept.push(future ? { ...entry, usedAt: now } : entry);
  }
  return changed ? kept : (queue as QueuedCredential[]);
}

/**
 * Membuang entri ber-`id` (Task 15, kelola kredensial dari UI). Mengembalikan antrean yang SAMA (referensi) bila `id`
 * tak ada atau sedang `held` (dipegang mesin Multi/jalur Tunggal): pemanggil tidak boleh mengganti kredensial yang
 * sedang dipakai perangkat.
 */
export function removeCredential(
  queue: readonly QueuedCredential[],
  id: number,
  held: ReadonlySet<number>,
): QueuedCredential[] {
  if (held.has(id) || !queue.some((c) => c.id === id)) return queue as QueuedCredential[];
  return queue.filter((c) => c.id !== id);
}

/**
 * Mengganti username/password entri ber-`id` dan menyegarkan `usedAt` (Task 15). Antrean yang SAMA (referensi)
 * dikembalikan bila `id` tak ada, sedang `held`, atau `cred` kosong (username/password kosong).
 */
export function updateCredential(
  queue: readonly QueuedCredential[],
  id: number,
  cred: Credential,
  now: number,
  held: ReadonlySet<number>,
): QueuedCredential[] {
  if (
    held.has(id) ||
    cred.username.trim() === '' ||
    cred.password === '' ||
    !queue.some((c) => c.id === id)
  ) {
    return queue as QueuedCredential[];
  }
  return queue.map((c) =>
    c.id === id ? { id: c.id, username: cred.username, password: cred.password, usedAt: now } : c,
  );
}

/** Pemegang antrean yang dapat dibagi (mesin Multi dan jalur Tunggal). Bukan murni: menyimpan antrean dan penghitung ID. */
export interface CredentialStore {
  /**
   * Menambah kredensial. Mengembalikan ID entri (baru, atau yang sudah ada bila pasangannya sama: waktunya disegarkan), atau
   * 0 bila ditolak (username atau sandi kosong).
   */
  add(c: Credential, now: number): number;
  /**
   * Menambah hasil scan OCR ke kolam. Baris sama = username sama dan `sameUpToSimilar`.
   */
  addScan(entry: ScanEntry, now: number): { outcome: ScanOutcome; id: number };
  /**
   * Melaporkan hasil percobaan pada satu baris (tanpa pemeriksaan `held`). `success` mempromosikan alternatif bila
   * `password` berbeda, mengisi `original`, mengosongkan `alternatives`, dan tidak pernah turun.
   */
  report(
    id: number,
    password: string,
    result: 'trying' | 'rejected' | 'success' | 'released',
    serial?: string,
    /** Username yang dipakai login; bila baris sudah disunting, hasilnya diabaikan. */
    username?: string,
  ): boolean;
  /**
   * Alternatif huruf mirip berikutnya secara bergiliran (putaran 0..2, tiap putaran urut ID), melewati baris `success`,
   * entri kedaluwarsa (bila `now` diberikan), dan pasangan di `tried`.
   */
  nextAlternative(tried: ReadonlySet<string>, now?: number): AlternativeCandidate | null;
  /** Salinan antrean saat ini (belum tentu sudah disapu; lihat `prune`). */
  entries(): readonly QueuedCredential[];
  /** Menyegarkan waktu pakai entri ber-`id`; ID tak dikenal diabaikan. */
  touch(id: number, now: number): void;
  /** Menyegarkan waktu pakai beberapa entri sekaligus. */
  touchMany(ids: ReadonlySet<number>, now: number): void;
  /** Membuang entri kedaluwarsa yang tak di `heldIds`; `true` bila ada yang berubah. */
  prune(heldIds: ReadonlySet<number>, now: number): boolean;
  /** Hanya entri ber-ID di `keep` yang dipertahankan (akhir umur mesin). */
  retain(keep: ReadonlySet<number>): void;
  /** Membuang entri ber-`id` (Task 15). `false` bila `id` tak ada atau sedang `held` (bawaan: tak ada yang dipegang). */
  remove(id: number, held?: ReadonlySet<number>): boolean;
  /**
   * Mengganti username/password entri ber-`id` dan menyegarkan `usedAt` (Task 15). `false` bila `id` tak ada, sedang
   * `held`, atau `c` kosong (bawaan `held`: tak ada yang dipegang).
   */
  update(id: number, c: Credential, now: number, held?: ReadonlySet<number>): boolean;
  /**
   * Jumlah entri yang masih berlaku: tidak kedaluwarsa pada `now` (bawaan jam kolam), atau dipegang (`held`). Tidak
   * mengubah isi kolam.
   */
  count(opts?: { held?: ReadonlySet<number>; now?: number }): number;
  /** Mengosongkan kolam. Penghitung ID tidak diulang. */
  clear(): void;
}

function cloneEntry(e: QueuedCredential): QueuedCredential {
  return {
    ...e,
    ...(e.alternatives === undefined ? {} : { alternatives: [...e.alternatives] }),
    ...(e.rejected === undefined ? {} : { rejected: [...e.rejected] }),
  };
}

/** Password utama dan semua alternatif sudah pernah ditolak. */
function allRejected(e: QueuedCredential): boolean {
  const rej = new Set(e.rejected ?? []);
  return rej.has(e.password) && (e.alternatives ?? []).every((a) => rej.has(a));
}

/** `clock` dipakai `count()` bila `now` tak diberikan; bawaan jam dinding. */
export function createCredentialStore(clock: () => number = Date.now): CredentialStore {
  let queue: QueuedCredential[] = [];
  let nextId = 1;
  return {
    add(c, now) {
      const next = addCredential(queue, c, nextId, now);
      if (next === queue) return 0;
      const isNew = next.length > queue.length;
      queue = next;
      if (isNew) {
        nextId += 1;
        return nextId - 1;
      }
      // Pasangan sudah ada: kembalikan ID entri yang disegarkan.
      return queue.find((e) => e.username === c.username && e.password === c.password)?.id ?? 0;
    },
    addScan(entry, now) {
      if (
        entry.username.trim() === '' ||
        entry.password === '' ||
        (entry.source !== 'ocr-computer' && entry.source !== 'ocr-phone')
      ) {
        return { outcome: 'invalid', id: 0 };
      }
      // Password persis sama didahulukan dari baris yang hanya mirip.
      const exact = queue.findIndex(
        (e) => e.username === entry.username && e.password === entry.password,
      );
      const existingIndex =
        exact >= 0
          ? exact
          : queue.findIndex(
              (e) =>
                e.username === entry.username &&
                sameUpToSimilar(e.password, entry.password, entry.charset),
            );
      if (existingIndex < 0) {
        const id = nextId;
        nextId += 1;
        const alternatives = buildAlternatives(
          entry.password,
          entry.charset,
          entry.seen,
          new Set(),
        );
        queue = [
          ...queue,
          {
            id,
            username: entry.username,
            password: entry.password,
            usedAt: now,
            source: entry.source,
            charset: entry.charset,
            alternatives,
            rejected: [],
            state: 'waiting',
          },
        ];
        return { outcome: 'added', id };
      }
      const existing = queue[existingIndex] as QueuedCredential;
      const rej = new Set(existing.rejected ?? []);
      if (existing.state === 'rejected') {
        if (rej.has(entry.password) || entry.password === existing.password) {
          return { outcome: 'already-rejected', id: existing.id };
        }
        const id = nextId;
        nextId += 1;
        const alternatives = buildAlternatives(entry.password, entry.charset, entry.seen, rej);
        const kept = queue.filter((e) => e.id !== existing.id);
        queue = [
          ...kept,
          {
            id,
            username: entry.username,
            password: entry.password,
            usedAt: now,
            source: entry.source,
            charset: entry.charset,
            alternatives,
            rejected: [...rej],
            state: 'waiting',
          },
        ];
        return { outcome: 'replaced', id };
      }
      // Belum ditolak (`waiting`, `trying`, atau `success`).
      const updated: QueuedCredential = { ...existing, usedAt: now };
      if (
        existing.state !== 'success' &&
        entry.password !== existing.password &&
        !rej.has(entry.password)
      ) {
        const nextAlts = [
          entry.password,
          ...(existing.alternatives ?? []).filter(
            (a) => a !== entry.password && a !== existing.password,
          ),
        ].slice(0, ALTERNATIVES_MAX);
        updated.alternatives = nextAlts;
        updated.charset = entry.charset;
      }
      queue = queue.map((e, i) => (i === existingIndex ? updated : e));
      return { outcome: 'exists', id: existing.id };
    },
    report(id, password, result, serial, username) {
      if (id <= 0) return false;
      const idx = queue.findIndex((e) => e.id === id);
      if (idx < 0) return false;
      const existing = queue[idx] as QueuedCredential;
      if (existing.state === 'success') return false;
      if (username !== undefined && username !== existing.username) return false;
      // Baris yang diubah operator selagi login berjalan: hasil password lama diabaikan. Alternatif boleh sudah tergusur
      // dari daftar, jadi cukup mirip dengan password baris OCR (`charset` hilang begitu baris disunting).
      const own =
        password === existing.password ||
        (existing.charset !== undefined && sameUpToSimilar(existing.password, password, 'mixed'));
      if (!own) return false;

      let changed = false;
      const next: QueuedCredential = cloneEntry(existing);

      if (result === 'trying') {
        const alts = existing.alternatives ?? [];
        const altPos = password === existing.password ? 0 : alts.indexOf(password) + 1;
        if (next.state !== 'trying') {
          next.state = 'trying';
          changed = true;
        }
        const targetAltIndex = altPos > 0 ? altPos : 0;
        if ((next.altIndex ?? 0) !== targetAltIndex) {
          if (targetAltIndex > 0) next.altIndex = targetAltIndex;
          else delete next.altIndex;
          changed = true;
        }
      } else if (result === 'released') {
        if (next.state === 'trying') {
          next.state = allRejected(next) ? 'rejected' : 'waiting';
          delete next.altIndex;
          changed = true;
        }
      } else if (result === 'rejected') {
        const rej = new Set(existing.rejected ?? []);
        if (!rej.has(password)) {
          rej.add(password);
          next.rejected = [...rej];
          changed = true;
        }
        if (allRejected(next)) {
          if (next.state !== 'rejected') {
            next.state = 'rejected';
            changed = true;
          }
          if (next.altIndex !== undefined) {
            delete next.altIndex;
            changed = true;
          }
        } else if (next.state === 'trying') {
          next.state = 'waiting';
          delete next.altIndex;
          changed = true;
        }
      } else if (result === 'success') {
        if (password !== existing.password) {
          if (next.original === undefined) next.original = existing.password;
          next.password = password;
        }
        next.alternatives = [];
        next.state = 'success';
        delete next.altIndex;
        if (serial !== undefined && serial !== '') next.successSerial = serial;
        changed = true;
      }

      if (!changed) return false;
      queue = queue.map((e, i) => (i === idx ? next : e));
      return true;
    },
    nextAlternative(tried, now) {
      const sorted = [...queue].sort((a, b) => a.id - b.id);
      for (let round = 0; round < ALTERNATIVES_MAX; round += 1) {
        for (const entry of sorted) {
          if (entry.state === 'success') continue;
          if (now !== undefined && entry.usedAt <= now && now - entry.usedAt >= CREDENTIAL_TTL_MS) {
            continue;
          }
          const alts = entry.alternatives;
          if (!alts || alts.length <= round) continue;
          const password = alts[round] as string;
          if (tried.has(pairKey({ username: entry.username, password }))) continue;
          return {
            id: entry.id,
            username: entry.username,
            password,
            index: round + 1,
            total: alts.length,
          };
        }
      }
      return null;
    },
    entries() {
      return queue.map(cloneEntry);
    },
    touch(id, now) {
      queue = touchCredentials(queue, new Set([id]), now);
    },
    touchMany(ids, now) {
      queue = touchCredentials(queue, ids, now);
    },
    prune(heldIds, now) {
      const kept = pruneCredentials(queue, heldIds, now);
      if (kept === queue) return false;
      queue = kept;
      return true;
    },
    retain(keep) {
      queue = queue.filter((c) => keep.has(c.id));
    },
    remove(id, held = new Set()) {
      const next = removeCredential(queue, id, held);
      if (next === queue) return false;
      queue = next;
      return true;
    },
    update(id, c, now, held = new Set()) {
      const next = updateCredential(queue, id, c, now, held);
      if (next === queue) return false;
      queue = next;
      return true;
    },
    count(opts) {
      return pruneCredentials(queue, opts?.held ?? new Set(), opts?.now ?? clock()).length;
    },
    clear() {
      queue = [];
    },
  };
}

/**
 * Urutan kandidat untuk satu percobaan: bawaan profil Merk lebih dulu (id 0; dilewati bila `null`), lalu entri kolam urut
 * penambahan. Tidak menghapus apa pun (menyapu entri kedaluwarsa tugas `prune`). Bila `now` diberikan, entri yang sudah
 * lewat masa (30 menit sejak terakhir dipakai) tak ikut dicoba; waktu pakai di masa depan diperlakukan sebagai `now`.
 */
export function candidateCredentials(
  base: Credential | null,
  store: CredentialStore,
  now?: number,
): Array<{ id: number; username: string; password: string }> {
  const out: Array<{ id: number; username: string; password: string }> = [];
  if (base) out.push({ id: 0, username: base.username, password: base.password });
  for (const e of store.entries()) {
    if (now !== undefined && e.usedAt <= now && now - e.usedAt >= CREDENTIAL_TTL_MS) continue;
    out.push({ id: e.id, username: e.username, password: e.password });
  }
  return out;
}
