// Setup router jump dari keadaan pabrik (spek `2026-12-26-country-lock-router-mode-dan-setup-design.md` §4): murni, tanpa
// I/O. Rencana selalu dihitung dari keadaan router saat itu, jadi setup yang terputus cukup dijalankan ulang.

import type { ClSettings } from '../../../shared/countrylock-bundle';
import { routerMajor } from './version';

export const FACTORY_IP = '192.168.88.1';
const FACTORY_ADDRESS = `${FACTORY_IP}/24`;
const FACTORY_SEGMENT = '192.168.88.';
export const FACTORY_USERNAME = 'admin';
const FACTORY_BRIDGE = 'bridge';

export interface SetupGoal {
  ip: string;
  /** `ip` beserta prefix, menurut bundel. */
  address: string;
  bridge: string;
  password: string;
  /** Alamat router dan komputer berada di segmen pabrik, jadi jalur router pabrik boleh dipakai. */
  factoryEligible: boolean;
}

const toNumber = (ip: string) => ip.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);

/**
 * `null` = bundel ini tak dapat dipakai menyiapkan router: akun bukan admin, komputer tidak sesubnet dengan alamat bundel,
 * atau bridge-nya bukan milik profil (portnya tak dapat dirapikan dialog mode).
 */
export function setupGoalOf(settings: ClSettings): SetupGoal | null {
  const { ip, username, password } = settings.router;
  const own = settings.routerDesired.addresses.find((entry) => entry.address.split('/')[0] === ip);
  if (!own || username !== FACTORY_USERNAME) return null;
  const { computerIp, prefixLength } = settings.network;
  const size = 2 ** (32 - prefixLength);
  const subnet = (value: string) => Math.floor(toNumber(value) / size);
  const sameSubnet = own.address === `${ip}/${prefixLength}` && subnet(ip) === subnet(computerIp);
  const inProfile = settings.profiles.some(({ modes }) =>
    [modes.single, modes.multi].some((mode) => mode.interfaceBridge === own.bridge),
  );
  if (!sameSubnet || !inProfile) return null;
  // Jalur pabrik memakai alamat pabrik dan alamat bundel sekaligus.
  const factoryEligible =
    [ip, computerIp].every((value) => value.startsWith(FACTORY_SEGMENT) && value !== FACTORY_IP) &&
    subnet(FACTORY_IP) === subnet(computerIp);
  return { ip, address: own.address, bridge: own.bridge, password, factoryEligible };
}

/** Koleksi yang dibaca dan dibersihkan; kuncinya dipakai pelaksana untuk memilih jalur REST. */
export type SetupCollection =
  | 'bridges'
  | 'addresses'
  | 'filters'
  | 'nats'
  | 'dhcpClients'
  | 'dhcpNetworks'
  | 'dhcpServers'
  | 'pools';

export type SetupSnapshot = Record<
  SetupCollection,
  { id: string; fields: Record<string, unknown> }[]
>;

export type SetupStep =
  | { op: 'rename-bridge'; id: string }
  | { op: 'add-address' }
  | { op: 'remove'; from: SetupCollection; id: string };

const isFactoryComment = (value: unknown): boolean =>
  typeof value === 'string' && /^defconf(:|$)/.test(value);

/**
 * Langkah menuju router yang siap disinkronkan (sandi diganti pelaksana sesudahnya); `null` = bukan router pabrik.
 * Satu-satunya bridge harus milik pabrik, supaya router yang sudah dipakai orang tidak ikut dibersihkan.
 */
export function planSetup(goal: SetupGoal, snapshot: SetupSnapshot): SetupStep[] | null {
  const [bridge, ...others] = snapshot.bridges;
  if (!bridge || others.length > 0) return null;
  const { name } = bridge.fields;
  const renamed = name === goal.bridge;
  if (!renamed && !(name === FACTORY_BRIDGE && isFactoryComment(bridge.fields.comment))) {
    return null;
  }
  const at = (address: string) =>
    snapshot.addresses.find(
      ({ fields }) => fields.address === address && fields.interface === name,
    );
  // Di luar syarat pabrik, alamat pabrik tak pernah menjadi dasar menulis atau dibuang.
  const factory = goal.factoryEligible ? at(FACTORY_ADDRESS) : undefined;
  const own = at(goal.address);
  // Tanpa alamat pabrik, router hanya dikenali sebagai setup yang tinggal mengganti sandi.
  if (!factory && !(renamed && own)) return null;

  const remove = (
    from: SetupCollection,
    match: (fields: Record<string, unknown>) => boolean,
  ): SetupStep[] =>
    snapshot[from]
      .filter(({ fields }) => match(fields))
      .map(({ id }) => ({ op: 'remove' as const, from, id }));
  const factoryMade = (fields: Record<string, unknown>) => isFactoryComment(fields.comment);

  return [
    ...(renamed ? [] : [{ op: 'rename-bridge' as const, id: bridge.id }]),
    ...(own ? [] : [{ op: 'add-address' as const }]),
    // Aturan drop pabrik ada di belakang; dibuang lebih dulu supaya sambungan tak pernah tinggal bersama drop saja.
    ...remove('filters', factoryMade).reverse(),
    ...remove('nats', factoryMade),
    ...remove('dhcpClients', factoryMade),
    ...remove('dhcpNetworks', factoryMade),
    // Server dan pool pabrik tidak ber-comment. Server dulu: pool yang masih dipakai ditolak RouterOS.
    ...remove('dhcpServers', (fields) => fields.name === 'defconf'),
    ...remove('pools', (fields) => fields.name === 'default-dhcp'),
    ...(factory ? [{ op: 'remove' as const, from: 'addresses' as const, id: factory.id }] : []),
  ];
}

export type SetupDeviceMode = 'ready' | 'needs-advanced' | 'unknown';

/** `enterprise` = nama lama `advanced` (sebelum RouterOS 7.17). */
export function setupDeviceModeOf(deviceMode: Record<string, string> | null): SetupDeviceMode {
  const mode = deviceMode?.mode;
  if (!mode) return 'unknown';
  return mode === 'advanced' || mode === 'enterprise' ? 'ready' : 'needs-advanced';
}

export function fullDeviceModeName(version: string): 'advanced' | 'enterprise' {
  const minor = Number(/^7\.(\d+)/.exec(version.trim())?.[1] ?? Number.NaN);
  return routerMajor(version) === 7 && minor < 17 ? 'enterprise' : 'advanced';
}

export type RouterSetupFailure =
  | 'no-bundle'
  | 'unsupported-bundle'
  | 'busy'
  | 'unreachable'
  | 'auth-failed'
  | 'not-v7'
  | 'not-factory'
  /** Setup sudah selesai sebelumnya: router menerima sandi bundel. */
  | 'already-done'
  /** Alamat router di bundel atau alamat pabrik dijawab perangkat lain. */
  | 'address-in-use'
  /** Router yang menjawab bukan yang tadi dikonfirmasi operator. */
  | 'other-router'
  | 'device-mode'
  /** Mode sudah advanced, jadi tidak ada yang dikirim; yang membatasi fitur `fetch` yang dimatikan tersendiri. */
  | 'device-mode-ready'
  /** Permintaan device-mode sebelumnya masih menunggu; mengirim lagi justru membatalkannya. */
  | 'device-mode-pending'
  | 'device-mode-attempts'
  | 'write-failed'
  /** Alamat baru tak pernah menjawab sesudah ditambahkan. */
  | 'moved-unreachable'
  | 'password-unverified'
  /** Router yang tak terjangkau lewat IPv4 ternyata punya konfigurasi, jadi tidak diubah. */
  | 'not-blank'
  | 'many-blank'
  /** Adapter Ethernet QC belum siap dipakai menghubungi router tanpa IPv4. */
  | 'no-adapter'
  | 'mactelnet-failed';

export type RouterSetupInspection =
  | {
      ok: true;
      board: string;
      version: string;
      serial: string;
      deviceMode: SetupDeviceMode;
      /** `blank` = router tanpa konfigurasi, dicapai lewat `via`. */
      kind: 'factory' | 'blank';
      via?: 'ipv6' | 'mactelnet';
      /** Port router tempat komputer tersambung (router kosong). */
      port?: string;
    }
  | { ok: false; reason: RouterSetupFailure };

export type RouterSetupResult = { ok: true } | { ok: false; reason: RouterSetupFailure };
