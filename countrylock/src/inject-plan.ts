// Rencana inject: memilih tujuan sambungan SSH, merender skrip, dan memecahnya per perintah; kebijakan interval ping; rotasi
// interface bridge. Murni: pengaturan, daftar firmware, dan skrip datang dari bundel aktif yang sudah dimuat pemanggil.

import type { ClManifest, ClProfile, ClSettings } from '../../shared/countrylock-bundle';
import {
  formatInjectIssue,
  type InjectCommand,
  type InjectLineIssue,
  prepareInjectScript,
} from '../../shared/countrylock-inject-lines';
import type { MarkerState } from './router/types';
import { renderScript, secretForms } from './script-template';

export interface ConnectTarget {
  host: string;
  username: string;
  password: string;
}

export interface InjectPlan {
  connect: ConnectTarget;
  script: string;
  /** Perintah yang dikirim satu per `exec`: hasil pemeriksaan skrip sesudah render. */
  commands: InjectCommand[];
  /**
   * Kata sandi target dan router jump beserta SEMUA bentuk sisipannya di skrip (mentah dan escape),
   * tanpa string kosong. Pemanggil (IPC, Task 13) WAJIB meneruskannya ke `runInject({ secrets })`
   * agar progres/log tidak membocorkan sandi, termasuk bentuk terescape pada baris yang di-echo pty.
   */
  secrets: string[];
}

export type PlanErrorCode =
  | 'FIRMWARE_UNKNOWN'
  | 'SCRIPT_MISSING'
  | 'BRAND_MISSING'
  | 'SCRIPT_REJECTED';

export class PlanError extends Error {
  readonly code: PlanErrorCode;

  constructor(code: PlanErrorCode, message: string) {
    super(message);
    this.name = 'PlanError';
    this.code = code;
  }
}

/**
 * `profile` = elemen `settings.profiles` untuk Merk yang dipilih (pemanggil mencarinya menurut `brandId`; cara inject
 * ditentukan `profile.driver`, bukan nama Merk). Firmware dicari di `firmwares` menurut `brandId` profil + `firmwareCode`,
 * skripnya lewat `scripts.get(firmware.scriptPath)`.
 */
export function planInject(input: {
  settings: ClSettings;
  firmwares: ClManifest['firmwares'];
  scripts: ReadonlyMap<string, string>;
  profile: ClProfile;
  mode: 'single' | 'multi';
  firmwareCode: string;
  target: { ip: string; username: string; password: string };
  sshKey: string;
}): InjectPlan {
  const { settings, firmwares, scripts, profile, mode, firmwareCode, target, sshKey } = input;
  const firmware = firmwares.find(
    (entry) => entry.brandId === profile.brandId && entry.code === firmwareCode,
  );
  if (!firmware) {
    throw new PlanError('FIRMWARE_UNKNOWN', `Firmware "${firmwareCode}" tidak ada di bundel`);
  }
  const raw = firmware.scriptPath === null ? undefined : scripts.get(firmware.scriptPath);
  if (raw === undefined) {
    throw new PlanError('SCRIPT_MISSING', 'Firmware ini belum punya skrip di bundel aktif.');
  }

  const modeConfig = profile.modes[mode];
  const router = settings.router;
  // Hanya mode tunggal yang mengikuti connectVia; Multi selalu menyambung ke perangkat target.
  const viaServer = mode === 'single' && modeConfig.connectVia === 'Server';
  const connect: ConnectTarget = viaServer
    ? { host: router.ip, username: router.username, password: router.password }
    : { host: target.ip, username: target.username, password: target.password };

  const script = renderScript(
    raw,
    {
      ipTarget: target.ip,
      usernameTarget: target.username,
      passwordTarget: target.password,
      ipServer: modeConfig.ipServer,
      usernameServer: router.username,
      passwordServer: router.password,
      sshKey,
    },
    profile.driver,
  );
  // Diperiksa sesudah nilai disisipkan, sebelum ada sambungan: perangkat tidak boleh berhenti setengah jalan.
  const prepared = prepareInjectScript(script, profile.driver);
  if (!prepared.ok) {
    // Hanya nomor baris dan pesan tetap: baris yang sudah dirender dapat berisi sandi.
    throw new PlanError(
      'SCRIPT_REJECTED',
      formatInjectIssue(prepared.issues[0] as InjectLineIssue),
    );
  }
  const secrets = [
    ...new Set([...secretForms(target.password), ...secretForms(router.password)]),
  ].sort((a, b) => b.length - a.length);
  return { connect, script, commands: prepared.commands, secrets };
}

/**
 * Gerbang inject (langkah 4, spek §5.3): router yang belum diketahui sinkron dengan konfigurasi bundel aktif
 * (`'out-of-sync'`), belum pernah ditandai sama sekali (`'none'`, router baru), atau penanda `qc-state`-nya
 * tak terbaca (`'unreadable'`) MEMBLOKIR inject -- `'in-sync'` TIDAK. `'extra-unknown'` (kelak, bila konsep
 * itu pernah ditambahkan ke `MarkerState`) otomatis TIDAK memblokir lewat default `false` di akhir, tanpa
 * logika tambahan apa pun di sini (G4/A2).
 */
export function blocksInjectForSync(marker: MarkerState): boolean {
  return marker === 'out-of-sync' || marker === 'none' || marker === 'unreadable';
}

export type PingKind = 'success' | 'unreachable' | 'timeout' | 'error';

/** Jeda sebelum ping berikutnya (inventaris §1.3): sukses 800, tak terjangkau/galat 500, timeout 200. */
export function nextPingDelayMs(kind: PingKind, awaitingInfo = false): number {
  // Perangkat menjawab tetapi infonya belum terbaca (SSH belum siap): coba lagi segera.
  if (kind === 'success' && awaitingInfo) return 200;
  switch (kind) {
    case 'success':
      return 800;
    case 'unreachable':
    case 'error':
      return 500;
    case 'timeout':
      return 200;
  }
}

/**
 * Indeks interface bridge berikutnya (inventaris §1.6): naik hanya bila inject sukses, kembali ke
 * 0 setelah melewati indeks terakhir; gagal/batal = tetap, agar percobaan ulang mengarah ke
 * perangkat yang sama.
 */
export function nextBridgeIndex(
  current: number,
  interfaceCount: number,
  injectSucceeded: boolean,
): number {
  if (!injectSucceeded) return current;
  const next = current + 1;
  return interfaceCount <= 0 || next >= interfaceCount ? 0 : next;
}
