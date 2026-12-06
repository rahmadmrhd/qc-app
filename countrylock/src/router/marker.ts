// Penanda `qc-state` di router: penguraian isi objek skrip dan perbandingannya dengan bundel.

import type { MarkerState, RouterFacts, RouterMarker } from './types';

/** Nama objek skrip di router yang menyimpan penanda bundel. */
export const MARKER_SCRIPT_NAME = 'qc-state';

const HASH_PATTERN = /^[0-9a-f]{64}$/;
const ISO_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** Menguraikan teks `source` penanda. Tak sah = `null`; bidang ekstra diabaikan. */
export function parseMarker(source: string): RouterMarker | null {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const record = data as Record<string, unknown>;
  const { v, bundle, routerHash, mode, at } = record;
  if (v !== 1) return null;
  if (typeof bundle !== 'number' || !Number.isSafeInteger(bundle) || bundle < 0) return null;
  if (typeof routerHash !== 'string' || !HASH_PATTERN.test(routerHash)) return null;
  if (typeof mode !== 'string' || mode.length > 32) return null;
  if (typeof at !== 'string' || !ISO_UTC_PATTERN.test(at) || Number.isNaN(Date.parse(at)))
    return null;
  return { v: 1, bundle, routerHash, mode, at };
}

/** Membandingkan penanda di router dengan hash router bundel aktif. */
export function markerState(marker: RouterFacts['marker'], bundleRouterHash: string): MarkerState {
  if (!marker.readable) return 'unreadable';
  if (marker.source === null) return 'none';
  const parsed = parseMarker(marker.source);
  if (parsed === null) return 'unreadable';
  return parsed.routerHash === bundleRouterHash ? 'in-sync' : 'out-of-sync';
}
