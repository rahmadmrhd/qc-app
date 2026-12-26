// Jalur router kosong (spek `2026-12-26-country-lock-router-kosong-design.md` §5): temukan lewat MNDP, baca faktanya lewat
// REST di IPv6 link-local atau MAC-Telnet, dan kirim script lewat pengantar yang sama. Tak ada yang ditulis di sini selain
// lewat `execute`, dan itu hanya ada bila router terbukti kosong. Sandi label tak disimpan, dicatat, atau dikembalikan.

import {
  FACTORY_USERNAME,
  type RouterSetupFailure,
  routerMajor,
  type SetupGoal,
} from '@countrylock/router';
import {
  type BlankFacts,
  type BlankObject,
  blankFactsCommand,
  isBlank,
  parseBlankFacts,
  terminalExecute,
} from '@countrylock/router/blank';
import { type BlankCandidate, sanitizeMndpText } from '@countrylock/router/mndp';
import {
  PATH_ADDRESSES,
  PATH_BRIDGES,
  PATH_DHCP_NETWORKS,
  PATH_NAT,
  PATH_POOLS,
} from './inventory-client';
import type { runMacTelnet } from './mactelnet-client';
import {
  PATH_DHCP_SERVERS,
  PATH_SCRIPT,
  type ProbeRouterOptions,
  probeRouter,
  routerRequest,
  SAFE_INTERFACE_NAME,
} from './rest-client';

export interface BlankSetupDeps {
  /** Adapter Ethernet QC yang tersambung; `null` = belum siap. */
  adapter(): { mac: string; index: number; ip: string } | null;
  discover(bindAddress: string, routerIp: string): Promise<BlankCandidate[]>;
  macTelnet: typeof runMacTelnet;
}

export interface BlankRouter {
  via: 'ipv6' | 'mactelnet';
  /** Port router tempat komputer tersambung. */
  port: string;
  board: string;
  version: string;
  serial: string;
  deviceMode: Record<string, string> | null;
  /** Menjalankan perintah sebagai job di router; `false` = pasti tidak diterima (jawaban hilang dihitung terkirim). */
  execute(script: string): Promise<boolean>;
}

type Failure = { ok: false; reason: RouterSetupFailure };
const failure = (reason: RouterSetupFailure): Failure => ({ ok: false, reason });

export async function restExecute(options: ProbeRouterOptions, script: string): Promise<boolean> {
  const sent = await routerRequest(options, '/rest/execute', 'POST', { script });
  return sent.ok || sent.outcome !== 'bad-response';
}

/** Padanan REST dari perintah `find` di `blankFactsCommand`. */
const PATHS: Record<BlankObject, string> = {
  bridge: PATH_BRIDGES,
  vlan: '/rest/interface/vlan',
  address: PATH_ADDRESSES,
  route: '/rest/ip/route',
  dhcpServer: PATH_DHCP_SERVERS,
  dhcpClient: '/rest/ip/dhcp-client',
  dhcpNetwork: PATH_DHCP_NETWORKS,
  pool: PATH_POOLS,
  filter: '/rest/ip/firewall/filter',
  nat: PATH_NAT,
  pppSecret: '/rest/ppp/secret',
  script: PATH_SCRIPT,
  scheduler: '/rest/system/scheduler',
  user: '/rest/user',
};
const OBJECTS = Object.keys(PATHS) as BlankObject[];

type Entry = Record<string, unknown>;

/** Panjang daftar mentah (`.id` tak sah tetap dihitung), tanpa entri dinamis; `null` = ada daftar tak terbaca. */
async function readLists(
  options: ProbeRouterOptions,
): Promise<Record<BlankObject, Entry[]> | null> {
  const lists = await Promise.all(
    OBJECTS.map(async (key) => {
      const result = await routerRequest(options, PATHS[key]);
      if (!result.ok || result.status !== 200 || !Array.isArray(result.json)) return null;
      return (result.json as unknown[])
        .map((entry) => (typeof entry === 'object' && entry !== null ? entry : {}) as Entry)
        .filter((entry) => entry.dynamic !== true && entry.dynamic !== 'true');
    }),
  );
  if (lists.some((list) => list === null)) return null;
  return Object.fromEntries(OBJECTS.map((key, i) => [key, lists[i]])) as Record<
    BlankObject,
    Entry[]
  >;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

type Read = { ok: true; facts: BlankFacts } | Failure;

/** `null` = REST tak terjangkau, jadi MAC-Telnet yang dicoba. */
async function readRest(options: ProbeRouterOptions): Promise<Read | null> {
  const probe = await probeRouter(options);
  if (!probe.ok) {
    if (probe.outcome === 'unreachable') return null;
    if (probe.outcome === 'auth-failed') return failure('auth-failed');
    return failure(
      probe.outcome === 'not-v7' || probe.outcome === 'bad-response' ? 'not-v7' : 'unreachable',
    );
  }
  const { version, board, serialNumber, deviceMode } = probe.facts;
  if (routerMajor(version) !== 7) return failure('not-v7');
  const lists = await readLists(options);
  if (lists === null) return failure('unreachable');
  const [address] = lists.address;
  return {
    ok: true,
    facts: {
      version,
      board,
      serial: serialNumber ?? '',
      deviceMode,
      counts: Object.fromEntries(OBJECTS.map((key) => [key, lists[key].length])) as Record<
        BlankObject,
        number
      >,
      bridgeName: text(lists.bridge[0]?.name),
      address: address
        ? { address: text(address.address) ?? '', interface: text(address.interface) ?? '' }
        : null,
      userName: text(lists.user[0]?.name),
    },
  };
}

export async function findBlankRouter(
  deps: BlankSetupDeps,
  goal: SetupGoal,
  password: string,
  connection: Pick<ProbeRouterOptions, 'port' | 'fetchImpl' | 'timeoutMs'> | undefined,
  confirmedSerial?: string,
): Promise<{ ok: true; blank: BlankRouter } | Failure> {
  const adapter = deps.adapter();
  if (!adapter) return failure('no-adapter');
  const [candidate, ...others] = await deps.discover(adapter.ip, goal.ip);
  if (!candidate) return failure('unreachable');
  if (others.length > 0) return failure('many-blank');
  const { port, ipv6, mac } = candidate;
  // Diperiksa sebelum sandi dikirim: tanpa nama port yang aman, script tak dapat disusun.
  if (port === null || !SAFE_INTERFACE_NAME.test(port)) return failure('not-blank');

  const macTelnet = (command: string, expect?: (output: string) => boolean) =>
    deps.macTelnet({
      bindAddress: adapter.ip,
      srcMac: adapter.mac,
      dstMac: mac,
      user: FACTORY_USERNAME,
      password,
      command,
      expect,
    });
  const rest: ProbeRouterOptions | null = ipv6
    ? { ...connection, host: `${ipv6}%${adapter.index}`, username: FACTORY_USERNAME, password }
    : null;

  let via: BlankRouter['via'] = 'ipv6';
  let read = rest ? await readRest(rest) : null;
  if (read === null) {
    via = 'mactelnet';
    const answer = await macTelnet(blankFactsCommand(), (out) => parseBlankFacts(out) !== null);
    if (!answer.ok) {
      return failure(answer.outcome === 'auth-failed' ? 'auth-failed' : 'mactelnet-failed');
    }
    const facts = parseBlankFacts(answer.output);
    read = facts ? { ok: true, facts } : failure('mactelnet-failed');
  }
  if (!read.ok) return read;

  const { facts } = read;
  if (routerMajor(facts.version) !== 7) return failure('not-v7');
  if (confirmedSerial !== undefined && facts.serial !== confirmedSerial) {
    return failure('other-router');
  }
  // Nomor seri ditampilkan dan dibandingkan apa adanya, jadi yang memuat karakter tersembunyi ditolak, bukan dibersihkan.
  if (sanitizeMndpText(facts.serial) !== facts.serial || !isBlank(facts, goal)) {
    return failure('not-blank');
  }

  return {
    ok: true,
    blank: {
      via,
      port,
      board: sanitizeMndpText(facts.board),
      version: sanitizeMndpText(facts.version),
      serial: facts.serial,
      deviceMode: facts.deviceMode,
      execute: async (script) => {
        if (via === 'ipv6' && rest) return restExecute(rest, script);
        const sent = await macTelnet(terminalExecute(script));
        return sent.ok || sent.outcome !== 'auth-failed';
      },
    },
  };
}
