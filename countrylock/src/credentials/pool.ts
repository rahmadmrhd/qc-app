// Kolam kredensial tambahan (legacy L4.4, L4.6; spek ruang kerja 2026-12-07 §5.10): ID 0 = kredensial bawaan profil Merk
// (sandinya ada di port proses utama, bukan di data perangkat), ID >= 1 = entri antrean tambahan bersama. ID entri tetap:
// membuang satu entri tidak menggeser perangkat lain ke password lain. Entri kedaluwarsa sejak terakhir dipakai (spek
// 2026-11-19, keputusan pemilik 2026-12-04). Murni: tanpa I/O dan tanpa API Node/DOM; mesin Multi dan jalur Tunggal di proses
// utama memakai kolam yang sama lewat `CredentialStore`.

import type { Credential } from '../multi/types';

/** Masa berlaku entri antrean sejak terakhir dipakai. */
export const CREDENTIAL_TTL_MS = 30 * 60_000;
/** Jeda antar pembersihan entri kedaluwarsa. */
export const CREDENTIAL_SWEEP_MS = 60_000;

export interface QueuedCredential extends Credential {
  /** Nomor urut penambahan (mulai 1); tak pernah dipakai ulang. */
  id: number;
  /** Terakhir dipakai (ms, jam pemanggil). */
  usedAt: number;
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
    c.id === id ? { ...c, username: cred.username, password: cred.password, usedAt: now } : c,
  );
}

/** Pemegang antrean yang dapat dibagi (mesin Multi dan jalur Tunggal). Bukan murni: menyimpan antrean dan penghitung ID. */
export interface CredentialStore {
  /**
   * Menambah kredensial. Mengembalikan ID entri (baru, atau yang sudah ada bila pasangannya sama: waktunya disegarkan), atau
   * 0 bila ditolak (username atau sandi kosong).
   */
  add(c: Credential, now: number): number;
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
    entries() {
      return [...queue];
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
