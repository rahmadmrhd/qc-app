// Router jump kosong (spek `2026-12-26-country-lock-router-kosong-design.md` §5.3-§5.4): syarat, script pemberi akses, dan
// pembacaan lewat terminal. Murni, tanpa I/O.

import { FACTORY_USERNAME, type SetupGoal } from './setup-plan';
import { routerMajor } from './version';

/** Objek yang dihitung beserta perintah `find`-nya; urutannya = urutan bidang di baris `QC|`. */
const FIND = {
  bridge: '/interface bridge find',
  vlan: '/interface vlan find',
  address: '/ip address find where !dynamic',
  route: '/ip route find where static',
  dhcpServer: '/ip dhcp-server find',
  dhcpClient: '/ip dhcp-client find',
  dhcpNetwork: '/ip dhcp-server network find',
  pool: '/ip pool find',
  filter: '/ip firewall filter find where !dynamic',
  nat: '/ip firewall nat find where !dynamic',
  pppSecret: '/ppp secret find',
  script: '/system script find',
  scheduler: '/system scheduler find',
  user: '/user find',
};

export type BlankObject = keyof typeof FIND;
const OBJECTS = Object.keys(FIND) as BlankObject[];

export interface BlankFacts {
  version: string;
  board: string;
  serial: string;
  deviceMode: Record<string, string> | null;
  /** Objek non-dinamis. */
  counts: Record<BlankObject, number>;
  /** Nama bridge pertama. */
  bridgeName: string | null;
  /** Alamat IPv4 pertama. */
  address: { address: string; interface: string } | null;
  /** User pertama. */
  userName: string | null;
}

/** Tanpa konfigurasi apa pun, atau hanya sisa setup sendiri (bridge bundel, paling banyak dengan alamat router). */
export function isBlank(facts: BlankFacts, goal: SetupGoal): boolean {
  const { counts, bridgeName, address, userName } = facts;
  if (routerMajor(facts.version) !== 7 || facts.serial === '') return false;
  if (counts.user !== 1 || userName !== FACTORY_USERNAME) return false;
  const rest = OBJECTS.filter((key) => !['bridge', 'address', 'user'].includes(key));
  if (rest.some((key) => counts[key] !== 0)) return false;
  if (counts.bridge === 0) return counts.address === 0;
  if (counts.bridge !== 1 || bridgeName !== goal.bridge) return false;
  if (counts.address === 0) return true;
  return (
    counts.address === 1 && address?.address === goal.address && address.interface === goal.bridge
  );
}

/** Sama dengan `SAFE_INTERFACE_NAME` di `desktop/src/main/router/rest-client.ts` (tak dapat diimpor dari sini). */
const SAFE_NAME = /^[a-zA-Z0-9-]{1,32}$/;

const isCidr = (value: string): boolean => {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(value);
  if (!match) return false;
  const numbers = match.slice(1).map(Number);
  const prefix = numbers.pop() ?? 33;
  return numbers.every((octet) => octet <= 255) && prefix <= 32;
};

const addIfMissing = (menu: string, where: string, add: string): string =>
  `:if ([:len [${menu} find where ${where}]] = 0) do={${add}}`;

/**
 * Satu baris yang aman diulang: bridge, alamat, lalu semua port; port komputer paling akhir karena sesudahnya sambungan
 * pembawa dapat terputus. `null` = nama atau alamat tak aman disisipkan.
 */
export function blankSetupScript(goal: SetupGoal, computerPort: string): string | null {
  const { bridge, address } = goal;
  if (!SAFE_NAME.test(bridge) || !SAFE_NAME.test(computerPort) || !isCidr(address)) return null;
  const addPort = (port: string) =>
    `/interface bridge port add bridge="${bridge}" interface=${port}`;
  const port = '/interface bridge port';
  return [
    addIfMissing('/interface bridge', `name="${bridge}"`, `/interface bridge add name="${bridge}"`),
    addIfMissing(
      '/ip address',
      `address="${address}"`,
      `/ip address add address="${address}" interface="${bridge}"`,
    ),
    // Variabelnya tak boleh bernama properti (`interface`), kalau tidak `where` membandingkan properti dengan dirinya.
    `:foreach i in=[/interface ethernet find where name!="${computerPort}"] do={:local qcPort [/interface ethernet get $i name]; ${addIfMissing(port, 'interface=$qcPort', `:do {${addPort('$qcPort')}} on-error={}`)}}`,
    addIfMissing(port, `interface="${computerPort}"`, addPort(`"${computerPort}"`)),
  ].join('; ');
}

const PREFIX = ['QC', '|'];
const SUFFIX = '|END';

/** `get` yang boleh gagal (mis. daftar kosong) menyisakan teks kosong. */
const read = (variable: string, command: string): string =>
  `:local ${variable} ""; :do {:set ${variable} [${command}]} on-error={}`;

/** Perintah satu baris yang mencetak fakta router. Awalannya disusun di router, jadi gema terminal tak ikut terurai. */
export function blankFactsCommand(): string {
  const variables = ['qcSerial', 'qcMode', 'qcTries', 'qcBridge', 'qcAddr', 'qcIface', 'qcUser'];
  const [serial, mode, tries, bridge, addr, iface, user] = variables.map((name) => `$${name}`);
  const first = (menu: string) => `[:pick [${menu}] 0]`;
  const fields = [
    '[/system resource get version]',
    '[/system resource get board-name]',
    serial,
    mode,
    tries,
    ...OBJECTS.map((key) => `[:len [${FIND[key]}]]`),
    bridge,
    addr,
    iface,
    user,
  ];
  // `{ }` membuat `:local` hidup sampai `:put` di prompt terminal.
  return `{${[
    read('qcSerial', '/system routerboard get serial-number'),
    read('qcMode', '/system device-mode get mode'),
    read('qcTries', '/system device-mode get attempt-count'),
    read('qcBridge', `/interface bridge get ${first(FIND.bridge)} name`),
    read('qcAddr', `/ip address get ${first(FIND.address)} address`),
    read('qcIface', `/ip address get ${first(FIND.address)} interface`),
    read('qcUser', `/user get ${first(FIND.user)} name`),
    `:put ("${PREFIX[0]}" . "${PREFIX[1]}" . ${fields.join(' . "|" . ')} . "${SUFFIX}")`,
  ].join('; ')}}`;
}

/** `null` = tak ada baris hasil yang utuh. Bidang dibiarkan mentah, supaya yang aneh tertolak oleh pemeriksa. */
export function parseBlankFacts(output: string): BlankFacts | null {
  const prefix = PREFIX.join('');
  const line = output
    .split(/[\r\n]+/)
    .find((entry) => entry.startsWith(prefix) && entry.endsWith(SUFFIX));
  if (!line) return null;
  const fields = line.slice(prefix.length, -SUFFIX.length).split('|');
  if (fields.length !== OBJECTS.length + 9) return null;
  const [version = '', board = '', serial = '', mode, tries] = fields;
  const numbers = fields.slice(5, 5 + OBJECTS.length);
  if (!numbers.every((value) => /^\d+$/.test(value))) return null;
  const [bridgeName, address, iface, userName] = fields.slice(5 + OBJECTS.length);
  return {
    version,
    board,
    serial,
    deviceMode: mode ? { mode, ...(tries ? { 'attempt-count': tries } : {}) } : null,
    counts: Object.fromEntries(OBJECTS.map((key, i) => [key, Number(numbers[i])])) as Record<
      BlankObject,
      number
    >,
    bridgeName: bridgeName || null,
    address: address ? { address, interface: iface ?? '' } : null,
    userName: userName || null,
  };
}

const ESCAPES: Record<string, string> = {
  '\\': '\\\\',
  '"': '\\"',
  $: '\\$',
  '\r': '',
  '\n': '\\n',
};

/** Menjalankan `script` sebagai job, supaya selesai walau sesi pembawanya terputus. */
export function terminalExecute(script: string): string {
  return `/execute script="${script.replace(/[\\"$\r\n]/g, (char) => ESCAPES[char] ?? char)}"`;
}
