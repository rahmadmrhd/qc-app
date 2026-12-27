// Memasukkan port tanpa alamat IP ke bridge komputer lewat MAC-Telnet (keputusan pemilik 2026-12-27). Murni: susun
// perintah dan urai jawabannya. Penjaga diulang DI DALAM job yang menulis, karena sesi pembawanya dapat putus.

import { PORT_CONFIG_LABELS, type PortConfigKind, SAFE_INTERFACE_NAME } from './port-usage';

const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/;

export interface PortFacts {
  serial: string;
  /** Port itu ada dan memang port ether. */
  ether: boolean;
  /** Interface pemegang alamat router bundel bila ia bridge; `null` = bukan router yang dikenal. */
  toBridge: string | null;
  /** Bridge yang sekarang memuat port; `null` = belum di bridge mana pun. */
  fromBridge: string | null;
  /** Konfigurasi yang menempel langsung pada port. */
  conflicts: PortConfigKind[];
}

/** Menu yang tidak boleh punya entri pada port itu. */
const ATTACHED: Record<PortConfigKind, string> = {
  address: '/ip address',
  dhcpClient: '/ip dhcp-client',
  dhcpServer: '/ip dhcp-server',
  pppoeClient: '/interface pppoe-client',
  pppoeServer: '/interface pppoe-server server',
  vlan: '/interface vlan',
};
const KINDS = Object.keys(PORT_CONFIG_LABELS) as PortConfigKind[];

const count = (menu: string, where: string) => `[:len [${menu} find where ${where}]]`;
const routerAddress = (routerIp: string) => `address~"^${routerIp}/"`;

export function portFactsCommand(port: string, routerIp: string): string | null {
  if (!SAFE_INTERFACE_NAME.test(port) || !IPV4.test(routerIp)) return null;
  const at = `interface="${port}"`;
  const read = (name: string, command: string) =>
    `:local ${name} ""; :do {:set ${name} [${command}]} on-error={}`;
  const reads = [
    read('qcSerial', '/system routerboard get serial-number'),
    read(
      'qcTo',
      `/ip address get [:pick [/ip address find where ${routerAddress(routerIp)}] 0] interface`,
    ),
    read(
      'qcFrom',
      `/interface bridge port get [:pick [/interface bridge port find where ${at}] 0] bridge`,
    ),
  ];
  const fields = [
    '$qcSerial',
    count('/interface ethernet', `name="${port}"`),
    '$qcTo',
    count('/interface bridge', 'name=$qcTo'),
    '$qcFrom',
    ...KINDS.map((kind) => count(ATTACHED[kind], at)),
  ];
  return `{${reads.join('; ')}; :put ("Q" . "C|" . ${fields.join(' . "|" . ')} . "|END")}`;
}

export function parsePortFacts(output: string): PortFacts | null {
  const line = output.split(/[\r\n]+/).find((l) => l.startsWith('QC|') && l.endsWith('|END'));
  if (!line) return null;
  const fields = line.slice(3, -4).split('|');
  if (fields.length !== 5 + KINDS.length) return null;
  const [serial = '', ether, to = '', toIsBridge, from = ''] = fields;
  const counts = fields.slice(5);
  if (![ether, toIsBridge, ...counts].every((v) => v !== undefined && /^\d+$/.test(v))) return null;
  // Nama dari router yang tidak aman disisipkan diperlakukan sebagai bukan router yang dikenal.
  if (from !== '' && !SAFE_INTERFACE_NAME.test(from)) return null;
  return {
    serial,
    ether: ether === '1',
    toBridge: toIsBridge === '1' && SAFE_INTERFACE_NAME.test(to) ? to : null,
    fromBridge: from === '' ? null : from,
    conflicts: KINDS.filter((_, i) => counts[i] !== '0'),
  };
}

/** Satu job: periksa ulang, pindahkan, dan kembalikan ke bridge asal bila penambahan gagal. `null` = nama tak aman. */
export function portAddScript(input: {
  port: string;
  toBridge: string;
  fromBridge: string | null;
  routerIp: string;
}): string | null {
  const { port, toBridge, fromBridge, routerIp } = input;
  const names = [port, toBridge, ...(fromBridge === null ? [] : [fromBridge])];
  if (!names.every((name) => SAFE_INTERFACE_NAME.test(name)) || !IPV4.test(routerIp)) return null;
  const at = `interface="${port}"`;
  const menu = '/interface bridge port';
  const add = (bridge: string) => `${menu} add bridge="${bridge}" ${at}`;
  const guards = [
    `${count('/ip address', `${routerAddress(routerIp)} and interface="${toBridge}"`)} > 0`,
    ...KINDS.map((kind) => `${count(ATTACHED[kind], at)} = 0`),
    fromBridge === null
      ? `${count(menu, at)} = 0`
      : `${count(menu, `${at} and bridge="${fromBridge}"`)} = 1`,
  ];
  const write =
    fromBridge === null
      ? add(toBridge)
      : `${menu} remove [find where ${at}]; :do {${add(toBridge)}} on-error={${add(fromBridge)}}`;
  return `:if (${guards.map((g) => `(${g})`).join(' && ')}) do={${write}}`;
}
