// Registri perangkat Multi (legacy L4.3): identitas perangkat = MAC, bukan IP. Fungsi murni yang
// merekonsiliasi daftar perangkat dengan hasil pemindaian lease; tidak mengubah masukan.

import { type AttemptMemory, createAttemptMemory } from '../credentials/attempt-memory';
import type { DeviceStatus, Lease } from './types';

export interface DeviceRecord {
  mac: string;
  ip: string;
  status: DeviceStatus;
  message: string;
  /** Hasil ping terakhir; terpisah dari `status` (titik hijau/merah di tabel). */
  pingable: boolean;
  model: string;
  serial: string;
  country: string;
  /** ID kredensial yang sedang dicoba (0 = default, selain itu ID entri antrean). Sandinya TIDAK disimpan di sini. */
  credentialId: number;
  /** Pembacaan terakhir dengan `credentialId` selesai tanpa penolakan: entri itu dipegang perangkat ini dan tak dibuang. */
  credentialHeld: boolean;
  /** Entri yang sedang dipakai atau ditelusuri sudah dibuang: habisnya antrean bukan berarti semua ditolak. */
  credentialLost: boolean;
  /** Antrean habis sesudah ada entri yang dibuang; tidak dicoba ulang sampai ada pemicu. */
  credentialsLapsed: boolean;
  /** Semua kredensial sudah dicoba pada sesi IP ini; tidak dicoba ulang sampai ada pemicu. */
  credentialsExhausted: boolean;
  /** ID antrean tertinggi yang sudah ditolak; entri sampai ID ini tak dicoba ulang sendiri. */
  rejectedUpTo: number;
  /** `credentialId` sudah ditolak: putaran berikutnya tak membacanya lagi. */
  currentRejected: boolean;
  /** Sandi tersimpan sudah ditolak semua pada sesi IP ini. */
  rememberedRejected: boolean;
  /** Berapa kali perangkat tak menjawab saat sandi tersimpan dicoba. */
  rememberedFailures: number;
  /** Pasangan yang sudah ditolak dan jumlah percobaan alternatif pada sesi IP ini. Sandi tidak masuk snapshot/disk. */
  memory: AttemptMemory;
  /** Alternatif huruf mirip yang sedang dicoba saat ini; `null` bila mencoba kredensial utama. */
  alternative: { id: number; password: string } | null;
  /** Serial sudah ada di draft (Auto Inject melewatinya; inject manual tetap boleh). */
  alreadyRegistered: boolean;
  /** Sudah sukses di-inject selama mode Multi berjalan (Auto Inject melewatinya). */
  injectedThisSession: boolean;
  /** Terakhir terlihat di lease (ms, jam engine). */
  lastSeenAt: number;
  /** Ping atau pembacaan berhasil terakhir yang menyambung bukti sebelumnya (ms); 0 = belum ada. */
  aliveAt: number;
  log: string[];
  /** Komunikasi SSH inject terakhir; terpisah dari `log` agar tidak mendesak peristiwa ringkasnya keluar. */
  sshLog: string[];
}

export const MSG_WAITING = 'Menunggu';
export const MSG_DISCONNECTED = 'Terputus';
export const MSG_TAKEN_OVER = 'Terputus (IP diambil alih perangkat lain)';

export function newDevice(mac: string, ip: string, now: number): DeviceRecord {
  return {
    mac,
    ip,
    status: 'waiting',
    message: MSG_WAITING,
    pingable: false,
    model: '',
    serial: '',
    country: '',
    credentialId: 0,
    credentialHeld: false,
    credentialLost: false,
    credentialsLapsed: false,
    credentialsExhausted: false,
    rejectedUpTo: 0,
    currentRejected: false,
    rememberedRejected: false,
    rememberedFailures: 0,
    memory: createAttemptMemory(),
    alternative: null,
    alreadyRegistered: false,
    injectedThisSession: false,
    lastSeenAt: now,
    aliveAt: 0,
    log: [],
    sshLog: [],
  };
}

export interface ReconcileOptions {
  /** IP PC operator; lease dengan IP ini diabaikan (kosong = tak ada yang dikecualikan). */
  excludeIp: string;
  /** Berapa lama perangkat yang tak terlihat dipertahankan sebelum dibuang. */
  graceMs: number;
}

export interface ReconcileResult {
  devices: DeviceRecord[];
  added: string[];
  ipChanged: string[];
  removed: string[];
}

function clone(device: DeviceRecord): DeviceRecord {
  return {
    ...device,
    log: [...device.log],
    memory: {
      rejected: new Set(device.memory.rejected),
      alternatives: device.memory.alternatives,
    },
    alternative: device.alternative ? { ...device.alternative } : null,
  };
}

/** Kembali ke `waiting` dengan kredensial dari awal (sesi IP baru). */
function resetToWaiting(device: DeviceRecord): void {
  device.status = 'waiting';
  device.message = MSG_WAITING;
  device.credentialId = 0;
  device.credentialHeld = false;
  device.credentialLost = false;
  device.credentialsLapsed = false;
  device.credentialsExhausted = false;
  device.rejectedUpTo = 0;
  device.currentRejected = false;
  device.rememberedRejected = false;
  device.rememberedFailures = 0;
  device.memory = createAttemptMemory();
  device.alternative = null;
}

/**
 * Merekonsiliasi `devices` dengan hasil pemindaian `leases` pada waktu `now`.
 *
 * - MAC baru: `added` (status `waiting`).
 * - MAC terlihat dengan IP baru: IP diperbarui (`ipChanged`); bila bukan `injecting`/`success` perangkat kembali `waiting`
 *   dengan kredensial direset. `success` tidak diproses ulang (hanya IP-nya), `injecting` tidak diusik.
 * - MAC `disconnected` yang terlihat lagi: `waiting`, `lastSeenAt` diperbarui.
 * - IP dipakai MAC lain dan perangkat lama tak terlihat: `disconnected` "diambil alih" (kecuali `injecting`). Dua MAC yang
 *   bertukar IP pada satu pemindaian keduanya terlihat, jadi keduanya hanya `ipChanged`.
 * - MAC hilang: `disconnected`; dibuang (`removed`) setelah `graceMs`, kecuali `injecting`.
 */
export function reconcileLeases(
  devices: readonly DeviceRecord[],
  leases: readonly Lease[],
  now: number,
  opts: ReconcileOptions,
): ReconcileResult {
  // Lease yang dipakai: tanpa MAC dan bukan IP operator; MAC kembar memakai baris terakhir.
  const seen = new Map<string, Lease>();
  for (const lease of leases) {
    if (!lease.mac) continue;
    if (opts.excludeIp !== '' && lease.ip === opts.excludeIp) continue;
    seen.set(lease.mac, lease);
  }
  const ipClaimedBy = new Map<string, string>();
  for (const lease of seen.values()) ipClaimedBy.set(lease.ip, lease.mac);

  const out: DeviceRecord[] = [];
  const known = new Set<string>();
  const added: string[] = [];
  const ipChanged: string[] = [];
  const removed: string[] = [];

  for (const existing of devices) {
    known.add(existing.mac);
    const device = clone(existing);
    const lease = seen.get(device.mac);

    if (lease) {
      device.lastSeenAt = now;
      const wasDisconnected = device.status === 'disconnected';
      const changed = lease.ip !== device.ip;
      device.ip = lease.ip;
      if (changed) ipChanged.push(device.mac);
      if (wasDisconnected) {
        resetToWaiting(device);
      } else if (changed && device.status !== 'injecting' && device.status !== 'success') {
        resetToWaiting(device);
      }
      out.push(device);
      continue;
    }

    // Tak terlihat: diambil alih MAC lain atau sekadar hilang.
    const claimer = ipClaimedBy.get(device.ip);
    if (device.status !== 'injecting' && device.status !== 'disconnected') {
      device.status = 'disconnected';
      device.message =
        claimer !== undefined && claimer !== device.mac ? MSG_TAKEN_OVER : MSG_DISCONNECTED;
    }
    if (device.status !== 'injecting' && now - device.lastSeenAt >= opts.graceMs) {
      removed.push(device.mac);
      continue;
    }
    out.push(device);
  }

  for (const lease of seen.values()) {
    if (known.has(lease.mac)) continue;
    out.push(newDevice(lease.mac, lease.ip, now));
    added.push(lease.mac);
  }

  return { devices: out, added, ipChanged, removed };
}
