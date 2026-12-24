// Baris data perangkat untuk tab "Data perangkat" panel bawah (butir 60): penyusun murni, tanpa JSX. Bidang kosong
// atau tak tersedia SELALU tampil "—" (Review Focus 5), tidak pernah "undefined" atau string kosong.

import { formatStamp } from '@/lib/format-stamp';
import { countryLabel, type DeviceRecord } from '../../lib/device-records';
import type { InjectLastResult } from '../../use-country-lock';
import type { MultiRow } from './multi-device-table';

const EMPTY = '—';

function textOr(value: string | undefined | null): string {
  return value !== undefined && value !== null && value !== '' ? value : EMPTY;
}

export interface DeviceDataRow {
  label: string;
  value: string;
}

export interface DeviceDataInput {
  address: string;
  model?: string;
  serial?: string;
  country?: string;
  firmware?: string;
  status: string;
  inDraft: boolean;
  lastActivity?: string;
  credentialSource?: string;
}

/** Penyusun generik: satu baris berlabel per bidang, urutan tetap. Dipakai kedua turunan di bawah. */
export function deviceDataRows(input: DeviceDataInput): DeviceDataRow[] {
  return [
    { label: 'Alamat', value: textOr(input.address) },
    { label: 'Model', value: textOr(input.model) },
    { label: 'Serial', value: textOr(input.serial) },
    { label: 'Negara', value: textOr(input.country) },
    { label: 'Firmware', value: textOr(input.firmware) },
    { label: 'Status', value: textOr(input.status) },
    { label: 'Di draft', value: input.inDraft ? 'Ya' : 'Tidak' },
    { label: 'Aktivitas terakhir', value: textOr(input.lastActivity) },
    { label: 'Sumber kredensial', value: textOr(input.credentialSource) },
  ];
}

/**
 * `country` dan `credentialSource` opsional (fix item 9, putaran perbaikan review): keduanya ADA di
 * `MultiDeviceDto` (snapshot engine Multi), jadi pemanggil (`country-lock-page.tsx`) meneruskannya langsung
 * saat tersedia; masukan `MultiRow` biasa (tabel, Task 6) tidak memilikinya dan tetap "—" seperti sebelumnya.
 * Firmware, aktivitas terakhir, dan "di draft" GENUINELY tidak tersedia dari sisi Multi (tak ada bidangnya sama
 * sekali di `MultiDeviceDto`), jadi tetap selalu "—"/"Tidak".
 */
export function deviceDataFromMulti(
  d: MultiRow & { country?: string; credentialSource?: string },
): DeviceDataRow[] {
  return deviceDataRows({
    address: d.ip,
    model: d.model,
    serial: d.serial,
    country: d.country,
    status: d.status,
    inDraft: false,
    credentialSource: d.credentialsExhausted ? 'Ditolak' : d.credentialSource,
  });
}

const SINGLE_STATUS: Record<InjectLastResult['outcome'], string> = {
  success: 'Berhasil',
  failed: 'Gagal',
  cancelled: 'Dibatalkan',
};

export function deviceDataFromRecord(record: DeviceRecord, inDraft: boolean): DeviceDataRow[] {
  const { info, last } = record;
  return [
    { label: 'Interface', value: textOr(record.interface) },
    ...deviceDataRows({
      address: record.address,
      model: info?.model ?? last?.device?.model,
      serial: record.serial,
      country: countryLabel(info?.country ?? last?.device?.country ?? ''),
      firmware: record.firmware,
      status: last ? SINGLE_STATUS[last.outcome] : 'Terbaca',
      inDraft,
      lastActivity: formatStamp(new Date(record.updatedAt).toISOString()),
      credentialSource: record.credential,
    }),
  ];
}
