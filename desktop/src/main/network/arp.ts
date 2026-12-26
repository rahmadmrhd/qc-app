// MAC untuk satu alamat di tabel ARP Windows (`arp -a <ip>`). Keluarannya berbahasa lokal, jadi yang dicari hanya baris
// yang diawali alamat itu sendiri.

import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { isIpv4 } from '@countrylock/multi/lease';

const MAC = /^[0-9a-f]{2}(?:-[0-9a-f]{2}){5}$/i;
const NOT_A_DEVICE = /^(?:00-00-00-00-00-00|ff-ff-ff-ff-ff-ff)$/i;

export function parseArp(output: string, ip: string): string | null {
  for (const line of output.split(/\r?\n/)) {
    const [address, mac] = line.trim().split(/\s+/);
    if (address === ip && mac !== undefined && MAC.test(mac) && !NOT_A_DEVICE.test(mac)) return mac;
  }
  return null;
}

/** `null` = alamat tak ada di tabel atau tabel tak terbaca. Tidak pernah melempar. */
export function readArp(ip: string): Promise<string | null> {
  if (!isIpv4(ip)) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(
      join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'arp.exe'),
      ['-a', ip],
      { windowsHide: true, timeout: 3000, encoding: 'utf8' },
      (_error, stdout) => resolve(parseArp(stdout ?? '', ip)),
    );
  });
}
