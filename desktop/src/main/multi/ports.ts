// Port nyata mesin Multi (`countrylock/src/multi/engine.ts`): SSH exec ke router, ping ICMP, baca info perangkat, inject lewat
// runner bersama, dan penyimpanan peristiwa. Semua kegagalan dipetakan ke bentuk port dengan pesan buatan sendiri: sandi
// (perangkat maupun router) tidak pernah masuk pesan. Port `readLeases`, `ping`, dan `readInfo` tak punya signal, jadi
// masing-masing memakai batas waktunya sendiri. Persiapan bridge router (`ensureBridgePorts`) dibuang bersama jalur paket
// lokal (bundel server, keputusan pemilik 2026-11-28) dan kembali di Fase 5.

import { randomUUID } from 'node:crypto';
import type { CredentialStore } from '@countrylock/credentials/pool';
import type { MultiPorts } from '@countrylock/multi/engine';
import { LEASE_COMMAND, parseDhcpLeases } from '@countrylock/multi/lease';
import { abortError } from '@countrylock/multi/scheduler';
import type { LoadedBundle } from '../bundle/bundle-session';
import { readDeviceInfo as realReadDeviceInfo } from '../device/info';
import { pingOnce } from '../device/ping';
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

  return {
    now: () => Date.now(),
    sleep,
    newId: () => randomUUID(),
    ...(deps.logError ? { logError: deps.logError } : {}),
    ...(deps.credentialStore ? { credentialStore: deps.credentialStore } : {}),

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
        return { ok: true, model, serial, country };
      }
      return {
        ok: false,
        error: result.error === 'PERMISSION_DENIED' ? 'PERMISSION_DENIED' : 'UNAVAILABLE',
      };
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
