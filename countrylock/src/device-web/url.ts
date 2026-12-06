// Validasi IP perangkat dan penyusunan URL penampil. Murni: memakai `URL` global, tanpa I/O.
import { isIpv4 } from '../multi/lease';

/**
 * IP yang boleh dibuka penampil: IPv4 sah, oktet pertama bukan 0, 127, atau >= 224 (loopback, multicast, dan
 * cadangan ditolak). Aturan sama dengan jalur inject di `network/apply.ts`.
 */
export function isViewableDeviceIp(ip: string): boolean {
  if (!isIpv4(ip)) return false;
  const first = Number(ip.split('.')[0]);
  return first !== 0 && first !== 127 && first < 224;
}

const DEFAULT_TEMPLATE: Record<'mikrotik' | 'ubiquiti', string> = {
  mikrotik: 'http://{ip}/',
  ubiquiti: 'https://{ip}/',
};

/**
 * Menyusun URL penampil dari templat "Alamat web" profil (`{ip}` diganti IP). Templat kosong memakai aturan per driver.
 * Hasil harus `http`/`https`, tanpa userinfo, dan `hostname`-nya persis sama dengan IP; selain itu `null`.
 */
export function deviceWebUrl(
  template: string,
  driver: 'mikrotik' | 'ubiquiti',
  ip: string,
): string | null {
  if (!isViewableDeviceIp(ip)) return null;
  const source = template.trim() === '' ? DEFAULT_TEMPLATE[driver] : template.trim();
  if (!source.includes('{ip}')) return null;
  let url: URL;
  try {
    url = new URL(source.split('{ip}').join(ip));
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.hostname !== ip) return null;
  return url.toString();
}
