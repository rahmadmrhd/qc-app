import type { BridgePortEntry } from './types';

export type RotationStep =
  | { op: 'add'; interface: string; bridge: string }
  | { op: 'remove'; interface: string; id: string; bridge: string }
  | { op: 'clear-arp' };

/**
 * Rencana transaksi untuk memindahkan port aktif ke `target` di bridge `bridgeName`: tambah dulu (A1 spek --
 * router tidak pernah tanpa satu pun port aktif), baru hapus yang lama. Entri bridge LAIN (`current.bridge !==
 * bridgeName`) tidak pernah dilihat sama sekali -- rotasi hanya boleh menyentuh bridge profil aktif (Review
 * Focus plan). Port komputer tidak pernah masuk `remove` atau `add` (tak pernah jadi target rotasi).
 */
export function planSwitch(
  target: string,
  current: BridgePortEntry[],
  computerPort: string,
  bridgeName: string,
): RotationStep[] {
  // C-1 (review akhir): target === port komputer dulu TIDAK ditolak -- port komputer selalu "sudah aktif" di
  // bridge-nya sendiri, jadi loop remove di bawah menghapus SEMUA entri perangkat non-target, meninggalkan
  // router hanya dengan port komputer. Pelanggaran A1 (router tak boleh pernah tanpa satu pun port perangkat).
  if (target === computerPort) {
    return [];
  }
  const filtered = current.filter((entry) => entry.bridge === bridgeName);
  const alreadyActive = filtered.some((entry) => entry.interface === target);

  const steps: RotationStep[] = [];
  // Target anggota bridge lain dipindahkan (keputusan pemilik 2026-12-27): RouterOS hanya mengizinkan satu bridge per
  // port, jadi keanggotaan lamanya dilepas dulu. Port aktif bridge ini belum disentuh.
  const elsewhere = current.find(
    (entry) => entry.interface === target && entry.bridge !== bridgeName,
  );
  if (!alreadyActive && elsewhere) {
    steps.push({ op: 'remove', interface: target, id: elsewhere.id, bridge: elsewhere.bridge });
  }
  if (!alreadyActive) {
    steps.push({ op: 'add', interface: target, bridge: bridgeName });
  }
  for (const entry of filtered) {
    if (entry.interface !== computerPort && entry.interface !== target) {
      steps.push({ op: 'remove', interface: entry.interface, id: entry.id, bridge: bridgeName });
    }
  }
  if (steps.length === 0) {
    return [];
  }
  steps.push({ op: 'clear-arp' });
  return steps;
}

/**
 * Bandingkan keadaan NYATA bridge (`entries`, hanya di `bridgeName`) dengan niat (`intendedPort`): `'none'` =
 * cocok atau tanpa niat tersimpan, `'half'` = lebih dari satu port non-komputer aktif (transaksi terputus di
 * tengah, A1), `'diverged'` = tepat satu port aktif tetapi bukan yang diniatkan, atau NOL port aktif sama
 * sekali (di luar tabel §5.7 spek induk, tetapi harus tertangkap sebagai drift, bukan `undefined`).
 */
export function detectDrift(
  entries: BridgePortEntry[],
  intendedPort: string | null,
  computerPort: string,
  bridgeName: string,
): 'none' | 'half' | 'diverged' {
  const filtered = entries.filter((entry) => entry.bridge === bridgeName);
  const nonComputer = filtered.filter((entry) => entry.interface !== computerPort);
  if (nonComputer.length > 1) return 'half';
  const only = nonComputer[0];
  if (only === undefined) return 'diverged';
  return intendedPort === null || only.interface === intendedPort ? 'none' : 'diverged';
}
