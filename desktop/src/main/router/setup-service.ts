// Setup router jump dari keadaan pabrik (spek `2026-12-26-country-lock-router-mode-dan-setup-design.md` §4) atau kosong
// (`-router-kosong-design.md`, I/O-nya di `blank-setup.ts`). Rencananya murni (`planSetup`); di sini hanya I/O. Sandi label hanya hidup di argumen: tak disimpan, dicatat, atau dikembalikan.

import { setTimeout as delay } from 'node:timers/promises';
import {
  FACTORY_IP,
  FACTORY_USERNAME,
  fullDeviceModeName,
  planSetup,
  type RouterFacts,
  type RouterProbe,
  type RouterSetupFailure,
  type RouterSetupInspection,
  type RouterSetupResult,
  routerMajor,
  type SetupCollection,
  type SetupDeviceMode,
  type SetupGoal,
  type SetupSnapshot,
  type SetupStep,
  setupDeviceModeOf,
} from '@countrylock/router';
import { blankSetupScript } from '@countrylock/router/blank';
import { type BlankRouter, type BlankSetupDeps, findBlankRouter, restExecute } from './blank-setup';
import {
  PATH_ADDRESSES,
  PATH_BRIDGES,
  PATH_DHCP_NETWORKS,
  PATH_NAT,
  PATH_POOLS,
} from './inventory-client';
import {
  listObjects,
  PATH_DHCP_SERVERS,
  type ProbeRouterOptions,
  probeRouter,
  routerRequest,
  SAFE_INTERFACE_NAME,
} from './rest-client';

const PATHS: Record<SetupCollection, string> = {
  bridges: PATH_BRIDGES,
  addresses: PATH_ADDRESSES,
  filters: '/rest/ip/firewall/filter',
  nats: PATH_NAT,
  dhcpClients: '/rest/ip/dhcp-client',
  dhcpNetworks: PATH_DHCP_NETWORKS,
  dhcpServers: PATH_DHCP_SERVERS,
  pools: PATH_POOLS,
};
const COLLECTIONS = Object.keys(PATHS) as SetupCollection[];
const PATH_USER = '/rest/user';

/** Batas konfirmasi tombol/daya menurut RouterOS (`activation-timeout` bawaan). */
const DEVICE_MODE_WAIT_MS = 5 * 60_000;
/** RouterOS menolak permintaan device-mode sesudah tiga percobaan tanpa konfirmasi. */
const DEVICE_MODE_ATTEMPTS_MAX = 3;
const MOVE_TRIES = 20;
const MOVE_WAIT_MS = 1500;
const VERIFY_TRIES = 3;

export interface SetupServiceDeps {
  tryAcquire(): boolean;
  release(): void;
  /** Dibuka khusus tes: port HTTP, `fetch`, jeda, dan jam. */
  connection?: Pick<ProbeRouterOptions, 'port' | 'fetchImpl' | 'timeoutMs'>;
  wait?: (ms: number) => Promise<unknown>;
  now?: () => number;
  /** Jalur router tanpa konfigurasi; tanpa ini router yang diam hanya `unreachable`. */
  blank?: BlankSetupDeps;
}

export interface SetupService {
  inspect(goal: SetupGoal, password: string): Promise<RouterSetupInspection>;
  enableAdvanced(goal: SetupGoal, password: string, serial: string): Promise<RouterSetupResult>;
  run(goal: SetupGoal, password: string, serial: string): Promise<RouterSetupResult>;
  /** Untuk router yang sudah terpasang (kartu Router), dengan akun yang berlaku; `null` = tak terbaca. */
  deviceMode(options: ProbeRouterOptions): Promise<SetupDeviceMode | null>;
  requestAdvanced(options: ProbeRouterOptions): Promise<RouterSetupResult>;
}

type Failure = { ok: false; reason: RouterSetupFailure };
const failure = (reason: RouterSetupFailure): Failure => ({ ok: false, reason });
/** Kedua alamat IPv4 diam (bukan sekadar tak terbaca): hanya ini yang membuka jalur router kosong. */
const SILENT = failure('unreachable');
const isSilent = (probe: RouterProbe) => !probe.ok && probe.outcome === 'unreachable';
const NO_ANSWER: RouterProbe = { ok: false, outcome: 'unreachable' };

interface Found {
  ok: true;
  options: ProbeRouterOptions;
  facts: RouterFacts;
  serial: string;
  steps: SetupStep[];
}

export function createSetupService(deps: SetupServiceDeps): SetupService {
  const wait = deps.wait ?? delay;
  const now = deps.now ?? Date.now;
  const optionsAt = (host: string, password: string): ProbeRouterOptions => ({
    ...deps.connection,
    host,
    username: FACTORY_USERNAME,
    password,
  });
  let requested: { serial: string; at: number } | null = null;

  function pickFailure(probes: RouterProbe[]): Failure {
    const outcomes = probes.flatMap((probe) => (probe.ok ? [] : [probe.outcome]));
    if (outcomes.includes('auth-failed')) return failure('auth-failed');
    return failure(
      outcomes.some((o) => o === 'not-v7' || o === 'bad-response') ? 'not-v7' : 'unreachable',
    );
  }

  /** Hanya membaca. Alamat bundel didahulukan: di sanalah setup yang terputus dilanjutkan. */
  async function find(
    goal: SetupGoal,
    password: string,
    confirmedSerial?: string,
  ): Promise<Found | Failure> {
    const own = optionsAt(goal.ip, password);
    const factory = optionsAt(FACTORY_IP, password);
    const [atOwn, atFactory] = goal.factoryEligible
      ? await Promise.all([probeRouter(own), probeRouter(factory)])
      : [await probeRouter(own), NO_ANSWER];
    // Di luar segmen pabrik, sandi label tak pernah dikirim ke alamat pabrik; tanpa sandi cukup untuk tahu ada isinya.
    if (!goal.factoryEligible && isSilent(atOwn)) {
      if (!isSilent(await probeRouter(optionsAt(FACTORY_IP, '')))) {
        return failure('unsupported-bundle');
      }
    }
    const probe = atOwn.ok ? atOwn : atFactory;
    if (!probe.ok) {
      return isSilent(atOwn) && isSilent(atFactory) ? SILENT : pickFailure([atOwn, atFactory]);
    }
    if (!atOwn.ok && atOwn.outcome !== 'unreachable') return failure('address-in-use');
    const conflict = atFactory.ok
      ? atOwn.ok && atOwn.facts.serialNumber !== atFactory.facts.serialNumber
      : atFactory.outcome !== 'unreachable';
    if (conflict) return failure('address-in-use');
    const { facts } = probe;
    if (routerMajor(facts.version) !== 7) return failure('not-v7');
    const serial = facts.serialNumber;
    if (serial === null) return failure('not-factory');
    if (confirmedSerial !== undefined && serial !== confirmedSerial) return failure('other-router');

    const options = atOwn.ok ? own : factory;
    const lists = await Promise.all(COLLECTIONS.map((key) => listObjects(options, PATHS[key])));
    if (lists.some((list) => list === null)) return failure('unreachable');
    const snapshot = Object.fromEntries(
      COLLECTIONS.map((key, index) => [key, lists[index]]),
    ) as SetupSnapshot;
    const steps = planSetup(goal, snapshot);
    return steps === null ? failure('not-factory') : { ok: true, options, facts, serial, steps };
  }

  /** Jalur IPv4 yang ada; router kosong dicari hanya bila keduanya diam. */
  async function locate(goal: SetupGoal, password: string, serial?: string) {
    const found = await find(goal, password, serial);
    if (found !== SILENT || !deps.blank) return found;
    return findBlankRouter(deps.blank, goal, password, deps.connection, serial);
  }

  async function inspect(goal: SetupGoal, password: string): Promise<RouterSetupInspection> {
    const found = await locate(goal, password);
    if (!found.ok) {
      if (found.reason !== 'auth-failed') return found;
      const finished = await probeRouter(optionsAt(goal.ip, goal.password));
      return finished.ok ? failure('already-done') : found;
    }
    if ('blank' in found) {
      const { board, version, serial, deviceMode, via, port } = found.blank;
      return {
        ok: true,
        board,
        version,
        serial,
        deviceMode: setupDeviceModeOf(deviceMode),
        kind: 'blank',
        via,
        port,
      };
    }
    const { facts, serial } = found;
    return {
      ok: true,
      board: facts.board,
      version: facts.version,
      serial,
      deviceMode: setupDeviceModeOf(facts.deviceMode),
      kind: 'factory',
    };
  }

  async function exclusive(work: () => Promise<RouterSetupResult>): Promise<RouterSetupResult> {
    if (!deps.tryAcquire()) return failure('busy');
    try {
      return await work();
    } finally {
      deps.release();
    }
  }

  /** Satu penjaga untuk semua pengantar; `send` menjawab alasan hanya bila perintahnya pasti tak diterima. */
  async function sendAdvanced(
    { serial, version, deviceMode }: Pick<BlankRouter, 'serial' | 'version' | 'deviceMode'>,
    send: BlankRouter['execute'],
  ): Promise<RouterSetupResult> {
    if (setupDeviceModeOf(deviceMode) === 'ready') return { ok: true };
    if (requested?.serial === serial && now() - requested.at < DEVICE_MODE_WAIT_MS) {
      return failure('device-mode-pending');
    }
    if (Number(deviceMode?.['attempt-count'] ?? 0) >= DEVICE_MODE_ATTEMPTS_MAX) {
      return failure('device-mode-attempts');
    }
    // Dicatat sebelum dikirim: jawaban yang hilang tetap dihitung terkirim, karena permintaan kedua membatalkan yang
    // pertama. Dijalankan sebagai job, sebab perintahnya menunggu konfirmasi lebih lama dari batas 60 detik REST.
    requested = { serial, at: now() };
    const rejected = await send(`/system/device-mode/update mode=${fullDeviceModeName(version)}`);
    if (rejected === null) return { ok: true };
    requested = null;
    return failure(rejected);
  }

  const advancedAt = (options: ProbeRouterOptions, facts: RouterFacts) =>
    sendAdvanced(
      {
        serial: facts.serialNumber ?? options.host,
        version: facts.version,
        deviceMode: facts.deviceMode,
      },
      async (command) => ((await restExecute(options, command)) ? null : 'write-failed'),
    );

  const enableAdvanced: SetupService['enableAdvanced'] = (goal, password, serial) =>
    exclusive(async () => {
      const found = await locate(goal, password, serial);
      if (!found.ok) return found;
      if ('blank' in found) return sendAdvanced(found.blank, found.blank.execute);
      return advancedAt(found.options, found.facts);
    });

  const deviceMode: SetupService['deviceMode'] = async (options) => {
    const probe = await probeRouter(options);
    return probe.ok ? setupDeviceModeOf(probe.facts.deviceMode) : null;
  };

  const requestAdvanced: SetupService['requestAdvanced'] = (options) =>
    exclusive(async () => {
      const probe = await probeRouter(options);
      if (!probe.ok) return pickFailure([probe]);
      // Tidak ada yang dikirim, jadi operator tidak boleh disuruh mencabut daya.
      if (setupDeviceModeOf(probe.facts.deviceMode) === 'ready')
        return failure('device-mode-ready');
      return advancedAt(options, probe.facts);
    });

  /** Alamat bridge baru dapat butuh beberapa detik sampai terjangkau (ARP komputer masih basi). */
  async function moveTo(options: ProbeRouterOptions, serial: string): Promise<Failure | null> {
    for (let attempt = 0; attempt < MOVE_TRIES; attempt += 1) {
      const probe = await probeRouter(options);
      if (probe.ok) {
        return probe.facts.serialNumber === serial ? null : failure('address-in-use');
      }
      await wait(MOVE_WAIT_MS);
    }
    return failure('moved-unreachable');
  }

  async function changePassword(
    goal: SetupGoal,
    options: ProbeRouterOptions,
  ): Promise<RouterSetupResult> {
    if (options.password === goal.password) return { ok: true };
    const users = await listObjects(options, PATH_USER);
    const admin = users?.find(({ fields }) => fields.name === FACTORY_USERNAME);
    if (!admin) return failure('write-failed');
    // Jawabannya tak dipakai: sandi bisa sudah berganti walau jawaban hilang, jadi hanya login baru yang membuktikan.
    await routerRequest(options, `${PATH_USER}/${admin.id}`, 'PATCH', { password: goal.password });
    for (let attempt = 0; attempt < VERIFY_TRIES; attempt += 1) {
      const check = await probeRouter({ ...options, password: goal.password });
      if (check.ok) return { ok: true };
      if (check.outcome === 'auth-failed') break;
      await wait(MOVE_WAIT_MS);
    }
    return failure('password-unverified');
  }

  async function runBlank(
    goal: SetupGoal,
    password: string,
    router: BlankRouter,
  ): Promise<RouterSetupResult> {
    if (setupDeviceModeOf(router.deviceMode) !== 'ready') return failure('device-mode');
    const script = blankSetupScript(goal, router.port);
    if (script === null) return failure('unsupported-bundle');
    const rejected = await router.execute(script);
    if (rejected !== null) return failure(rejected);
    // Jawaban kiriman tak dibuktikan di sini: buktinya router menjawab di alamat bundel dengan nomor seri yang sama.
    const own = optionsAt(goal.ip, password);
    return (await moveTo(own, router.serial)) ?? changePassword(goal, own);
  }

  const run: SetupService['run'] = (goal, password, serial) =>
    exclusive(async () => {
      if (!SAFE_INTERFACE_NAME.test(goal.bridge)) return failure('unsupported-bundle');
      const found = await locate(goal, password, serial);
      if (!found.ok && found.reason === 'auth-failed') {
        // Sandi sudah terlanjur berganti pada percobaan sebelumnya yang jawabannya hilang.
        const finished = await probeRouter(optionsAt(goal.ip, goal.password));
        return finished.ok && finished.facts.serialNumber === serial ? { ok: true } : found;
      }
      if (!found.ok) return found;
      if ('blank' in found) return runBlank(goal, password, found.blank);
      if (setupDeviceModeOf(found.facts.deviceMode) !== 'ready') return failure('device-mode');

      const own = optionsAt(goal.ip, password);
      let { options } = found;
      for (const step of found.steps) {
        if (step.op === 'remove' && options.host !== goal.ip) {
          const moved = await moveTo(own, serial);
          if (moved) return moved;
          options = own;
        }
        const done =
          step.op === 'rename-bridge'
            ? await routerRequest(options, `${PATHS.bridges}/${step.id}`, 'PATCH', {
                name: goal.bridge,
              })
            : step.op === 'add-address'
              ? await routerRequest(options, PATHS.addresses, 'PUT', {
                  address: goal.address,
                  interface: goal.bridge,
                })
              : await routerRequest(options, `${PATHS[step.from]}/${step.id}`, 'DELETE');
        if (!done.ok) return failure('write-failed');
      }
      return changePassword(goal, own);
    });

  return { inspect, enableAdvanced, run, deviceMode, requestAdvanced };
}
