// Komposer `readAndDiff` (langkah 2, baca-selisih): menjalankan `readRouterInventory` (Task 2) dan `probeRouter`
// (fase 5a) PARALEL atas router yang sama, lalu menggabungkan hasilnya menjadi selisih (`diffRouter`, Task 1) dan
// status penanda (`markerState`). Tidak menduplikasi logika modul-modul itu -- murni pengawatan.
//
// Tie-break (Global Constraints): bila KEDUANYA gagal, inventaris menang (kembalikan `outcome` inventaris). Ini
// berlaku otomatis karena pemeriksaan `!inventory.ok` dilakukan lebih dulu, SETELAH `Promise.all` menanti keduanya
// selesai -- probe yang juga gagal tak pernah diperiksa lebih lanjut.

import {
  type BundleRouterFile,
  diffRouter,
  type MarkerState,
  planRouterFiles,
  type RouterDiff,
  type RouterDiffOutcome,
  type RouterFilePlan,
  type RouterInventory,
  routerSyncState,
} from '@countrylock/router';
import type {
  ClManifest,
  ClProfile,
  ClRouterDesired,
  ClSettings,
} from '@shared/countrylock-bundle';
import type { LoadedBundle } from '../bundle/bundle-session';
import { readRouterInventory } from './inventory-client';
import { type ProbeRouterOptions, probeRouter } from './rest-client';

export interface RouterSyncOptions extends ProbeRouterOptions {
  routerHash: string;
  /** Berkas router di bundel (tujuan `/temp`). */
  files: BundleRouterFile[];
  routerDesired: ClRouterDesired;
  nat: ClProfile['nat'][];
  network: ClSettings['network'];
}

/** Berkas ber-peran `router` di manifest. */
export function bundleRouterFiles(manifest: ClManifest): BundleRouterFile[] {
  return manifest.files
    .filter((file) => file.role === 'router')
    .map(({ path, sha256, size }) => ({ path, sha256, size }));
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
    files: bundleRouterFiles(loaded.manifest),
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
export async function readAndDiff(options: RouterSyncOptions): Promise<
  | {
      ok: true;
      diff: RouterDiff;
      files: RouterFilePlan;
      marker: MarkerState;
      inventory: RouterInventory;
    }
  | { ok: false; outcome: RouterDiffOutcome }
> {
  const [inventory, probe] = await Promise.all([
    readRouterInventory(options),
    probeRouter(options),
  ]);
  if (!inventory.ok) return { ok: false, outcome: inventory.outcome };
  if (!probe.ok) return { ok: false, outcome: probe.outcome };
  // Daftar berkas tak terbaca bukan berarti berkasnya hilang: jangan menawarkan kiriman dari dugaan.
  if (probe.facts.files === null) return { ok: false, outcome: 'files-unreadable' };
  const marker = routerSyncState(probe.facts, options);
  const files = planRouterFiles(options.files, probe.facts.files);
  const diff = diffRouter(
    { routerDesired: options.routerDesired, nat: options.nat, network: options.network },
    inventory.inventory,
  );
  return { ok: true, diff, files, marker, inventory: inventory.inventory };
}
