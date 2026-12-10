// Pembangun bundel Country Lock palsu untuk tes desktop (menggantikan "folder paket" lama): menulis blob (sha256 dihitung)
// dan manifest ke `BundleStore`, TANPA menulis `state.json` (tes memutuskan nomor aktif lewat `activateBundle` atau
// `store.writeState`). Bawaan: dua skrip dari `countrylock/fixtures/country-lock2` dan `settings.json` skema 2 dengan dua
// profil (satu `mikrotik`, satu `ubiquiti`).

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClManifest, ClSettings } from '@shared/countrylock-bundle';
import type { BundleStore } from '../src/main/bundle/bundle-store';

const FIXTURE = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../countrylock/fixtures/country-lock2',
);

export const MIKROTIK_BRAND_ID = 'brand-mikrotik-test';
export const UBIQUITI_BRAND_ID = 'brand-ubiquiti-test';
export const MIKROTIK_SCRIPT_PATH = 'MIKROTIK/mikrotik-ac.txt';
export const UBIQUITI_SCRIPT_PATH = 'UBIQUITI/WA.txt';

export interface MakeBundleOptions {
  number?: number;
  /** Jalur manifest -> isi teks; bila diberikan menggantikan dua skrip bawaan. */
  scripts?: Record<string, string>;
  settings?: Partial<ClSettings>;
  /** Isi mentah `settings.json` (menggantikan `settings`), mis. untuk menguji dokumen rusak. */
  settingsText?: string;
  /** Jalur manifest -> byte berkas router. */
  routerFiles?: Record<string, Uint8Array>;
  firmwares?: ClManifest['firmwares'];
  minApp?: string;
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function fixtureText(relative: string): string {
  return readFileSync(resolve(FIXTURE, relative), 'utf8');
}

export function defaultSettings(): ClSettings {
  const mode = (ip: string, connectVia: 'Server' | 'Target', ipServer = '192.168.88.2') => ({
    ip,
    ipServer,
    connectVia,
    interfaceBridge: 'BridgeAll',
  });
  return {
    schema: 3,
    router: {
      ip: '192.168.88.2',
      username: 'admin',
      password: 'router-secret',
      interfaceBridge: 'BridgeAll',
    },
    routerDesired: { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] },
    network: { computerIp: '192.168.88.10', prefixLength: 24 },
    profiles: [
      {
        brandId: MIKROTIK_BRAND_ID,
        driver: 'mikrotik',
        username: 'admin',
        password: '',
        web: 'http://{ip}/webfig/',
        modes: { single: mode('192.168.88.1', 'Server'), multi: mode('', 'Server') },
        nat: { srcNat: null, dstNat: null },
      },
      {
        brandId: UBIQUITI_BRAND_ID,
        driver: 'ubiquiti',
        username: 'ubnt',
        password: 'ubnt',
        web: 'https://{ip}/',
        modes: {
          single: mode('192.168.1.20', 'Target', '192.168.1.1'),
          multi: mode('', 'Target', '192.168.1.1'),
        },
        nat: { srcNat: null, dstNat: null },
      },
    ],
  };
}

export function makeBundle(store: BundleStore, options: MakeBundleOptions = {}): ClManifest {
  const number = options.number ?? 1;
  const scripts: Record<string, string> = options.scripts ?? {
    [MIKROTIK_SCRIPT_PATH]: fixtureText('MIKROTIK/mikrotik-ac.txt'),
    [UBIQUITI_SCRIPT_PATH]: fixtureText('UBIQUITI/WA.txt'),
  };
  const settingsText =
    options.settingsText ?? JSON.stringify({ ...defaultSettings(), ...options.settings });

  const entries: { path: string; role: ClManifest['files'][number]['role']; bytes: Uint8Array }[] =
    [
      { path: 'settings.json', role: 'settings', bytes: new TextEncoder().encode(settingsText) },
      ...Object.entries(scripts).map(([path, text]) => ({
        path,
        role: 'script' as const,
        bytes: new TextEncoder().encode(text),
      })),
      ...Object.entries(options.routerFiles ?? {}).map(([path, bytes]) => ({
        path,
        role: 'router' as const,
        bytes,
      })),
    ];

  for (const entry of entries) {
    const hash = sha256(entry.bytes);
    writeFileSync(store.partPath(hash), entry.bytes);
    store.commitPart(hash, entry.bytes.length);
  }

  const files = entries.map((entry) => ({
    path: entry.path,
    role: entry.role,
    sha256: sha256(entry.bytes),
    size: entry.bytes.length,
  }));
  const firmwares: ClManifest['firmwares'] =
    options.firmwares ??
    [
      { brandId: MIKROTIK_BRAND_ID, code: 'AC', label: 'AC', scriptPath: MIKROTIK_SCRIPT_PATH },
      {
        brandId: UBIQUITI_BRAND_ID,
        code: 'WA',
        label: 'WA Firmware',
        scriptPath: UBIQUITI_SCRIPT_PATH,
      },
    ].filter((firmware) => firmware.scriptPath in scripts);
  const manifest: ClManifest = {
    schema: 2,
    minApp: options.minApp ?? '0.0.0',
    number,
    computerHash: sha256(
      new TextEncoder().encode(`computer:${number}:${files.map((f) => f.sha256).join()}`),
    ),
    routerHash: sha256(new TextEncoder().encode(`router:${number}`)),
    files,
    firmwares,
  };
  store.writeManifest(manifest);
  return manifest;
}

/** Menjadikan bundel bernomor `number` sebagai aktif (state lain dipertahankan). */
export function activateBundle(store: BundleStore, number: number): void {
  store.writeState({ ...store.readState(), active: number });
}
