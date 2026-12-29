// Penilaian jaringan komputer terhadap bundel (fase 3). Murni: prioritas penilaian ada di rancangan §5.1 dan yang pertama
// cocok menang.

import { carriesInternet, pickAdapter, sameSegment } from './adapters';
import type {
  AdapterChoice,
  ExpectedNetwork,
  NetAdapter,
  NetworkSnapshot,
  NetworkVerdict,
} from './types';

export const NETWORK_CHECKING_MESSAGE = 'Memeriksa jaringan komputer…';

const MAX_NAME = 40;
const short = (name: string): string =>
  name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1)}…` : name;

function verdict(
  kind: NetworkVerdict['kind'],
  message: string,
  extra: Partial<Omit<NetworkVerdict, 'kind' | 'message'>> = {},
): NetworkVerdict {
  return { kind, adapterMac: null, adapterName: null, fix: null, choices: [], message, ...extra };
}

const forAdapter = (a: NetAdapter, choices: AdapterChoice[]) => ({
  adapterMac: a.mac,
  adapterName: a.name,
  choices,
});

export function judgeNetwork(input: {
  snapshot: NetworkSnapshot | null;
  expected: ExpectedNetwork | null;
  savedMac: string | null;
  pending: boolean;
  readFailed: boolean;
  /** Sebab pembacaan gagal; menentukan pesan `unavailable`. */
  readProblem?: ReadProblem;
}): NetworkVerdict {
  const { snapshot, expected, savedMac } = input;

  if (!expected) return verdict('no-bundle', 'Belum ada bundel Country Lock yang aktif.');
  if (input.pending) return verdict('checking', NETWORK_CHECKING_MESSAGE);

  if (!sameSegment(expected.routerIp, expected.computerIp, expected.prefixLength)) {
    return verdict(
      'bundle-inconsistent',
      `Angka jaringan di bundel tidak cocok (router ${expected.routerIp} di luar jaringan ${expected.computerIp}/${expected.prefixLength}). Hubungi admin untuk memperbaiki bundelnya.`,
    );
  }

  if (input.readFailed || !snapshot) {
    return verdict(
      'unavailable',
      `Jaringan komputer tidak bisa diperiksa: ${READ_PROBLEM_TEXT[input.readProblem ?? 'failed']}. Tekan Periksa lagi, atau lanjut tanpa pemeriksaan.`,
    );
  }

  const picked = pickAdapter(snapshot, savedMac, expected.routerIp);
  if (picked.adapter === null && !picked.needsChoice) {
    return verdict(
      'no-adapter',
      'Tidak ada adapter Ethernet berkabel di komputer ini. Sambungkan kabel ke adapter Ethernet lalu periksa lagi.',
    );
  }
  if (picked.adapter === null) {
    // Satu-satunya adapter berkabel yang membawa internet: tetap harus dipilih operator (aplikasi hanya menambah alamat).
    const only = picked.choices.length === 1;
    return verdict(
      'choose-adapter',
      only
        ? 'Satu-satunya adapter Ethernet berkabel ini juga membawa internet komputer. Pilih untuk memakainya sebagai adapter Country Lock; yang sudah ada tidak diubah.'
        : 'Ada lebih dari satu adapter Ethernet. Pilih adapter yang tersambung ke router Country Lock.',
      { choices: picked.choices },
    );
  }

  const adapter = picked.adapter;
  const extra = forAdapter(adapter, picked.choices);
  const name = short(adapter.name);

  if (adapter.status === 'disconnected') {
    return verdict(
      'cable',
      `Kabel Ethernet di adapter ${name} tidak tersambung. Sambungkan kabel ke router lalu periksa lagi.`,
      extra,
    );
  }
  if (adapter.status !== 'up') {
    return verdict(
      'adapter-off',
      `Adapter ${name} dimatikan atau tidak tersedia di Windows. Nyalakan adapternya lalu periksa lagi.`,
      extra,
    );
  }

  const own = adapter.addresses.find((a) => a.ip === expected.computerIp);

  if (own?.state === 'duplicate') {
    return verdict(
      'conflict',
      `Alamat ${expected.computerIp} bentrok dengan perangkat lain di jaringan. Cabut perangkat yang memakai alamat itu lalu periksa lagi.`,
      extra,
    );
  }

  const elsewhere = snapshot.adapters.find(
    (a) =>
      a.mac !== adapter.mac &&
      a.status === 'up' &&
      a.addresses.some((addr) => addr.ip === expected.computerIp),
  );
  if (elsewhere) {
    return verdict(
      'conflict',
      `Alamat ${expected.computerIp} sudah dipakai adapter ${short(elsewhere.name)}. Hapus alamat itu dari sana, atau pilih adapter tersebut bila memang itu yang berkabel.`,
      extra,
    );
  }

  // IP statis adalah syarat memakai Country Lock (keputusan 34): DHCP menahan inject walau alamat bundel kebetulan ada.
  // Adapter pembawa internet tidak pernah diubah (internet operator tidak boleh putus): hanya pesan.
  if (adapter.dhcp) {
    return carriesInternet(adapter, expected.routerIp)
      ? verdict(
          'dhcp',
          `Adapter ${name} memakai DHCP dan membawa internet, jadi tidak saya ubah. Pilih adapter lain, atau atur IP statisnya sendiri di Windows, lalu tekan Periksa lagi.`,
          extra,
        )
      : verdict(
          'dhcp',
          `Adapter ${name} masih memakai alamat otomatis (DHCP), padahal Country Lock butuh IP statis. Tekan Matikan DHCP dan perbaiki untuk beralih ke IP statis.`,
          { ...extra, fix: 'disable-dhcp' },
        );
  }

  if (!own) {
    return verdict(
      'needs-fix',
      `Alamat ${expected.computerIp}/${expected.prefixLength} belum ada di adapter ${name}. Tekan Perbaiki jaringan untuk menambahkannya.`,
      { ...extra, fix: 'add' },
    );
  }

  if (own.prefixLength !== expected.prefixLength) {
    return verdict(
      'needs-fix',
      `Ukuran jaringan alamat ${expected.computerIp} di adapter ${name} masih /${own.prefixLength}, seharusnya /${expected.prefixLength}. Tekan Perbaiki jaringan untuk membetulkannya.`,
      { ...extra, fix: 'fix-prefix' },
    );
  }

  if (own.state === 'tentative') {
    return verdict(
      'needs-fix',
      `Alamat ${expected.computerIp} di adapter ${name} masih menunggu Windows. Tunggu beberapa detik, pemeriksaan diulang otomatis.`,
      extra,
    );
  }

  if (own.state !== 'preferred') {
    // Deprecated/other pada adapter yang Up: Windows belum menganggap alamatnya siap dan menunggu tak menolong.
    return verdict(
      'needs-fix',
      `Windows belum menganggap alamat ${expected.computerIp} di adapter ${name} siap. Matikan lalu nyalakan lagi adapternya di Windows, lalu tekan Periksa lagi.`,
      extra,
    );
  }

  return verdict(
    'ok',
    `Jaringan komputer sudah sesuai (${expected.computerIp}/${expected.prefixLength}).`,
    extra,
  );
}

/**
 * Alasan inject ditahan, atau `null`. Pintasan hanya melepas verdict `unavailable`; ketidakcocokan yang diketahui tetap
 * menahan walau pintasan aktif.
 */
export function networkHoldOf(verdict: NetworkVerdict, bypassed: boolean): string | null {
  if (verdict.kind === 'ok' || verdict.kind === 'no-bundle') return null;
  if (verdict.kind === 'unavailable' && bypassed) return null;
  return verdict.message;
}
export type ReadProblem = 'timeout' | 'modules' | 'blocked' | 'failed';

const READ_PROBLEM_TEXT: Record<ReadProblem, string> = {
  timeout: 'PowerShell belum selesai dalam 20 detik (Windows lambat memuat modul jaringan)',
  modules: 'modul jaringan PowerShell (NetAdapter/NetTCPIP) gagal dimuat',
  blocked: 'PowerShell diblokir atau tidak ada di komputer ini',
  failed: 'PowerShell mengembalikan galat',
};
