// Menentukan URL penampil dari sasaran renderer. Renderer hanya menyebut merk atau MAC; IP dan templat selalu dari proses
// utama (bundel aktif atau snapshot Multi), dan URL dibentuk `deviceWebUrl` yang menolak templat dan IP berbahaya.

import { type DeviceWebTarget, deviceWebUrl, isViewableDeviceIp } from '@countrylock/device-web';

export interface ViewerProfile {
  brandId: string;
  driver: 'mikrotik' | 'ubiquiti';
  /** Templat "Alamat web" (memuat `{ip}`; kosong = bawaan per driver). */
  web: string;
  modes: { single: { ip: string } };
}

export interface DeviceTargetInput {
  target: DeviceWebTarget;
  /** `ClSettings.profiles` bundel aktif; `null` = tak ada bundel. */
  profiles: readonly ViewerProfile[] | null;
  /** Perangkat Multi menurut MAC (IP dari snapshot, `brandId` dari batch yang berjalan), atau `null`. */
  multiDevice(mac: string): { ip: string; brandId: string } | null;
}

/** `{ url, host }` yang boleh dibuka, atau `null` bila sasaran tak dikenal atau alamatnya tak layak. Tak pernah melempar. */
export function resolveDeviceTarget(
  input: DeviceTargetInput,
): { url: string; host: string } | null {
  if (input.profiles === null) return null;
  let brandId: string;
  let ip: string;
  if (input.target.kind === 'single') {
    brandId = input.target.brandId;
    const profile = input.profiles.find((entry) => entry.brandId === brandId);
    if (profile === undefined) return null;
    ip = profile.modes.single.ip;
  } else {
    const device = input.multiDevice(input.target.mac);
    if (device === null) return null;
    brandId = device.brandId;
    ip = device.ip;
  }
  const profile = input.profiles.find((entry) => entry.brandId === brandId);
  if (profile === undefined) return null;
  if (!isViewableDeviceIp(ip)) return null;
  const url = deviceWebUrl(profile.web, profile.driver, ip);
  if (url === null) return null;
  return { url, host: ip };
}
