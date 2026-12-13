// Komposer `readAndDiff` (langkah 2, baca-selisih): menjalankan `readRouterInventory` (Task 2) dan `probeRouter`
// (fase 5a) PARALEL atas router yang sama, lalu menggabungkan hasilnya menjadi selisih (`diffRouter`, Task 1) dan
// status penanda (`markerState`). Tidak menduplikasi logika modul-modul itu -- murni pengawatan.
//
// Tie-break (Global Constraints): bila KEDUANYA gagal, inventaris menang (kembalikan `outcome` inventaris). Ini
// berlaku otomatis karena pemeriksaan `!inventory.ok` dilakukan lebih dulu, SETELAH `Promise.all` menanti keduanya
// selesai -- probe yang juga gagal tak pernah diperiksa lebih lanjut.

import {
  diffRouter,
  type MarkerState,
  markerState,
  type RouterDiff,
  type RouterInventory,
  type RouterProbeOutcome,
} from '@countrylock/router';
import type { ClProfile, ClRouterDesired, ClSettings } from '@shared/countrylock-bundle';
import type { LoadedBundle } from '../bundle/bundle-session';
import { readRouterInventory } from './inventory-client';
import { type ProbeRouterOptions, probeRouter } from './rest-client';

export interface RouterSyncOptions extends ProbeRouterOptions {
  routerHash: string;
  routerDesired: ClRouterDesired;
  nat: ClProfile['nat'][];
  network: ClSettings['network'];
}

/**
 * Opsi REST router + profil dari bundel aktif, dibangun dari `LoadedBundle` (`bundle-session.ts`) -- SATU fungsi
 * murni dipakai KEDUA jalur yang menyusun opsi ini: dialog manual (`ipc.ts`, `routerSyncOptions`) dan penulisan
 * penanda diam-diam (`service.ts`, lewat `RouterServiceDeps.routerSyncOptionsOf`, diwirekan `index.ts`) -- supaya
 * kedua jalur TAK PERNAH menyimpang diam-diam dalam cara membaca field bundel (perbaikan final putaran
 * whole-branch, C1). `profiles` ikut (bukan hanya field `RouterSyncOptions`) karena jalur silent-write juga butuh
 * `resolveActiveMode` (langkah 4, G1) persis seperti jalur manual (`ipc.ts`).
 */
export function routerSyncOptionsFromBundle(
  loaded: LoadedBundle,
): RouterSyncOptions & { profiles: ClProfile[] } {
  return {
    host: loaded.settings.router.ip,
    username: loaded.settings.router.username,
    password: loaded.settings.router.password,
    routerHash: loaded.manifest.routerHash,
    routerDesired: loaded.settings.routerDesired,
    nat: loaded.settings.profiles.map((profile) => profile.nat),
    network: loaded.settings.network,
    profiles: loaded.settings.profiles,
  };
}

/**
 * Membaca inventaris dan memeriksa router secara paralel (opsi sama persis untuk keduanya), lalu menghitung selisih
 * dan status penanda. Tidak pernah melempar (kedua fungsi sumber tidak melempar).
 */
export async function readAndDiff(
  options: RouterSyncOptions,
): Promise<
  | { ok: true; diff: RouterDiff; marker: MarkerState; inventory: RouterInventory }
  | { ok: false; outcome: RouterProbeOutcome }
> {
  const [inventory, probe] = await Promise.all([
    readRouterInventory(options),
    probeRouter(options),
  ]);
  if (!inventory.ok) return { ok: false, outcome: inventory.outcome };
  if (!probe.ok) return { ok: false, outcome: probe.outcome };
  const marker = markerState(probe.facts.marker, options.routerHash);
  const diff = diffRouter(
    { routerDesired: options.routerDesired, nat: options.nat, network: options.network },
    inventory.inventory,
  );
  return { ok: true, diff, marker, inventory: inventory.inventory };
}
