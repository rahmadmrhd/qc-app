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

/**
 * Adapter membawa internet (keputusan 35) HANYA bila punya rute default yang NextHop-nya BUKAN router jump bundel: rute
 * default ke router Country Lock (yang memberi DHCP dan gateway) bukan internet. Rute default tanpa gateway yang diketahui
 * dianggap internet (konservatif), begitu pula bila router tak diketahui.
 */
/**
 * Penanda NextHop rute default yang TAK TERBACA di `NetAdapter.defaultGateways` (string kosong). Tak pernah sama dengan IP
 * router jump, jadi `carriesInternet` menganggapnya internet: konservatif, sama dengan yang dilihat skrip admin.
 */
export const UNREADABLE_GATEWAY = '';

export function carriesInternet(
  adapter: Pick<NetAdapter, 'carriesDefaultRoute' | 'defaultGateways'>,
  routerIp: string | null,
): boolean {
  if (!adapter.carriesDefaultRoute && adapter.defaultGateways.length === 0) return false;
  if (adapter.defaultGateways.length === 0) return true;
  return adapter.defaultGateways.some((gateway) => gateway !== routerIp);
}

const toChoice = (a: NetAdapter, routerIp: string | null): AdapterChoice => ({
  mac: a.mac,
  name: a.name,
  carriesInternet: carriesInternet(a, routerIp),
});

/**
 * Adapter yang dipakai: pilihan tersimpan (MAC) bila masih ada; tanpa itu, satu-satunya kandidat yang bukan pembawa rute
 * default; selain itu operator memilih dari semua kandidat.
 */
export function pickAdapter(
  snapshot: NetworkSnapshot,
  savedMac: string | null,
  routerIp: string | null,
): { adapter: NetAdapter | null; choices: AdapterChoice[]; needsChoice: boolean } {
  const candidates = wiredCandidates(snapshot);
  const choices = candidates.map((a) => toChoice(a, routerIp));
  if (candidates.length === 0) return { adapter: null, choices, needsChoice: false };

  if (savedMac !== null) {
    const key = macKey(savedMac);
    const saved = candidates.find((a) => macKey(a.mac) === key);
    if (saved) return { adapter: saved, choices, needsChoice: false };
  }

  const offInternet = candidates.filter((a) => !carriesInternet(a, routerIp));
  const [only] = offInternet;
  if (offInternet.length === 1 && only) return { adapter: only, choices, needsChoice: false };
  return { adapter: null, choices, needsChoice: true };
}
