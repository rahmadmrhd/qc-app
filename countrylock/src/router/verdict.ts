// Penilai verdict router (fase 5a): murni, tanpa I/O. Urutan penilaian (yang pertama cocok menang):
// no-bundle, waiting-network, checking, searching, lalu hasil probe REST (dan pencarian MNDP bila REST tak terjangkau).
// Penilai tidak menahan apa pun (inject tetap boleh); ia hanya melapor.

import { type BundleRouterFile, routerSyncState } from './files';
import type {
  MarkerState,
  MndpDevice,
  MndpSearch,
  RouterProbe,
  RouterProbeOutcome,
  RouterVerdictKind,
} from './types';
import { routerMajor } from './version';

/** Fitur device-mode yang wajib hidup agar bundel dapat diterapkan lewat REST. Nilai `"false"` = dibatasi. */
export const REQUIRED_DEVICE_FEATURES: readonly string[] = ['fetch'];

export interface JudgeRouterInput {
  hasBundle: boolean;
  /** Verdict jaringan komputer `ok` (atau `unavailable` yang dipintas). */
  networkReady: boolean;
  /** Pemeriksaan pertama untuk masukan ini belum selesai. */
  pending: boolean;
  /** Pendengar MNDP sedang berjalan. */
  searching: boolean;
  routerIp: string;
  bundleRouterHash: string;
  /** Berkas router di bundel; ikut menentukan status sinkron. */
  bundleRouterFiles: readonly BundleRouterFile[];
  probe: RouterProbe | null;
  search: MndpSearch | null;
}

export interface RouterVerdictResult {
  kind: RouterVerdictKind;
  message: string;
  marker: MarkerState | null;
  found: MndpDevice[];
}

/** Perangkat yang didaftar di pesan `found-elsewhere`; sisanya diringkas "+N lainnya". */
const FOUND_LISTED_MAX = 3;

function result(
  kind: RouterVerdictKind,
  message: string,
  extra: { marker?: MarkerState; found?: MndpDevice[] } = {},
): RouterVerdictResult {
  return { kind, message, marker: extra.marker ?? null, found: extra.found ?? [] };
}

/** `<alamat> (<identitas>)`; tanpa identitas hanya alamatnya. */
function describeDevice(device: MndpDevice): string {
  const addresses = device.addresses.join(', ');
  return device.identity !== '' ? `${addresses} (${device.identity})` : addresses;
}

/** Netral: hanya melaporkan apa yang terdengar; tidak pernah menyatakan salah satunya router kita. */
function foundElsewhereMessage(routerIp: string, devices: MndpDevice[]): string {
  const listed = devices.slice(0, FOUND_LISTED_MAX).map(describeDevice).join('; ');
  const more = devices.length - FOUND_LISTED_MAX;
  const suffix = more > 0 ? `; +${more} lainnya` : '';
  return `Perangkat MikroTik terdengar di ${listed}${suffix}, tetapi tidak ada yang beralamat ${routerIp}.`;
}

/** Hasil probe yang gagal tanpa pencarian MNDP. */
function failedProbe(
  outcome: Exclude<RouterProbeOutcome, 'unreachable'>,
  detail?: 'bad-address',
): RouterVerdictResult {
  switch (outcome) {
    case 'auth-failed':
      return result(
        'auth-failed',
        'Kredensial router ditolak atau tak punya izin. Lihat label pada perangkat.',
      );
    case 'not-v7':
      return result('not-v7', 'RouterOS bukan v7');
    case 'bad-response':
      return result(
        'bad-response',
        'Jawaban router tak dikenal (mungkin RouterOS 6 atau perangkat lain)',
      );
    case 'cancelled':
      // Seharusnya dibuang pemanggil; kalau sampai ke sini, anggap pemeriksaan belum selesai (bukan keadaan router).
      return result('checking', 'Memeriksa router…');
    case 'unavailable':
      if (detail === 'bad-address') {
        return result(
          'unavailable',
          'Alamat router di bundel tidak sah. Hubungi admin untuk memperbaikinya.',
        );
      }
      return result('unavailable', 'Router tak dapat dibaca saat ini. Coba periksa lagi nanti.');
  }
}

/** REST tak terjangkau: tentukan dari hasil dengar MNDP. */
function unreachable(routerIp: string, search: MndpSearch | null): RouterVerdictResult {
  if (search === null || !search.listening) {
    return result(
      'not-found',
      'Router tidak ditemukan, dan pendengar MNDP tak bisa dibuka (port UDP 5678 mungkin dipakai program lain atau diblokir Windows Firewall).',
    );
  }
  if (search.devices.length === 0) {
    return result(
      'not-found',
      'Router tidak ditemukan. Periksa kabel dan daya router, serta Windows Firewall untuk UDP 5678.',
    );
  }
  const mine = search.devices.filter((device) => device.addresses.includes(routerIp));
  if (mine.length > 0) {
    return result(
      'rest-off',
      `Router terdengar di ${routerIp}, tapi layanan REST (www) tidak menjawab. Layanan www di router mungkin mati atau diblokir.`,
      { found: mine },
    );
  }
  const bare = search.devices.find((device) => device.addresses.length === 0);
  if (bare) {
    const port = bare.port === undefined ? 'sebuah port' : `port ${bare.port}`;
    return result(
      'found-elsewhere',
      `Router terdengar lewat ${port}, tetapi port itu belum punya alamat IP. Router lama: pindahkan kabel ke port yang masuk bridge. Router baru: tekan "Siapkan router baru".`,
      { found: search.devices },
    );
  }
  return result('found-elsewhere', foundElsewhereMessage(routerIp, search.devices), {
    found: search.devices,
  });
}

export function judgeRouter(input: JudgeRouterInput): RouterVerdictResult {
  if (!input.hasBundle) {
    return result('no-bundle', 'Belum ada bundel aktif, jadi router belum diperiksa');
  }
  if (!input.networkReady) {
    return result('waiting-network', 'Menunggu jaringan komputer sesuai');
  }
  if (input.pending || (input.probe === null && !input.searching)) {
    return result('checking', 'Memeriksa router…');
  }
  if (input.searching) {
    return result('searching', 'Mencari router di jaringan…');
  }
  const probe = input.probe;
  if (probe === null) return result('checking', 'Memeriksa router…');
  if (!probe.ok) {
    if (probe.outcome === 'unreachable') return unreachable(input.routerIp, input.search);
    return failedProbe(probe.outcome, probe.detail);
  }

  const { facts } = probe;
  const major = routerMajor(facts.version);
  if (major === null) return failedProbe('bad-response');
  if (major < 7) return result('not-v7', `RouterOS bukan v7 (terbaca ${facts.version})`);
  const restricted = REQUIRED_DEVICE_FEATURES.filter((key) => facts.deviceMode?.[key] === 'false');
  if (restricted.length > 0) {
    return result(
      'device-restricted',
      `Device-mode router membatasi fitur ${restricted.join(', ')}. Ubah mode-nya ke advanced; sesudah itu daya router harus dicabut dan dipasang lagi.`,
    );
  }
  return result('ok', 'Router terhubung', {
    marker: routerSyncState(facts, {
      routerHash: input.bundleRouterHash,
      files: input.bundleRouterFiles,
    }),
  });
}
