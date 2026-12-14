// Jalur REST baru untuk membaca inventaris router jump, hanya-baca (langkah 2, baca-selisih): bridge, IP Address,
// IP Pool, DHCP Server/Network, dan NAT (hanya `srcnat`/`dstnat`). Enam `GET` PARALEL, satu pun gagal = seluruh
// hasil `ok:false` (G1 spek). Validasi per-field longgar: entri array yang bentuknya tak sesuai dilewati, bukan
// menggagalkan seluruh pembacaan (RouterOS tidak tepercaya bentuknya; pola sama dengan `readDeviceMode`/`readMarker`
// di `rest-client.ts`). Sandi hanya hidup di header `Authorization` per permintaan, sama dengan `probeRouter`.

import { isIpv4 } from '@countrylock/multi/lease';
import type { RouterInventory } from '@countrylock/router';
import { fetchRouterJson, type Outcome, type ProbeRouterOptions } from './rest-client';

// Diekspor: `apply-client.ts` (langkah 3, terapkan) memakai jalur koleksi yang SAMA untuk tulis -- satu sumber,
// bukan salinan literal, supaya kedua berkas tak pernah menyimpang diam-diam.
export const PATH_BRIDGES = '/rest/interface/bridge';
export const PATH_ADDRESSES = '/rest/ip/address';
export const PATH_POOLS = '/rest/ip/pool';
export const PATH_DHCP_SERVERS = '/rest/ip/dhcp-server';
export const PATH_DHCP_NETWORKS = '/rest/ip/dhcp-server/network';
export const PATH_NAT = '/rest/ip/firewall/nat';
// Fase 6 (rotasi interface Mode Tunggal): PINDAH ke `rest-client.ts` (ruling implementer, lihat komentar di
// sana) -- diteruskan (re-export) di sini supaya `apply-client.ts` yang sudah mengimpornya dari BERKAS INI
// (`readBridgePortBridges`, mode-detection sebelum menulis penanda `qc-state`) tak perlu diubah.
export { PATH_BRIDGE_PORTS } from './rest-client';

const DEFAULT_TIMEOUT_MS = 4000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** Larik hasil RouterOS sembarang bentuknya: entri yang bukan objek dilewati tanpa menggagalkan pembacaan. */
function asRecords(json: unknown): Record<string, unknown>[] {
  if (!Array.isArray(json)) return [];
  return json.filter(isRecord);
}

function mapBridges(json: unknown): RouterInventory['bridges'] {
  const out: RouterInventory['bridges'] = [];
  for (const entry of asRecords(json)) {
    const id = str(entry['.id']);
    const name = str(entry.name);
    if (id === null || name === null) continue;
    const disabled = str(entry.disabled) === 'true';
    out.push({ id, name, disabled });
  }
  return out;
}

function mapAddresses(json: unknown): RouterInventory['addresses'] {
  const out: RouterInventory['addresses'] = [];
  for (const entry of asRecords(json)) {
    const id = str(entry['.id']);
    const address = str(entry.address);
    const bridge = str(entry.interface);
    if (id === null || address === null || bridge === null) continue;
    const disabled = str(entry.disabled) === 'true';
    const dynamic = str(entry.dynamic) === 'true';
    out.push({ id, address, bridge, disabled, dynamic });
  }
  return out;
}

function mapPools(json: unknown): RouterInventory['pools'] {
  const out: RouterInventory['pools'] = [];
  for (const entry of asRecords(json)) {
    const id = str(entry['.id']);
    const name = str(entry.name);
    const ranges = str(entry.ranges);
    if (id === null || name === null || ranges === null) continue;
    out.push({ id, name, ranges });
  }
  return out;
}

function mapDhcpServers(json: unknown): RouterInventory['dhcpServers'] {
  const out: RouterInventory['dhcpServers'] = [];
  for (const entry of asRecords(json)) {
    const id = str(entry['.id']);
    const name = str(entry.name);
    const bridge = str(entry.interface);
    const pool = str(entry['address-pool']);
    const leaseTime = str(entry['lease-time']);
    if (id === null || name === null || bridge === null || pool === null || leaseTime === null)
      continue;
    out.push({ id, name, bridge, pool, leaseTime });
  }
  return out;
}

function mapDhcpNetworks(json: unknown): RouterInventory['dhcpNetworks'] {
  const out: RouterInventory['dhcpNetworks'] = [];
  for (const entry of asRecords(json)) {
    const id = str(entry['.id']);
    const network = str(entry.address);
    const gateway = str(entry.gateway);
    if (id === null || network === null || gateway === null) continue;
    out.push({ id, network, gateway });
  }
  return out;
}

/**
 * Hanya `chain` `srcnat`/`dstnat` masuk; chain lain (firewall rule tak berhubungan) DIBUANG SELURUHNYA.
 * `outInterface` dikondisikan ke `chain`, BUKAN sekadar keberadaan field `out-interface` pada respons: field itu
 * hanya bermakna untuk `src-nat` (tabel Global Constraints). Untuk `dst-nat` field itu TIDAK PERNAH dibaca sama
 * sekali -- RouterOS lazim mengembalikan `out-interface` (bahkan string kosong) pada entri `dstnat` juga, dan
 * `diffRouter` (Task 1, K6) MENGANDALKAN `outInterface` dst-nat selalu `undefined` di kedua sisi; membacanya di
 * sini untuk dst-nat akan membuat SEMUA dst-nat terlapor `differs` secara sistematis di produksi.
 *
 * Entri tanpa `dst-address`/`to-addresses` DISENGAJA dilewati (bukan kekurangan): rule semacam itu (mis.
 * `action=masquerade`, yang tak punya `to-addresses`) sama sekali bukan jenis rule NAT yang dimodelkan Country
 * Lock -- `ClNat` hanya mewakili src-nat/dst-nat satu-ke-satu dengan `dstAddress`+`toAddresses` eksplisit.
 *
 * `disabled` (K7, 2026-12-11): dibaca dari field `disabled` RouterOS sebagai string literal `"true"`/`"false"`
 * apa adanya (pola sama dengan `facts.deviceMode?.flagged === 'true'` di `service.ts`); field absen atau bukan
 * string (tiap entri dibaca lepas, longgar seperti field lain di berkas ini) -> `false`. WAJIB dibandingkan oleh
 * `diffNat` (K7) -- berbeda dari `disabled` DHCP Server yang sengaja diabaikan (N2).
 */
function mapNat(json: unknown): RouterInventory['nat'] {
  const out: RouterInventory['nat'] = [];
  for (const entry of asRecords(json)) {
    const chain = entry.chain;
    if (chain !== 'srcnat' && chain !== 'dstnat') continue;
    const id = str(entry['.id']);
    const dstAddress = str(entry['dst-address']);
    const toAddresses = str(entry['to-addresses']);
    if (id === null || dstAddress === null || toAddresses === null) continue;
    const disabled = str(entry.disabled) === 'true';
    if (chain === 'srcnat') {
      const outInterface = str(entry['out-interface']);
      out.push({
        id,
        kind: 'src-nat',
        dstAddress,
        toAddresses,
        ...(outInterface === null ? {} : { outInterface }),
        disabled,
      });
      continue;
    }
    out.push({ id, kind: 'dst-nat', dstAddress, toAddresses, disabled });
  }
  return out;
}

/**
 * Membaca keadaan NYATA router jump lewat 6 `GET` REST paralel. Tidak pernah melempar. Satu pun jalur gagal =
 * seluruh hasil `ok:false` dengan `outcome` dari kegagalan PERTAMA dalam urutan array (indeks, bukan urutan
 * selesai).
 */
export async function readRouterInventory(
  options: ProbeRouterOptions,
): Promise<{ ok: true; inventory: RouterInventory } | { ok: false; outcome: Outcome }> {
  try {
    const { host, username, password } = options;
    const port = options.port ?? 80;
    if (!isIpv4(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
      return { ok: false, outcome: 'unavailable' };
    }
    const signal = options.signal;
    if (signal?.aborted) return { ok: false, outcome: 'cancelled' };
    const fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const base = `http://${host}:${port}`;
    const authorization = `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`;
    const get = (path: string) =>
      fetchRouterJson(fetchImpl, base, path, authorization, timeoutMs, signal);

    const [bridges, addresses, pools, dhcpServers, dhcpNetworks, nat] = await Promise.all([
      get(PATH_BRIDGES),
      get(PATH_ADDRESSES),
      get(PATH_POOLS),
      get(PATH_DHCP_SERVERS),
      get(PATH_DHCP_NETWORKS),
      get(PATH_NAT),
    ]);
    if (!bridges.ok) return { ok: false, outcome: bridges.outcome };
    if (!addresses.ok) return { ok: false, outcome: addresses.outcome };
    if (!pools.ok) return { ok: false, outcome: pools.outcome };
    if (!dhcpServers.ok) return { ok: false, outcome: dhcpServers.outcome };
    if (!dhcpNetworks.ok) return { ok: false, outcome: dhcpNetworks.outcome };
    if (!nat.ok) return { ok: false, outcome: nat.outcome };
    return {
      ok: true,
      inventory: {
        bridges: mapBridges(bridges.json),
        addresses: mapAddresses(addresses.json),
        pools: mapPools(pools.json),
        dhcpServers: mapDhcpServers(dhcpServers.json),
        dhcpNetworks: mapDhcpNetworks(dhcpNetworks.json),
        nat: mapNat(nat.json),
      },
    };
  } catch {
    return { ok: false, outcome: 'unavailable' };
  }
}
