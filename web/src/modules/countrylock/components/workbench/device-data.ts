// Baris data perangkat untuk tab "Data perangkat" panel bawah (butir 60): penyusun murni, tanpa JSX. Bidang kosong
// atau tak tersedia SELALU tampil "—" (Review Focus 5), tidak pernah "undefined" atau string kosong.
//
// `deviceDataFromMulti` menerima bentuk baris tabel Multi (`DeviceMultiRow`) yang sengaja didefinisikan lokal di sini
// dengan field yang SAMA dengan `MultiRow` milik Task 6 (`workbench/multi-device-table.tsx`, dikerjakan paralel dan
// belum ada di worktree ini). Task 9 (integrasi) WAJIB mengganti impor ini dengan `MultiRow` yang asli.

import type { InjectResult } from '@countrylock/bridge-contract';
import type { DeviceInfo } from '@countrylock/device-info';
import type { InjectLastResult } from '../../use-country-lock';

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
 * Lihat catatan di atas berkas: bentuk ini SENGAJA sama dengan `MultiRow` (Task 6). Negara, firmware, aktivitas
 * terakhir, dan status "di draft" tidak tersedia dari baris tabel Multi, jadi selalu "—"/"Tidak".
 */
export interface DeviceMultiRow {
  mac: string;
  ip: string;
  model: string;
  serial: string;
  status: string;
  credentialsExhausted: boolean;
}

export function deviceDataFromMulti(d: DeviceMultiRow): DeviceDataRow[] {
  return deviceDataRows({
    address: d.ip,
    model: d.model,
    serial: d.serial,
    status: d.status,
    inDraft: false,
    credentialSource: d.credentialsExhausted ? 'Ditolak' : undefined,
  });
}

/**
 * `InjectLastResult` (`use-country-lock.ts`) belum membawa hasil baca-ulang verifikasi (`info`); Task 9 menambahnya
 * tanpa mengubah bidang lain. Diperluas lokal lewat intersection agar baris Data perangkat mode Tunggal sudah dapat
 * dibangun sekarang tanpa menyentuh hook itu (di luar Files Task 7).
 */
export type DeviceDataLast = InjectLastResult & { info?: InjectResult['info'] };

const SINGLE_STATUS: Record<InjectLastResult['outcome'], string> = {
  success: 'Berhasil',
  failed: 'Gagal',
  cancelled: 'Dibatalkan',
};

export function deviceDataFromSingle(
  info: DeviceInfo | null,
  last: DeviceDataLast | null,
  address: string,
  inDraft: boolean,
): DeviceDataRow[] {
  // Hasil baca-ulang verifikasi (bila ada) menang atas info ping terakhir; keduanya dibersihkan hook setelah sukses.
  const verified = last?.info;
  const fallback = last?.device ?? info ?? null;
  return deviceDataRows({
    address,
    model: verified?.model ?? fallback?.model,
    serial: verified?.serial ?? fallback?.serial,
    country: verified?.country ?? fallback?.country,
    status: last ? SINGLE_STATUS[last.outcome] : info ? 'Terbaca' : '',
    inDraft,
  });
}
