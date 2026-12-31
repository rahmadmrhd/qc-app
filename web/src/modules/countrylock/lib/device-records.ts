// Data perangkat Mode Tunggal per interface router dan serial (keputusan pemilik 2026-12-24): hasil inject, log, dan info
// tetap dapat dilihat sesudah perangkat dicabut, lengkap dengan waktu pembaruannya. Disimpan di komputer ini agar selamat
// dari muat ulang tampilan. Tidak pernah memuat sandi: baris log sudah disamarkan `safeLine` sebelum sampai ke sini.

import type { DeviceInfo } from '@countrylock/device-info';
import { normalizeSerial, type SerialInject } from '@shared/serials';
import type { InjectLastResult } from '../use-country-lock';

export type LogKind = 'error' | 'warning' | 'success' | 'info';
const LOG_KINDS: readonly LogKind[] = ['error', 'warning', 'success', 'info'];

export interface DeviceLogLine {
  /** `Date.now()` saat baris ditulis. */
  at: number;
  text: string;
  /** Jenis untuk warna tab Log; baris tanpa jenis (SSH, data lama) ditebak dari teksnya. */
  kind?: LogKind;
}

export interface DeviceRecord {
  key: string;
  /** Port router jump tempat perangkat terbaca; '' = tidak diketahui (router tidak terbaca atau jembatan lama). */
  interface: string;
  serial: string;
  address: string;
  info: DeviceInfo | null;
  firmware: string;
  /** Sumber kredensial yang diterima perangkat (nama saja, tanpa sandi). */
  credential: string;
  last: InjectLastResult | null;
  /** Peristiwa ringkas ("Proses inject dimulai", "Country berhasil Indonesia"). */
  log: DeviceLogLine[];
  /** Komunikasi SSH inject terakhir. */
  ssh: DeviceLogLine[];
  updatedAt: number;
}

export type DeviceRecords = readonly DeviceRecord[];

const STORAGE_KEY = 'qc.countrylock.devices';
export const RECORDS_MAX = 20;
const LOG_MAX = 100;
export const SSH_MAX = 300;

export function recordKey(iface: string, serial: string): string {
  return `${iface}|${normalizeSerial(serial)}`;
}

export function newRecord(iface: string, serial: string): DeviceRecord {
  return {
    key: recordKey(iface, serial),
    interface: iface,
    serial,
    address: '',
    info: null,
    firmware: '',
    credential: '',
    last: null,
    log: [],
    ssh: [],
    updatedAt: 0,
  };
}

function tail<T>(items: readonly T[], max: number): T[] {
  return items.length > max ? items.slice(items.length - max) : [...items];
}

/** Mengubah satu catatan (dibuat bila belum ada) dan menaruhnya paling depan; catatan tertua di luar batas dibuang. */
export function patchRecord(
  records: DeviceRecords,
  base: Pick<DeviceRecord, 'interface' | 'serial'>,
  now: number,
  change: (record: DeviceRecord) => Partial<DeviceRecord>,
): DeviceRecords {
  const key = recordKey(base.interface, base.serial);
  const current =
    records.find((record) => record.key === key) ?? newRecord(base.interface, base.serial);
  const next = { ...current, ...change(current), key, updatedAt: now };
  next.log = tail(next.log, LOG_MAX);
  next.ssh = tail(next.ssh, SSH_MAX);
  return [next, ...records.filter((record) => record.key !== key)].slice(0, RECORDS_MAX);
}

/** Catatan yang ditampilkan: perangkat yang sedang terbaca, lalu yang terakhir di interface aktif, lalu yang terbaru. */
export function pickRecord(
  records: DeviceRecords,
  currentKey: string | null,
  iface: string,
): DeviceRecord | null {
  return (
    records.find((record) => record.key === currentKey) ??
    (iface === '' ? undefined : records.find((record) => record.interface === iface)) ??
    records[0] ??
    null
  );
}

/**
 * Hasil inject melekat pada serial, bukan interface (keputusan pemilik 2026-12-27): perangkat yang dipindah port tetap
 * menampilkan hasil terbarunya. Hanya untuk tampilan; catatan tersimpan tetap per interface (dipakai rotasi dan reboot).
 */
export function withSerialHistory(records: DeviceRecords, record: DeviceRecord): DeviceRecord {
  const serial = normalizeSerial(record.serial);
  let source = record;
  for (const other of records) {
    if (
      normalizeSerial(other.serial) === serial &&
      (other.last?.at ?? 0) > (source.last?.at ?? 0)
    ) {
      source = other;
    }
  }
  if (source === record) return record;
  const { last, ssh, firmware } = source;
  return { ...record, last, ssh, firmware };
}

/**
 * Catatan yang menunggu verifikasi: skrip inject terakhirnya terbukti selesai (`last.info` terisi) tetapi negaranya belum terbaca
 * Indonesia. Hanya inject TERBARU serial itu yang dihitung, di interface mana pun ia dijalankan.
 */
export function awaitingReboot(records: DeviceRecords, serial: string): DeviceRecord | null {
  const key = normalizeSerial(serial);
  if (key === '') return null;
  const latest = records
    .filter((record) => record.last && normalizeSerial(record.serial) === key)
    .sort((a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0))[0];
  const last = latest?.last;
  return latest &&
    (last?.outcome === 'failed' || last?.unverified) &&
    last.info &&
    normalizeSerial(last.info.serial) === key
    ? latest
    : null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

function readLines(value: unknown): DeviceLogLine[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((line) =>
    isRecord(line) && typeof line.at === 'number' && typeof line.text === 'string'
      ? [
          {
            at: line.at,
            text: line.text,
            ...(LOG_KINDS.includes(line.kind as LogKind) ? { kind: line.kind as LogKind } : {}),
          },
        ]
      : [],
  );
}

function readInfo(value: unknown): DeviceInfo | null {
  return isRecord(value)
    ? { model: text(value.model), serial: text(value.serial), country: text(value.country) }
    : null;
}

function readLast(value: unknown): InjectLastResult | null {
  if (!isRecord(value) || typeof value.at !== 'number') return null;
  const { outcome } = value;
  if (outcome !== 'success' && outcome !== 'failed' && outcome !== 'cancelled') return null;
  const device = readInfo(value.device);
  const info = readInfo(value.info);
  return {
    outcome,
    at: value.at,
    message: text(value.message),
    ...(device && isRecord(value.device)
      ? { device: { ...device, address: text(value.device.address) } }
      : {}),
    ...(info ? { info } : {}),
    ...(value.unverified === true ? { unverified: true as const } : {}),
    ...(typeof value.brandId === 'string' ? { brandId: value.brandId } : {}),
  };
}

/** Isi tersimpan tidak dipercaya bentuknya (versi lama, disunting tangan): yang rusak dilewati. */
export function loadRecords(): DeviceRecords {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .flatMap((value) => {
        if (!isRecord(value) || text(value.serial) === '' || typeof value.updatedAt !== 'number') {
          return [];
        }
        return [
          {
            ...newRecord(text(value.interface), text(value.serial)),
            address: text(value.address),
            info: readInfo(value.info),
            firmware: text(value.firmware),
            credential: text(value.credential),
            last: readLast(value.last),
            log: readLines(value.log),
            ssh: readLines(value.ssh),
            updatedAt: value.updatedAt,
          },
        ];
      })
      .slice(0, RECORDS_MAX);
  } catch {
    return [];
  }
}

export function saveRecords(records: DeviceRecords): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Penyimpanan penuh atau diblokir: data tetap ada di memori sampai halaman ditutup.
  }
}

/** Keputusan pemilik 2026-12-27: inject baru terverifikasi bila perangkat terbaca lagi dengan negara Indonesia. */
export const isIndonesia = (country: string): boolean =>
  country.trim().toLowerCase().startsWith('indonesia');

/** Hasil inject pada baris draft yang belum terbukti: gagal, atau negaranya belum Indonesia. */
export const injectNeedsRecheck = (inject: SerialInject | undefined): boolean =>
  inject !== undefined && (inject.outcome !== 'success' || !isIndonesia(inject.country));

/** Waktu hasil yang baru terverifikasi: selalu sesudah yang lama, walau jam PC dimundurkan. */
export const nextInjectAt = (previous: string, now: number): string =>
  new Date(Math.max(now, Date.parse(previous) + 1)).toISOString();

/** Nama negara dari perangkat ("indonesia", "united states") untuk ditampilkan. */
export function countryLabel(country: string): string {
  return country.replace(/(^|[\s-])\p{L}/gu, (match) => match.toUpperCase());
}
