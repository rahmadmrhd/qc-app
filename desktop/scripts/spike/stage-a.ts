// Tahap A: hanya-baca. REST GET, host key SSH, dengar MNDP, deteksi port komputer. Tidak mengubah router.

import { execFile } from 'node:child_process';
import { isSafeAdapterName } from './args';
import { type Ctx, sleepMs } from './common';
import { arpMatches, detectComputerPort, normalizeMac } from './mac';
import { listenMndp } from './mndp';
import { describeRestError } from './rest';
import { probeHostKey } from './ssh';

interface Endpoint {
  path: string;
  /** Wajib untuk temuan "rest-baca" (inti §5.6). */
  core: boolean;
}

const ENDPOINTS: readonly Endpoint[] = [
  { path: '/rest/system/resource', core: true },
  { path: '/rest/system/identity', core: false },
  { path: '/rest/system/routerboard', core: false },
  { path: '/rest/system/package', core: false },
  { path: '/rest/system/device-mode', core: false },
  { path: '/rest/system/clock', core: false },
  { path: '/rest/interface', core: true },
  { path: '/rest/interface/ethernet', core: false },
  { path: '/rest/interface/bridge', core: true },
  { path: '/rest/interface/bridge/port', core: true },
  { path: '/rest/interface/bridge/host', core: false },
  { path: '/rest/ip/address', core: true },
  { path: '/rest/ip/pool', core: true },
  { path: '/rest/ip/dhcp-server', core: true },
  { path: '/rest/ip/dhcp-server/network', core: false },
  { path: '/rest/ip/dhcp-server/lease', core: false },
  { path: '/rest/ip/firewall/nat', core: true },
  { path: '/rest/ip/neighbor', core: false },
  { path: '/rest/ip/service', core: false },
  { path: '/rest/ip/arp', core: false },
  { path: '/rest/ip/route', core: false },
  { path: '/rest/system/script', core: false },
  { path: '/rest/file', core: false },
  { path: '/rest/disk', core: false },
  { path: '/rest/user', core: false },
];

type Json = Record<string, unknown>;

/** Proyeksi SEBELUM sampai ke laporan atau berkas mentah: /user hanya nama dan grup, skrip dipotong. */
export function project(path: string, json: unknown): unknown {
  if (path === '/rest/user' && Array.isArray(json)) {
    return json.map((row) => {
      const r = (row ?? {}) as Json;
      return { name: r.name, group: r.group };
    });
  }
  if (path === '/rest/system/script' && Array.isArray(json)) {
    return json.map((row) => {
      const r = (row ?? {}) as Json;
      const source = typeof r.source === 'string' ? r.source : '';
      // Isi skrip tidak pernah disimpan: dapat memuat rahasia yang tak dikenali penyamaran.
      return { name: r.name, comment: r.comment, 'source-length': source.length };
    });
  }
  if (path === '/rest/file' && Array.isArray(json)) {
    // Daftar /file dapat memuat `contents` berkas kecil (mis. ekspor .rsc milik pemilik): tidak pernah disimpan.
    return json.map((row) => {
      const r = (row ?? {}) as Json;
      return { name: r.name, type: r.type, size: r.size, 'creation-time': r['creation-time'] };
    });
  }
  return json;
}

const asObject = (json: unknown): Json => {
  if (Array.isArray(json)) return (json[0] ?? {}) as Json;
  return json !== null && typeof json === 'object' ? (json as Json) : {};
};

const asRows = (json: unknown): Json[] =>
  Array.isArray(json) ? json.filter((r): r is Json => r !== null && typeof r === 'object') : [];

/** Deteksi MAC adapter Windows lewat PowerShell hanya-baca (tanpa shell; nama lewat env, bukan perintah). */
export function windowsAdapterMac(name: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32' || !isSafeAdapterName(name)) {
      resolve(undefined);
      return;
    }
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '(Get-NetAdapter -Name $env:SPIKE_ADAPTER -ErrorAction Stop).MacAddress',
      ],
      { env: { ...process.env, SPIKE_ADAPTER: name }, timeout: 15_000, windowsHide: true },
      (error, stdout) => {
        if (error) resolve(undefined);
        else resolve(stdout.trim().split(/\r?\n/)[0]);
      },
    );
  });
}

export async function runStageA(ctx: Ctx): Promise<void> {
  const { report, rest, args } = ctx;
  report.stagesRun.push('A');
  const data = new Map<string, unknown>();
  const failed: string[] = [];

  let unreachable = false;
  for (const endpoint of ENDPOINTS) {
    if (unreachable) break;
    await report.step('A', `GET ${endpoint.path}`, async () => {
      const result = await rest.get(endpoint.path);
      const shown = project(endpoint.path, result.json);
      report.saveRaw('A', endpoint.path, { status: result.status, ms: result.ms, body: shown });
      if (result.ok) data.set(endpoint.path, result.json);
      else failed.push(endpoint.path);
      if (result.status === 0 && data.size === 0) {
        unreachable = true;
        report.note(
          `REST tidak terjangkau (${result.error ?? 'tanpa respons'}); sisa pembacaan REST dilewati. Periksa kabel, alamat IP komputer (harus satu segmen dengan router), dan port REST.`,
        );
      }
      return {
        ok: result.ok,
        status: result.status,
        note: result.ok ? undefined : describeRestError(result),
        sample: result.ok ? shown : undefined,
      };
    });
  }

  analyzeRest(ctx, data, failed);

  // Host key SSH (hanya baca).
  await report.step('A', 'SSH: baca host key', async () => {
    try {
      const info = await probeHostKey({ host: ctx.sshTarget.host, port: ctx.sshTarget.port });
      ctx.pinnedFingerprint = info.sidikJari;
      report.setFact('A', 'sshSidikHost', info);
      report.setFinding(
        'host-key',
        info.algoritma === 'ssh-rsa' ? 'terbukti' : 'gagal',
        `algoritma ${info.algoritma}, sha256 ${info.sidikJari}${info.algoritma === 'ssh-rsa' ? '' : ' (bukan ssh-rsa seperti dugaan spek)'}`,
      );
      return { ok: true, note: `${info.algoritma} ${info.sidikJari}` };
    } catch (error) {
      report.setFinding(
        'host-key',
        'gagal',
        `tak terbaca: ${error instanceof Error ? error.message : String(error)}`,
      );
      return { ok: false, note: error instanceof Error ? error.message : String(error) };
    }
  });

  // MNDP (hanya dengar).
  await report.step(
    'A',
    `MNDP: dengar UDP ${args.mndpPort} selama ${args.mndpSeconds} dtk`,
    async () => {
      const result = await listenMndp({
        port: args.mndpPort,
        bind: args.mndpBind,
        seconds: args.mndpSeconds,
      });
      report.setFact('A', 'mndp', result);
      report.saveRaw('A', 'mndp', result);
      if (!result.listening) {
        report.setFinding(
          'mndp',
          'gagal',
          `tidak bisa mendengar: ${result.bindError ?? '?'} (cek Windows Firewall: izinkan UDP 5678 masuk, atau port dipakai aplikasi lain)`,
        );
        return { ok: false, note: result.bindError };
      }
      const first = result.packets.find((p) => p.parsed.mac || p.parsed.identity);
      report.setFinding(
        'mndp',
        result.packets.length > 0 ? 'terbukti' : 'tak terukur',
        result.packets.length > 0
          ? `${result.packets.length} paket; contoh: identity ${first?.parsed.identity ?? '?'}, mac ${first?.parsed.mac ?? '?'}, ip ${first?.parsed.ipv4 ?? '?'}, versi ${first?.parsed.version ?? '?'}, board ${first?.parsed.board ?? '?'}`
          : `soket terbuka (UDP ${args.mndpPort}) tetapi tidak ada paket dalam ${args.mndpSeconds} dtk: belum kesimpulan (router menyiarkan berkala, mungkin lebih jarang dari jendela ini). Ulangi dengan --mndp-seconds 65; bila tetap kosong curigai Windows Firewall atau adapter.`,
      );
      return {
        ok: result.packets.length > 0,
        note: `${result.packets.length} paket`,
        sample: result.packets.slice(0, 3),
      };
    },
  );

  await detectPort(ctx, data);
}

function analyzeRest(ctx: Ctx, data: Map<string, unknown>, failed: string[]): void {
  const { report } = ctx;
  const resource = asObject(data.get('/rest/system/resource'));
  const version = String(resource.version ?? '');
  const major = Number(/^(\d+)\./.exec(version)?.[1] ?? Number.NaN);
  const board = asObject(data.get('/rest/system/routerboard'));
  report.setFact('A', 'sistem', {
    versi: version,
    board: resource['board-name'],
    arsitektur: resource['architecture-name'],
    cpu: resource.cpu,
    uptime: resource.uptime,
    freeMemory: resource['free-memory'],
    totalMemory: resource['total-memory'],
    freeHdd: resource['free-hdd-space'],
    totalHdd: resource['total-hdd-space'],
    model: board.model,
    firmware: board['current-firmware'],
    paket: asRows(data.get('/rest/system/package')).map(
      (p) => `${String(p.name)} ${String(p.version)}`,
    ),
  });
  if (!Number.isNaN(major)) {
    report.setFinding(
      'versi',
      major >= 7 ? 'terbukti' : 'gagal',
      `${version}, board ${String(resource['board-name'] ?? '?')}, arsitektur ${String(resource['architecture-name'] ?? '?')}${major >= 7 ? '' : ' (spek: router jump harus RouterOS v7)'}`,
    );
  } else {
    report.setFinding('versi', 'gagal', 'versi tidak terbaca dari /system/resource');
  }

  const deviceMode = asObject(data.get('/rest/system/device-mode'));
  if (data.has('/rest/system/device-mode')) {
    const flags = Object.entries(deviceMode).map(([k, v]) => `${k}=${String(v)}`);
    report.setFact('A', 'deviceMode', deviceMode);
    report.setFinding(
      'device-mode',
      'terbukti',
      `terbaca lewat REST: ${flags.join(', ')} (flag bernilai false umumnya berarti fitur itu dibatasi; yang dibutuhkan fase 5: fetch dan ssh-exec tidak dibatasi)`,
    );
  } else {
    report.setFinding(
      'device-mode',
      'gagal',
      'GET /system/device-mode gagal; device-mode tidak terbaca lewat REST',
    );
  }

  const coreFailed = failed.filter((path) => ENDPOINTS.find((e) => e.path === path)?.core);
  report.setFinding(
    'rest-baca',
    coreFailed.length === 0 && !failed.includes('/rest/system/resource') ? 'terbukti' : 'gagal',
    failed.length === 0
      ? 'semua sumber daya terbaca'
      : `gagal dibaca: ${failed.join(', ')}${coreFailed.length > 0 ? ' (termasuk sumber daya inti)' : ' (hanya sumber daya non-inti)'}`,
  );

  const services = asRows(data.get('/rest/ip/service')).map((s) => ({
    name: s.name,
    port: s.port,
    disabled: s.disabled,
  }));
  report.setFact('A', 'layanan', services);

  const files = asRows(data.get('/rest/file'));
  const temp = files.find((f) => f.name === 'temp' || f.name === 'flash/temp');
  const flashPrefix = files.some((f) => String(f.name ?? '').startsWith('flash/'));
  report.setFact('A', 'berkas', {
    jumlah: files.length,
    entriTemp: temp ? { name: temp.name, type: temp.type, size: temp.size } : null,
    awalanFlash: flashPrefix,
    contoh: files.slice(0, 10).map((f) => ({ name: f.name, type: f.type })),
    diskKosongByte: resource['free-hdd-space'],
  });
  report.setFinding(
    'path-temp',
    'tak terukur',
    `daftar /file: ${files.length} entri; entri temp: ${temp ? `ada (name=${String(temp.name)}, type=${String(temp.type)})` : 'tidak ada'}; awalan flash/: ${flashPrefix ? 'ya' : 'tidak'} (tahap C membandingkan jalur SFTP dan REST)`,
  );

  const neighbors = asRows(data.get('/rest/ip/neighbor'));
  const addressCount = new Map<string, number>();
  for (const n of neighbors) {
    const a = String(n.address ?? '');
    if (a) addressCount.set(a, (addressCount.get(a) ?? 0) + 1);
  }
  const duplicates = [...addressCount.entries()]
    .filter(([, count]) => count > 1)
    .map(([address]) => address);
  if (data.has('/rest/ip/neighbor')) {
    report.setFinding(
      'ip-neighbor',
      'terbukti',
      `${neighbors.length} entri; kolom: ${Object.keys(neighbors[0] ?? {}).join(', ') || '(kosong)'}; alamat ganda: ${duplicates.length > 0 ? duplicates.join(', ') : 'tidak ada'}`,
    );
  } else {
    report.setFinding('ip-neighbor', 'gagal', 'GET /ip/neighbor gagal');
  }
}

async function detectPort(ctx: Ctx, data: Map<string, unknown>): Promise<void> {
  const { report, rest, args } = ctx;
  if (!args.adapter) {
    report.setFinding(
      'port-komputer',
      'tak terukur',
      'tidak ada --adapter: MAC komputer tidak diketahui, deteksi port dilewati',
    );
    return;
  }
  await report.step('A', `deteksi port komputer (adapter "${args.adapter}")`, async () => {
    const mac = await (ctx.getAdapterMac ?? windowsAdapterMac)(args.adapter as string);
    if (!normalizeMac(mac)) {
      report.setFinding(
        'port-komputer',
        'tak terukur',
        'MAC adapter tidak terbaca (nama adapter salah atau bukan Windows)',
      );
      return { ok: false, note: 'MAC adapter tidak terbaca' };
    }
    const computerMac = mac as string;
    report.setFact('A', 'macKomputer', computerMac);
    let detection = detectComputerPort(data.get('/rest/interface/bridge/host'), computerMac);
    if (!detection.found) {
      await (ctx.sleep ?? sleepMs)(ctx.timing.retryDelayMs);
      const again = await rest.get('/rest/interface/bridge/host');
      if (again.ok) detection = detectComputerPort(again.json, computerMac);
    }
    const arp = await rest.get('/rest/ip/arp');
    const arpHits = arp.ok ? arpMatches(arp.json, computerMac) : [];
    report.setFact('A', 'portKomputer', { ...detection, arp: arpHits });
    if (detection.found) {
      report.setFinding(
        'port-komputer',
        'terbukti',
        `MAC ${computerMac} terlihat di port ${detection.onInterface ?? '?'} (bridge ${detection.bridge ?? '?'})`,
      );
    } else {
      report.setFinding(
        'port-komputer',
        'gagal',
        `MAC ${computerMac} tidak ada di /interface/bridge/host (${detection.hosts?.length ?? 0} host terlihat)${arpHits.length > 0 ? `; bukti tambahan: ${arpHits.length} entri /ip/arp memuat MAC itu` : ''}. Port komputer mungkin tidak ada di bridge.`,
      );
    }
    return {
      ok: detection.found,
      note: detection.found ? `port ${detection.onInterface}` : 'tidak ditemukan',
      sample: detection,
    };
  });
}
