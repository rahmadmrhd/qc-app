// Validasi IP perangkat dan penyusunan URL penampil. Murni: memakai `URL` global, tanpa I/O.
import { isIpv4 } from '../multi/lease';

/**
 * IP yang boleh dibuka penampil: IPv4 sah dan **privat** saja (keputusan pemilik 2026-12-07): 10.0.0.0/8, 172.16.0.0/12,
 * 192.168.0.0/16, dan link-local 169.254.0.0/16. IP publik, loopback, multicast, dan cadangan ditolak, sehingga sertifikat
 * tak valid tak pernah diterima untuk host di internet bila profil bundel keliru diisi.
 */
export function isViewableDeviceIp(ip: string): boolean {
  if (!isIpv4(ip)) return false;
  const [a = -1, b = -1] = ip.split('.').map(Number);
  if (a === 10) return true;
  if (a === 172) return b >= 16 && b <= 31;
  if (a === 192) return b === 168;
  if (a === 169) return b === 254;
  return false;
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
