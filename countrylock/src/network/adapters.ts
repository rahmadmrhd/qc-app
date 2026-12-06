// Pemilihan adapter Ethernet QC dan perbandingan segmen. Murni, tanpa I/O.

import { isIpv4 } from '../multi/lease';
import type { AdapterChoice, NetAdapter, NetworkSnapshot } from './types';

function ipToInt(ip: string): number {
  const [a = 0, b = 0, c = 0, d = 0] = ip.split('.').map(Number);
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

/** Dua alamat berada di segmen yang sama bila bagian jaringan (sepanjang `prefixLength` bit) sama. Masukan tak sah = false. */
export function sameSegment(a: string, b: string, prefixLength: number): boolean {
  if (!isIpv4(a) || !isIpv4(b)) return false;
  if (!Number.isInteger(prefixLength) || prefixLength < 1 || prefixLength > 32) return false;
  const mask = prefixLength === 32 ? 0xffffffff : ~(0xffffffff >>> prefixLength) >>> 0;
  return (ipToInt(a) & mask) >>> 0 === (ipToInt(b) & mask) >>> 0;
}

/** MAC dibandingkan tanpa pemisah dan tanpa beda huruf. */
export function macKey(mac: string): string {
  return mac.replace(/[:\-.]/g, '').toUpperCase();
}

/** Kandidat adapter QC: fisik dan berkabel. Wi-Fi dan adapter virtual tidak pernah kandidat. */
export function wiredCandidates(snapshot: NetworkSnapshot): NetAdapter[] {
  return snapshot.adapters.filter((a) => a.hardware && a.wired);
}

const toChoice = (a: NetAdapter): AdapterChoice => ({
  mac: a.mac,
  name: a.name,
  carriesInternet: a.carriesDefaultRoute,
});

/**
 * Adapter yang dipakai: pilihan tersimpan (MAC) bila masih ada; tanpa itu, satu-satunya kandidat yang bukan pembawa rute
 * default; selain itu operator memilih dari semua kandidat.
 */
export function pickAdapter(
  snapshot: NetworkSnapshot,
  savedMac: string | null,
): { adapter: NetAdapter | null; choices: AdapterChoice[]; needsChoice: boolean } {
  const candidates = wiredCandidates(snapshot);
  const choices = candidates.map(toChoice);
  if (candidates.length === 0) return { adapter: null, choices, needsChoice: false };

  if (savedMac !== null) {
    const key = macKey(savedMac);
    const saved = candidates.find((a) => macKey(a.mac) === key);
    if (saved) return { adapter: saved, choices, needsChoice: false };
  }

  const offInternet = candidates.filter((a) => !a.carriesDefaultRoute);
  const [only] = offInternet;
  if (offInternet.length === 1 && only) return { adapter: only, choices, needsChoice: false };
  return { adapter: null, choices, needsChoice: true };
}
