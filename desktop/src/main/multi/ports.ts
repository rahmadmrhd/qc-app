// Port nyata mesin Multi (`countrylock/src/multi/engine.ts`): SSH exec ke router, ping ICMP, baca info perangkat, inject lewat
// runner bersama, dan penyimpanan peristiwa. Semua kegagalan dipetakan ke bentuk port dengan pesan buatan sendiri: sandi
// (perangkat maupun router) tidak pernah masuk pesan. Port `readLeases`, `ping`, dan `readInfo` tak punya signal, jadi
// masing-masing memakai batas waktunya sendiri. Persiapan bridge router (`ensureBridgePorts`) dibuang bersama jalur paket
// lokal (bundel server, keputusan pemilik 2026-11-28) dan kembali di Fase 5.

import { randomUUID } from 'node:crypto';
import type { CredentialStore } from '@countrylock/credentials/pool';
import type { DeviceMemory, MultiPorts } from '@countrylock/multi/engine';
import { LEASE_COMMAND, parseDhcpLeases } from '@countrylock/multi/lease';
import { abortError } from '@countrylock/multi/scheduler';
import type { LoadedBundle } from '../bundle/bundle-session';
import { readDeviceInfo as realReadDeviceInfo } from '../device/info';
import { pingOnce } from '../device/ping';
import { deviceMac, type RememberedCredentials } from '../device/remembered-credentials';
import type { InjectRunner } from '../inject-runner';
import { execCommands } from '../ssh/exec';
import type { MultiEventStore } from '../store/multi-event-store';

const PING_TIMEOUT_MS = 1000;
const LEASE_TIMEOUT_MS = 4000;

export interface MultiPortsDeps {
  /** Bundel aktif (kredensial router untuk lease dibaca dari sini); melempar `BundleError` bila tak ada. */
  ensureBundle(): LoadedBundle;
  runner: InjectRunner;
  events: MultiEventStore;
  /** Dapat diganti tes (mis. diarahkan ke server SSH palsu). */
  exec?: typeof execCommands;
  ping?: typeof pingOnce;
  readDeviceInfo?: typeof realReadDeviceInfo;
  /** Detail galat internal (bisa memuat jalur lokal) hanya untuk log proses utama; tak pernah ke renderer. */
  logError?: (scope: string, error: unknown) => void;
  /** Kolam kredensial tambahan bersama jalur Tunggal (jembatan v17); tak diisi = engine memegang kolamnya sendiri. */
  credentialStore?: CredentialStore;
  /** Kredensial perangkat yang pernah berhasil, sama dengan jalur Tunggal (keputusan pemilik 2026-12-28). */
  remembered?: RememberedCredentials;
  computerArp?(ip: string): Promise<string | null>;
  deviceMemory?: DeviceMemory;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function createMultiPorts(deps: MultiPortsDeps): MultiPorts {
  const exec = deps.exec ?? execCommands;
  const ping = deps.ping ?? pingOnce;
  const readInfo = deps.readDeviceInfo ?? realReadDeviceInfo;

  type Cred = { username: string; password: string };
  const pooled = (cred: Cred): boolean =>
    deps.credentialStore
      ?.entries()
      .some((e) => e.username === cred.username && e.password === cred.password) ?? false;

  const macOf = async (ip: string) => {
    try {
      return await deviceMac(deps.ensureBundle().settings, ip, deps.computerArp);
    } catch {
      return undefined; // Tanpa bundel: cocokkan menurut alamat saja.
    }
  };

  return {
    now: () => Date.now(),
    sleep,
    newId: () => randomUUID(),
    ...(deps.logError ? { logError: deps.logError } : {}),
    ...(deps.credentialStore ? { credentialStore: deps.credentialStore } : {}),
    ...(deps.deviceMemory ? { deviceMemory: deps.deviceMemory } : {}),

    async readLeases() {
      try {
        // Semua SSH dari PC ke router (lease, host key) = `settings.router.ip` dengan kredensial `settings.router`.
        // `ipServer` mode BUKAN host SSH: hanya nilai placeholder `{ipServer}` di skrip.
        const { router } = deps.ensureBundle().settings;
        const [out = ''] = await exec(
          { host: router.ip, username: router.username, password: router.password },
          [LEASE_COMMAND],
          { timeoutMs: LEASE_TIMEOUT_MS },
        );
        return parseDhcpLeases(out);
      } catch {
        // Sengaja tanpa pesan galat: bisa memuat sandi atau alamat; engine menampilkan pesan generik.
        return null;
      }
    },

    async ping(ip) {
      try {
        return (await ping(ip, PING_TIMEOUT_MS)).ok;
      } catch {
        return false;
      }
    },

    async readInfo(ip, cred, brand) {
      const result = await readInfo(brand, {
        host: ip,
        username: cred.username,
        password: cred.password,
      });
      if (result.ok) {
        const { model, serial, country } = result.info;
        // Hanya entri kolam: sandi bawaan profil tidak ikut disimpan, sama dengan jalur Tunggal.
        if (serial !== '' && pooled(cred)) {
          const { username, password } = cred;
          const mac = await macOf(ip);
          deps.remembered?.add({ serial, host: ip, username, password, ...(mac ? { mac } : {}) });
        }
        return { ok: true, model, serial, country };
      }
      return {
        ok: false,
        error: result.error === 'PERMISSION_DENIED' ? 'PERMISSION_DENIED' : 'UNAVAILABLE',
      };
    },

    // Seperti jalur Tunggal: sandi yang diingat diuji dulu, hanya yang berhasil masuk kolam (keputusan pemilik 2026-12-28).
    async readRemembered(ip, brand, stillWanted) {
      const store = deps.credentialStore;
      if (!store || !deps.remembered) return null;
      const mac = await macOf(ip);
      for (const { username, password } of deps.remembered.forHost(ip, undefined, mac)) {
        // Sandi kosong tak diterima kolam; yang sudah di kolam baru saja ditolak.
        if (password === '' || pooled({ username, password })) continue;
        if (!stillWanted()) break;
        const result = await readInfo(brand, { host: ip, username, password });
        if (!stillWanted()) break;
        if (result.ok) {
          const credentialId = store.add({ username, password }, Date.now());
          const { model, serial, country } = result.info;
          store.report(credentialId, password, 'success', serial);
          if (serial !== '') {
            deps.remembered.add({ serial, host: ip, username, password, ...(mac ? { mac } : {}) });
          }
          return { ok: true, model, serial, country, credentialId };
        }
        if (result.error !== 'PERMISSION_DENIED') return { ok: false, error: 'UNAVAILABLE' };
      }
      return null;
    },

    async inject(req, signal, onProgress) {
      const result = await deps.runner.run(
        {
          id: req.id,
          mode: 'multi',
          brand: req.brand,
          ...(req.brandId === undefined ? {} : { brandId: req.brandId }),
          firmwareCode: req.firmwareCode,
          target: { ip: req.ip, username: req.cred.username, password: req.cred.password },
        },
        signal,
        onProgress,
      );
      return { ok: result.ok, stage: result.stage, message: result.message };
    },

    events: {
      add: (event) => deps.events.add(event),
      list: () => deps.events.list(),
      ack: (ids) => deps.events.ack(ids),
    },
  };
}
