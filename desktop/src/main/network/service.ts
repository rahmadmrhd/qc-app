// Layanan keadaan jaringan komputer (fase 3). Satu-satunya pemilik verdict, status, dan pintasan; renderer, mesin Multi, dan
// `injectRun` hanya membaca `NetworkStatus.held`. Pemeriksaan berjalan satu per satu: dua `check()` bersamaan berbagi satu
// pembacaan, dan pembacaan berkala yang gagal tidak mengubah verdict sukses terakhir.

import {
  type ExpectedNetwork,
  judgeNetwork,
  macKey,
  type NetAdapter,
  type NetworkApplyOutcome,
  type NetworkApplyRequest,
  type NetworkApplyResponse,
  type NetworkSnapshot,
  type NetworkStatus,
  type NetworkVerdict,
  networkHoldOf,
  pickAdapter,
  type ReadProblem,
} from '@countrylock/network';
import type { Settings } from '../settings';
import type { applyIp } from './apply';
import { ReadError } from './read';

export interface NetworkService {
  status(): NetworkStatus;
  /** Periksa ulang sekarang (dipanggil renderer: halaman dibuka, jendela fokus, "Periksa lagi"). */
  check(): Promise<NetworkStatus>;
  /**
   * Menjalankan perbaikan yang DIKONFIRMASI operator: fix, adapter, alamat, dan awalan bundel harus sama dengan keadaan saat ini
   * (untuk DHCP: dari pembacaan segar), kalau tidak = `stale` tanpa UAC dan tanpa ping.
   */
  apply(confirmed: NetworkApplyRequest): Promise<NetworkApplyResponse>;
  setAdapter(mac: string | null): Promise<NetworkStatus>;
  bypass(): NetworkStatus;
  heldReason(): string | null;
  /**
   * Adapter Ethernet QC yang tersambung beserta satu alamat IPv4-nya (`computerIp` bundel bila sudah terpasang), untuk soket
   * yang harus keluar lewat adapter itu. `null` = belum terbaca, perlu memilih, putus, atau tanpa IPv4.
   */
  adapter(): { mac: string; index: number; ip: string } | null;
  onChange(cb: (status: NetworkStatus) => void): () => void;
  /** Bundel aktif berganti: nilai yang diharapkan berubah, verdict kembali ke `checking` lalu diperiksa. */
  bundleChanged(): void;
  start(): void;
  stop(): void;
}

export interface NetworkServiceDeps {
  readNetwork: () => Promise<NetworkSnapshot>;
  applyIp: typeof applyIp;
  /** `true` bila ada yang menjawab ping di alamat itu. */
  ping: (host: string) => Promise<boolean>;
  settings: { get(): Settings; set(patch: Partial<Settings>): void };
  expected: () => ExpectedNetwork | null;
  now: () => number;
  /** Selang pemeriksaan berkala; bawaan 60 detik. */
  periodMs?: number;
}

const DEFAULT_PERIOD_MS = 60_000;

/** Perbaikan yang MENAMBAH alamat bundel: hanya ini yang diperiksa dengan ping dan dapat dinaikkan menjadi `conflict`. */
function isAdditionFix(verdict: NetworkVerdict): boolean {
  return (
    (verdict.kind === 'needs-fix' && verdict.fix === 'add') ||
    (verdict.kind === 'dhcp' && verdict.fix === 'disable-dhcp')
  );
}

export function createNetworkService(deps: NetworkServiceDeps): NetworkService {
  const periodMs = deps.periodMs ?? DEFAULT_PERIOD_MS;
  const listeners = new Set<(status: NetworkStatus) => void>();

  let snapshot: NetworkSnapshot | null = null;
  let readFailed = false;
  let readProblem: ReadProblem | undefined;
  let pending = true;
  let bypassed = false;
  let applying = false;
  let checkedAt: number | null = null;
  /** Ping menjawab di alamat bundel: verdict `needs-fix`/`add` dinaikkan menjadi `conflict` sampai pemeriksaan manual. */
  let pingConflict = false;
  let inflight: Promise<void> | null = null;
  /** Pembacaan terakhir berhasil (bukan gagal dan memakai snapshot lama). */
  let lastReadOk = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  /** `stop()` sudah dipanggil (aplikasi keluar): `start()` yang terlambat tidak boleh menyalakan timer lagi. */
  let stopped = false;
  let lastKey = '';

  function judged(): NetworkVerdict {
    const expected = deps.expected();
    const base = judgeNetwork({
      snapshot,
      expected,
      savedMac: deps.settings.get().ethernetAdapterMac,
      pending,
      readFailed,
      ...(readProblem && { readProblem }),
    });
    if (pingConflict && expected && isAdditionFix(base)) {
      return {
        ...base,
        kind: 'conflict',
        fix: null,
        message: `Alamat ${expected.computerIp} sudah dijawab perangkat lain di jaringan. Cabut atau ganti alamat perangkat itu, lalu tekan Periksa lagi.`,
      };
    }
    return base;
  }

  function planOf(verdict: NetworkVerdict, expected: ExpectedNetwork | null): string | null {
    if (verdict.fix === null || !expected) return null;
    const adapter = verdict.adapterName ?? 'Ethernet';
    const target = `${expected.computerIp}/${expected.prefixLength}`;
    if (verdict.fix === 'disable-dhcp') {
      // Konfirmasi dengan akibatnya (keputusan 34): operator menyetujui sebelum UAC.
      return `Akan mematikan DHCP di adapter ${adapter}: alamat otomatis dari DHCP hilang, serta gateway dan DNS otomatis tidak berlaku. Alamat ${target} ditambahkan sebagai alamat statis; alamat lain tidak diubah. Windows akan meminta izin administrator.`;
    }
    const what =
      verdict.fix === 'add'
        ? `Akan menambahkan ${target} ke adapter ${adapter}.`
        : `Akan membetulkan ukuran jaringan alamat ${expected.computerIp} di adapter ${adapter} menjadi /${expected.prefixLength}.`;
    return `${what} Alamat lain tidak diubah. Windows akan meminta izin administrator.`;
  }

  function status(): NetworkStatus {
    const expected = deps.expected();
    const verdict = judged();
    return {
      verdict,
      held: networkHoldOf(verdict, bypassed),
      bypassed: bypassed && verdict.kind === 'unavailable',
      checkedAt,
      busy: applying,
      expected: expected
        ? { computerIp: expected.computerIp, prefixLength: expected.prefixLength }
        : null,
      planText: planOf(verdict, expected),
    };
  }

  function adapter(): { mac: string; index: number; ip: string } | null {
    if (!snapshot) return null;
    const expected = deps.expected();
    const savedMac = deps.settings.get().ethernetAdapterMac;
    const picked = pickAdapter(snapshot, savedMac, expected?.routerIp ?? null).adapter;
    if (picked?.status !== 'up') return null;
    // Alamat yang belum `preferred` tak dapat dipakai mengikat soket.
    const ready = picked.addresses.filter((entry) => entry.state === 'preferred');
    const own = ready.find((entry) => entry.ip === expected?.computerIp) ?? ready[0];
    return own ? { mac: picked.mac, index: picked.index, ip: own.ip } : null;
  }

  function emit(): void {
    const current = status();
    // `checkedAt` tak ikut pembanding: pemeriksaan berkala yang hasilnya sama tidak membuat renderer dibangunkan.
    const key = JSON.stringify({ ...current, checkedAt: null });
    if (key === lastKey) return;
    lastKey = key;
    for (const cb of [...listeners]) {
      try {
        cb(current);
      } catch {
        // Pendengar yang melempar tidak boleh mengganggu layanan.
      }
    }
  }

  /** Satu pembacaan; pemanggil bersamaan berbagi hasilnya. */
  function runCheck(): Promise<void> {
    if (inflight) return inflight;
    const run = (async () => {
      try {
        const next = await deps.readNetwork();
        snapshot = next;
        lastReadOk = true;
        readFailed = false;
        bypassed = false;
        checkedAt = deps.now();
      } catch (error) {
        readProblem = error instanceof ReadError ? error.problem : 'failed';
        // Pembacaan sukses terakhir tetap dipakai; hanya bila belum pernah ada, hasilnya "tidak dapat diperiksa".
        lastReadOk = false;
        if (snapshot === null) readFailed = true;
      } finally {
        pending = false;
        inflight = null;
      }
      // Override ping hanya bermakna selama verdict dasarnya masih needs-fix/add.
      if (pingConflict) {
        const base = judgeNetwork({
          snapshot,
          expected: deps.expected(),
          savedMac: deps.settings.get().ethernetAdapterMac,
          pending,
          readFailed,
          ...(readProblem && { readProblem }),
        });
        if (!isAdditionFix(base)) pingConflict = false;
      }
      emit();
    })();
    inflight = run;
    return run;
  }

  async function check(): Promise<NetworkStatus> {
    // Selama apply berjalan, pembacaan ulang dilakukan apply sendiri.
    if (applying) return status();
    pingConflict = false;
    if (!deps.expected()) {
      emit();
      return status();
    }
    await runCheck();
    return status();
  }

  function periodic(): void {
    if (applying || !deps.expected()) return;
    void runCheck();
  }

  /** Keputusan sebelum menjalankan: pembacaan segar (khusus DHCP), lalu cocokkan verdict dengan yang dikonfirmasi. */
  async function decide(
    confirmed: NetworkApplyRequest,
  ): Promise<
    | { reject: 'not-needed' | 'stale' }
    | { expected: ExpectedNetwork; verdict: NetworkVerdict; adapter: NetAdapter }
  > {
    // Mematikan DHCP tak boleh bergantung pada snapshot lama (I1): adapter bisa saja baru menjadi pembawa internet atau
    // berubah. Pembacaan SEGAR dulu; gagal membaca = tak dapat memastikan, jadi tak dijalankan.
    if (confirmed.fix === 'disable-dhcp' || judged().fix === 'disable-dhcp') {
      if (deps.expected()) {
        await runCheck();
        if (!lastReadOk) return { reject: 'stale' };
      }
    }
    const expected = deps.expected();
    const verdict = judged();
    const adapter =
      snapshot && verdict.adapterMac
        ? snapshot.adapters.find((a) => macKey(a.mac) === macKey(verdict.adapterMac ?? ''))
        : undefined;
    if (!expected || verdict.fix === null || !adapter) return { reject: 'not-needed' };
    // Yang dikonfirmasi operator harus tepat yang akan dijalankan (I2).
    // Fix, adapter, alamat, DAN awalan bundel harus tepat yang dibaca operator (keputusan 36 dan 37); satu saja berbeda = stale.
    if (
      verdict.fix !== confirmed.fix ||
      macKey(verdict.adapterMac ?? '') !== macKey(confirmed.adapterMac) ||
      expected.computerIp !== confirmed.computerIp ||
      expected.prefixLength !== confirmed.prefixLength
    ) {
      return { reject: 'stale' };
    }
    return { expected, verdict, adapter };
  }

  async function apply(confirmed: NetworkApplyRequest): Promise<NetworkApplyResponse> {
    if (applying) return { result: { ok: false, reason: 'busy' }, status: status() };
    // Pembacaan yang sedang berjalan dimulai sebelum keputusan ini; tunggu supaya keputusan memakai data segar.
    if (inflight) await inflight.catch(() => undefined);
    if (applying) return { result: { ok: false, reason: 'busy' }, status: status() };

    // Apa pun yang terjadi di bagian keputusan (galat tak terduga di expected()/judgeNetwork/settings.get()), `applying` HARUS
    // kembali false supaya layanan tidak "busy" selamanya.
    const reject = (reason: 'not-needed' | 'stale' | 'failed'): NetworkApplyResponse => {
      applying = false;
      try {
        emit();
      } catch {
        // Pendengar atau penghitungan status yang rusak tak boleh menahan hasil penolakan.
      }
      return { result: { ok: false, reason }, status: status() };
    };

    applying = true;
    type Decision =
      | { reject: 'not-needed' | 'stale' }
      | { expected: ExpectedNetwork; verdict: NetworkVerdict; adapter: NetAdapter };
    let decision: Decision;
    try {
      decision = await decide(confirmed);
      if ('reject' in decision) return reject(decision.reject);
      emit();
    } catch {
      return reject('failed');
    }
    const { expected, verdict, adapter } = decision;
    if (verdict.fix === null) return reject('not-needed');
    let result: NetworkApplyOutcome;
    let viaPing = false;
    try {
      // Alamat yang sudah dijawab perangkat lain tak boleh ditambah. Pada `fix-prefix` alamatnya milik sendiri (ping akan
      // dijawab komputer ini), jadi hanya mode yang MENAMBAH alamat yang diperiksa. `dhcp-add` dengan alamat bundel yang
      // sudah ada di adapter itu (dari lease) juga dilewati, karena komputer sendiri yang akan menjawab.
      const ownAddress = adapter.addresses.some((addr) => addr.ip === expected.computerIp);
      const addsAddress = verdict.fix === 'add' || (verdict.fix === 'disable-dhcp' && !ownAddress);
      if (addsAddress && (await safePing(expected.computerIp))) {
        pingConflict = true;
        viaPing = true;
        result = { ok: false, reason: 'conflict' };
      } else {
        result = await deps.applyIp({
          ip: expected.computerIp,
          routerIp: expected.routerIp,
          prefixLength: expected.prefixLength,
          interfaceIndex: adapter.index,
          mac: adapter.mac,
          mode: verdict.fix === 'disable-dhcp' ? 'dhcp-add' : verdict.fix,
        });
      }
    } catch {
      result = { ok: false, reason: 'failed' };
    }

    // Keadaan nyata dibaca ulang; bundel yang berganti selama apply ikut terhitung karena `expected()` dibaca lazim.
    // Snapshot lama TETAP dipakai sampai pembacaan ulang berhasil: bila pembacaan ulang gagal, verdict tetap yang terakhir
    // diketahui (mis. needs-fix) dan pintasan (khusus unavailable) tidak muncul untuk ketidakcocokan yang sudah dikenal.
    if (!viaPing) pending = true;
    applying = false;
    if (deps.expected()) await runCheck();
    else {
      pending = false;
      emit();
    }
    return { result, status: status() };
  }

  async function safePing(host: string): Promise<boolean> {
    try {
      return await deps.ping(host);
    } catch {
      return false;
    }
  }

  async function setAdapter(mac: string | null): Promise<NetworkStatus> {
    let value: string | null = null;
    if (mac !== null) {
      const key = macKey(mac);
      if (!/^[0-9A-F]{12}$/.test(key)) return status();
      value = key.match(/.{2}/g)?.join('-') ?? null;
    }
    deps.settings.set({ ethernetAdapterMac: value });
    pingConflict = false;
    emit();
    return check();
  }

  function bypass(): NetworkStatus {
    if (judged().kind === 'unavailable') {
      bypassed = true;
      emit();
    }
    return status();
  }

  function bundleChanged(): void {
    pending = true;
    pingConflict = false;
    emit();
    if (!applying && deps.expected()) void runCheck();
  }

  return {
    status,
    check,
    apply,
    setAdapter,
    bypass,
    heldReason: () => status().held,
    adapter,
    onChange(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    bundleChanged,
    start() {
      if (timer || stopped) return;
      timer = setInterval(periodic, periodMs);
      timer.unref?.();
      if (deps.expected()) void runCheck();
    },
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
