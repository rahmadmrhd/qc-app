/** Pembangun `settings.json` Country Lock untuk tes: skema 2 (profil per Merk) dan skema 1 (era Fase 1). */
import type { Env } from '@server/core/env';
import { newId } from '@server/core/id';
import { sha256Hex } from '@server/modules/countrylock/hash';
import { insertFileStmt, insertRevisionStmt } from '@server/modules/countrylock/repo';
import type { ClMode, ClSettings } from '@shared/countrylock-bundle';

interface RouterOptions {
  routerPassword?: string;
  routerIp?: string;
}

const mode = (ip: string): ClMode => ({
  ip,
  ipServer: '10.0.0.1',
  connectVia: 'Target',
  interfaceBridge: 'bridge1',
});

const modes = () => ({ single: mode('192.168.1.20'), multi: mode('') });

function routerNetwork(options: RouterOptions) {
  return {
    router: {
      ip: options.routerIp ?? '10.0.0.1',
      username: 'admin',
      password: options.routerPassword ?? 'rahasia',
      interfaceBridge: 'bridge1',
    },
    network: { computerIp: '10.0.0.5', prefixLength: 24 },
  };
}

export interface TestProfile {
  brandId: string;
  driver?: 'mikrotik' | 'ubiquiti';
}

/**
 * Objek `settings.json` skema 2; driver bawaan: `mikrotik`. Tipe kembalian SAMA dengan `ClSettings` kecuali
 * `schema` (di sini `2`, dipertahankan apa adanya untuk menguji jalur baca mundur skema 2 -> 3), supaya typecheck
 * -- bukan baru ketahuan saat tes integrasi jalan -- menangkap bila field baru (`routerDesired`/`nat`) belum diisi.
 *
 * `routerDesired` SELF-CONSISTENT terhadap pemeriksaan `validateDraft` (langkah 1 Task 2, `shared/countrylock-bundle.ts`):
 * satu bridge ("bridge1", sama dengan `router.interfaceBridge`, BUKAN salah satu `DISCARD_NAMES`) dan satu address
 * yang alamatnya SAMA dengan `router.ip` (mengikuti `options.routerIp` bila diisi) di bridge itu -- supaya
 * `ROUTER_IP_NOT_IN_ADDRESSES`, `ROUTER_DESIRED_BRIDGE_UNKNOWN`, dan `ROUTER_DESIRED_DISCARDED_NAME` tidak ikut
 * terpicu pada tes yang memakai fixture ini. Tanpa `dhcpServers`/`dhcpNetworks` (fixture ini belum memakainya) dan
 * tanpa `nat` terisi di lebih dari satu profil (semua `null`), jadi `NAT_DST_ADDRESS_DUPLICATE` juga tak berlaku.
 */
export function settingsV2(
  profiles: readonly TestProfile[],
  options: RouterOptions = {},
): Omit<ClSettings, 'schema'> & { schema: 2 } {
  const { router, network } = routerNetwork(options);
  return {
    schema: 2,
    router,
    network,
    routerDesired: {
      bridges: [{ name: 'bridge1' }],
      addresses: [{ address: `${router.ip}/24`, bridge: 'bridge1' }],
      dhcpServers: [],
      dhcpNetworks: [],
    },
    profiles: profiles.map((profile) => ({
      brandId: profile.brandId,
      driver: profile.driver ?? 'mikrotik',
      username: 'admin',
      password: '',
      web: 'http://{ip}',
      modes: modes(),
      nat: { srcNat: null, dstNat: null },
    })),
  };
}

export const settingsV2Json = (
  profiles: readonly TestProfile[],
  options: RouterOptions = {},
): string => JSON.stringify(settingsV2(profiles, options));

/** Objek `settings.json` skema 1: dua driver tetap (`brands.mikrotik` dan `brands.ubiquiti`). */
export function settingsV1(options: RouterOptions = {}): Record<string, unknown> {
  const brand = (label: string) => ({
    label,
    username: 'admin',
    password: '',
    web: 'http://{ip}',
    modes: modes(),
  });
  return {
    schema: 1,
    ...routerNetwork(options),
    brands: { mikrotik: brand('Mikrotik'), ubiquiti: brand('Ubiquiti') },
  };
}

export const settingsV1Json = (options: RouterOptions = {}): string =>
  JSON.stringify(settingsV1(options));

/**
 * Menaruh `settings.json` APA ADANYA sebagai revisi 1 (melewati aturan simpan, jadi dapat memuat skema 1 yang kini
 * ditolak `saveClFile`); meniru data era Fase 1 yang sudah ada di basis data.
 */
export async function seedRawSettingsFile(env: Pick<Env, 'DB'>, text: string): Promise<void> {
  const now = '2026-11-28T00:00:00.000Z';
  const id = newId();
  const bytes = new TextEncoder().encode(text);
  await env.DB.batch([
    insertFileStmt(env.DB, {
      id,
      path: 'settings.json',
      role: 'settings',
      kind: 'text',
      headRev: 1,
      removedAt: '',
      createdAt: now,
      updatedAt: now,
    }),
    insertRevisionStmt(env.DB, {
      id: newId(),
      fileId: id,
      seq: 1,
      sha256: await sha256Hex(text),
      size: bytes.length,
      textBody: text,
      message: 'Fase 1',
      author: 'admin@gmail.com',
      createdAt: now,
    }),
  ]);
}
