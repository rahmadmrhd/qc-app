// Urutan kredensial per perangkat (legacy L4.4, L4.6): ID 0 = default profil Merk di pengaturan bundel (sandi ada di port
// main, bukan di data perangkat), ID >= 1 = entri antrean tambahan bersama. ID entri tetap: membuang satu entri tidak
// menggeser perangkat lain ke password lain. Entri kedaluwarsa sejak terakhir dipakai (spek 2026-11-19, keputusan pemilik
// 2026-12-04). Murni.

import type { Credential } from './types';

/** Masa berlaku entri antrean sejak terakhir dipakai. */
export const CREDENTIAL_TTL_MS = 30 * 60_000;
/** Jeda antar pembersihan entri kedaluwarsa. */
export const CREDENTIAL_SWEEP_MS = 60_000;

export interface QueuedCredential extends Credential {
  /** Nomor urut penambahan (mulai 1); tak pernah dipakai ulang. */
  id: number;
  /** Terakhir dipakai (ms, jam engine). */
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
