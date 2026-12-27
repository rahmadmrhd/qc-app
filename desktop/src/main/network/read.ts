// Pembaca keadaan jaringan komputer (Windows PowerShell 5.1, tanpa hak admin). Skrip baca tetap dan tanpa interpolasi;
// keluarannya satu objek JSON `{ adapters: [...] }` yang sudah dinormalisasi. Parser tetap tahan bila bentuknya menyimpang
// (satu objek alih-alih larik, adapter tanpa alamat) karena `ConvertTo-Json` PowerShell 5.1 meratakan koleksi satu elemen.

import { isIpv4 } from '@countrylock/multi/lease';
import type {
  AdapterStatus,
  AddressState,
  NetAdapter,
  NetAddress,
  NetworkSnapshot,
  ReadProblem,
} from '@countrylock/network';
import { UNREADABLE_GATEWAY } from '@countrylock/network';
import { defaultRunner, MODULE_PRELUDE, type PowerShellRunner } from './powershell';

export class ReadError extends Error {
  constructor(
    message: string,
    readonly problem: ReadProblem = 'failed',
  ) {
    super(message);
    this.name = 'ReadError';
  }
}

/** Sebab proses PowerShell gagal. Kode keluar 4 = `MODULE_PRELUDE` gagal mengimpor modul. */
function problemOf(error: unknown): ReadProblem {
  const { killed, code } = (error ?? {}) as { killed?: unknown; code?: unknown };
  if (killed === true) return 'timeout';
  if (code === 4) return 'modules';
  if (code === 'ENOENT' || code === 'EACCES' || code === 'EPERM' || code === 'UNKNOWN')
    return 'blocked';
  return 'failed';
}

/** Satu baris, tanpa tanda kutip ganda: aman dilewatkan sebagai argumen `-Command`. */
export const READ_SCRIPT = [
  '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
  "$ErrorActionPreference='Stop'",
  MODULE_PRELUDE,
  '$dh=@(Get-NetIPInterface -AddressFamily IPv4 -ErrorAction SilentlyContinue)',
  "$routes=@(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue)",
  '$addrs=@(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue)',
  '$list=@(foreach($a in @(Get-NetAdapter)){$i=[int]$a.InterfaceIndex;' +
    '[pscustomobject]@{name=[string]$a.Name;mac=[string]$a.MacAddress;index=$i;status=[string]$a.Status;' +
    'hardware=[bool]$a.HardwareInterface;mediaType=[string]$a.MediaType;' +
    'carriesDefaultRoute=[bool](@($routes|Where-Object{$_.InterfaceIndex -eq $i}).Count -gt 0);' +
    'defaultGateways=@($routes|Where-Object{$_.InterfaceIndex -eq $i}|ForEach-Object{[string]$_.NextHop});' +
    "dhcp=[bool](@($dh|Where-Object{$_.InterfaceIndex -eq $i -and [string]$_.Dhcp -eq 'Enabled'}).Count -gt 0);" +
    'addresses=@($addrs|Where-Object{$_.InterfaceIndex -eq $i}|ForEach-Object{' +
    '[pscustomobject]@{ip=[string]$_.IPAddress;prefixLength=[int]$_.PrefixLength;state=[int]$_.AddressState}})}})',
  '[pscustomobject]@{adapters=$list}|ConvertTo-Json -Depth 6 -Compress',
].join(';');

const READ_TIMEOUT_MS = 20_000;

const asArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value === null || value === undefined ? [] : [value];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function normalizeWindowsMac(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const compact = raw.replace(/[:\-.]/g, '').toUpperCase();
  if (!/^[0-9A-F]{12}$/.test(compact)) return null;
  return compact.match(/.{2}/g)?.join('-') ?? null;
}

function statusOf(raw: unknown): AdapterStatus {
  if (typeof raw !== 'string') return 'other';
  switch (raw.toLowerCase().replace(/[^a-z]/g, '')) {
    case 'up':
      return 'up';
    case 'disconnected':
      return 'disconnected';
    case 'disabled':
      return 'disabled';
    case 'notpresent':
      return 'not-present';
    default:
      return 'other';
  }
}

function addressStateOf(raw: unknown): AddressState {
  if (typeof raw === 'number') {
    return (
      ({ 1: 'tentative', 2: 'duplicate', 3: 'deprecated', 4: 'preferred' } as const)[
        raw as 1 | 2 | 3 | 4
      ] ?? 'other'
    );
  }
  if (typeof raw === 'string') {
    const key = raw.toLowerCase();
    if (key === 'tentative' || key === 'duplicate' || key === 'deprecated' || key === 'preferred')
      return key;
  }
  return 'other';
}

function parseAddress(raw: unknown): NetAddress | null {
  if (!isRecord(raw)) return null;
  const { ip, prefixLength } = raw;
  if (typeof ip !== 'string' || !isIpv4(ip)) return null;
  if (typeof prefixLength !== 'number' || !Number.isInteger(prefixLength)) return null;
  if (prefixLength < 0 || prefixLength > 32) return null;
  return { ip, prefixLength, state: addressStateOf(raw.state) };
}

function parseAdapter(raw: unknown): NetAdapter | null {
  if (!isRecord(raw)) return null;
  const mac = normalizeWindowsMac(raw.mac);
  const index = raw.index;
  if (mac === null || typeof index !== 'number' || !Number.isInteger(index) || index < 0)
    return null;
  const mediaType = typeof raw.mediaType === 'string' ? raw.mediaType.trim() : '';
  // NextHop rute default (keputusan 35); satu nilai dari ConvertTo-Json bisa berupa string tunggal. Entri rusak dibuang.
  // NextHop yang tak terbaca TIDAK dibuang: ia menjadi penanda `UNREADABLE_GATEWAY` agar adapter dianggap pembawa internet
  // (konservatif), sama dengan yang dilihat skrip admin yang membandingkan setiap NextHop dengan router jump.
  const gateways = asArray(raw.defaultGateways).map((value) =>
    typeof value === 'string' && isIpv4(value) ? value : UNREADABLE_GATEWAY,
  );
  return {
    mac,
    name: typeof raw.name === 'string' ? raw.name : '',
    index,
    status: statusOf(raw.status),
    hardware: raw.hardware === true,
    wired: raw.wired === true || mediaType === '802.3',
    carriesDefaultRoute: raw.carriesDefaultRoute === true || gateways.length > 0,
    defaultGateways: gateways,
    // Status DHCP yang hilang atau tak terbaca dianggap mati (pilihan perancang (k)).
    dhcp: raw.dhcp === true || raw.dhcp === 'Enabled' || raw.dhcp === 1,
    addresses: asArray(raw.addresses)
      .map(parseAddress)
      .filter((a): a is NetAddress => a !== null),
  };
}

function tryParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Mengurai stdout skrip baca; melempar `ReadError` bila bukan JSON atau bentuknya tak dikenal. */
export function parseSnapshot(stdout: string): NetworkSnapshot {
  const text = String(stdout ?? '')
    .replace(/^\uFEFF/, '')
    .trim();
  if (text === '') throw new ReadError('Keluaran PowerShell kosong');
  let parsed = tryParse(text);
  if (parsed === undefined) {
    // Peringatan PowerShell dapat mendahului JSON: coba mulai dari baris pertama yang berawalan `{` atau `[`.
    const start = text.search(/^[{[]/m);
    parsed = start > 0 ? tryParse(text.slice(start)) : undefined;
  }
  if (parsed === undefined) throw new ReadError('Keluaran PowerShell bukan JSON');

  let rawAdapters: unknown[];
  if (Array.isArray(parsed)) rawAdapters = parsed;
  else if (isRecord(parsed) && 'adapters' in parsed) rawAdapters = asArray(parsed.adapters);
  else if (isRecord(parsed) && 'index' in parsed && 'mac' in parsed) rawAdapters = [parsed];
  else throw new ReadError('Bentuk keluaran PowerShell tidak dikenal');

  return {
    adapters: rawAdapters.map(parseAdapter).filter((a): a is NetAdapter => a !== null),
  };
}

export async function readNetwork(run: PowerShellRunner = defaultRunner): Promise<NetworkSnapshot> {
  let stdout: string;
  try {
    stdout = await run(READ_SCRIPT, { timeoutMs: READ_TIMEOUT_MS });
  } catch (error) {
    throw new ReadError(
      `PowerShell tidak dapat dijalankan: ${error instanceof Error ? error.message : String(error)}`,
      problemOf(error),
    );
  }
  return parseSnapshot(stdout);
}
