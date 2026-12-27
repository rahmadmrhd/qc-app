// Menggabung log perangkat Multi menjadi satu daftar terurut waktu untuk tab "Log" panel bawah. Baris log yang
// ditulis engine Multi selalu diawali `[HH:MM:SS]` (`countrylock/src/multi/engine.ts`, fungsi `clockText`); baris
// tanpa awalan itu (seharusnya tak pernah terjadi, tapi fungsi ini TIDAK PERNAH melempar) mewarisi jam dari baris
// sebelumnya pada perangkat yang sama.

import type { MultiDeviceDto } from '@countrylock/multi/snapshot';
import { wibParts } from '@shared/wib';
import type { DeviceLogLine, LogKind } from '../../lib/device-records';

export interface LogLine {
  time: string;
  /** Alamat perangkat (`ip`) asal baris. */
  source: string;
  text: string;
  kind?: LogKind;
}

// Mesin Multi hanya mengirim teks (`countrylock/src/multi/engine.ts`): jenisnya dibaca dari pesan. Urutan berarti.
const KIND_PATTERNS: readonly [LogKind, RegExp][] = [
  ['success', /^(Inject berhasil|Hasil inject berhasil|Terhubung kembali)/],
  // Sebab kegagalan bisa memuat kata peringatan: awalan ini diputuskan lebih dulu.
  ['error', /^Inject gagal/],
  [
    'warning',
    /dibatalkan|pembatalan|ditahan|berubah|sudah terdaftar|menunggu|coba ulang|kedaluwarsa|masih ditutup/i,
  ],
  ['error', /gagal|ditolak|terputus|tidak |belum |habis|galat|denied/i],
];

export function logKind(text: string): LogKind {
  return KIND_PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] ?? 'info';
}

const TIME_PREFIX = /^\[(\d{2}:\d{2}:\d{2})\]\s?(.*)$/;

/** `limit` memotong hasil ke N baris TERBARU (ekor), bukan N baris pertama. */
export function mergeDeviceLogs(
  devices: readonly Pick<MultiDeviceDto, 'ip' | 'log'>[],
  limit?: number,
): LogLine[] {
  const lines: LogLine[] = [];
  for (const device of devices) {
    let lastTime = '00:00:00';
    for (const raw of device.log) {
      const match = TIME_PREFIX.exec(raw);
      if (match) {
        lastTime = match[1] ?? lastTime;
        lines.push({ time: lastTime, source: device.ip, text: match[2] ?? '' });
      } else {
        lines.push({ time: lastTime, source: device.ip, text: raw });
      }
    }
  }
  // Stabil: baris berwaktu sama tetap urut sesuai kemunculan (per perangkat lalu antar perangkat).
  lines.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  if (limit !== undefined && limit >= 0 && lines.length > limit) {
    return lines.slice(lines.length - limit);
  }
  return lines;
}

/** Baris log yang waktunya sudah diketahui (catatan Mode Tunggal). */
export function deviceLogLines(lines: readonly DeviceLogLine[], source: string): LogLine[] {
  return lines.map(({ at, text, kind }) => ({
    time: clock(at),
    source,
    text,
    ...(kind ? { kind } : {}),
  }));
}

function clock(at: number): string {
  const { hour, minute, second } = wibParts(at);
  return [hour, minute, second].map((part) => String(part).padStart(2, '0')).join(':');
}
