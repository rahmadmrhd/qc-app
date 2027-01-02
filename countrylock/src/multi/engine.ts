// Engine Multi-Device (spek 2026-11-19 §1, legacy L4.3 sampai L4.6). Murni dari sisi lingkungan: semua I/O lewat
// `MultiPorts` yang disuntik (jam, sleep, lease, ping, info, inject, penyimpanan peristiwa), jadi dapat dijalankan di
// Electron main dan diuji dengan jam serta port palsu (`fakes.ts`). Tanpa API Node/DOM.
//
// Invarian penting:
// - Identitas perangkat = MAC. Objek `DeviceRecord` di peta engine berumur panjang (hasil `reconcileLeases` digabung
//   ke objek yang sama); tiap `await` diikuti pemeriksaan "masih record yang sama, IP sama, status yang saya set".
// - Setiap cabang loop berakhir di `ports.sleep` (tidak ada putaran rapat), dan semua loop berhenti lewat satu AbortSignal.
// - Kredensial dicoba paling banyak sekali per sesi IP; antrean habis = `waiting` tanpa panggilan `readInfo` lagi sampai
//   ada pemicu (kredensial baru, IP berubah, perangkat muncul lagi). Pesannya "Permission denied!!!", atau "Masa berlaku
//   password habis" bila entri tujuan perangkat habis sebelum sempat dibaca.
// - Entri antrean tambahan kedaluwarsa sejak terakhir dipakai. Tak pernah dibuang: yang dipegang perangkat di daftar
//   (pembacaan terakhirnya dengan entri itu tak ditolak, juga yang tak terbaca), yang sedang dipakai membaca info, dan
//   yang dipakai sesi inject yang belum tertutup (juga sesudah `dispose()`, agar sandinya tetap disamarkan). Perangkat tak
//   pernah diam-diam memakai kredensial lain sebagai pengganti entri yang hilang.
// - Pegangan melindungi; yang memperpanjang hanya bukti perangkatnya masih ada: terlihat di pindai lease, atau ping atau
//   pembacaan berhasil yang menyambung bukti sebelumnya (jaraknya tak lebih dari masa tenggang). Rantai yang putus (PC
//   tidur: IP-nya bisa sudah milik perangkat lain) hanya disambung lagi oleh pindai lease. Sesi inject yang tertutup
//   dengan umur di bawah `INJECT_CONFIRM_MS` juga memperpanjang.
// - Sandi hanya ada di `base`/antrean engine; tidak pernah masuk snapshot, log, atau pesan (disamarkan sebagai pertahanan ganda).

import {
  ALTERNATIVE_ATTEMPTS_MAX,
  CREDENTIAL_SWEEP_MS,
  type CredentialStore,
  createAttemptMemory,
  createCredentialStore,
  credentialById,
  nextCredentialId,
  pairKey,
  type ScanEntry,
  type ScanOutcome,
} from '../credentials';
import type { Brand } from '../script-template';
import { normalizeMac } from './lease';
import { type DeviceRecord, MSG_WAITING, reconcileLeases } from './registry';
import { abortError, clampConcurrency, createScheduler, isAbortError } from './scheduler';
import { countDevices, type MultiSnapshot, toDeviceDto } from './snapshot';
import type { Credential, DeviceStatus, InjectedEvent, Lease, MultiTarget } from './types';

/** Data perangkat yang diingat antar sesi, dikunci MAC. Tanpa sandi: baris log sudah disamarkan. */
export type RememberedDevice = Pick<
  DeviceRecord,
  'mac' | 'model' | 'serial' | 'country' | 'log' | 'sshLog'
>;

export interface DeviceMemory {
  get(mac: string): RememberedDevice | undefined;
  save(devices: readonly RememberedDevice[]): void;
}

export interface MultiPorts {
  now(): number;
  /** Menolak `AbortError` bila dibatalkan. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  /** `null` = galat baca (engine tidak merekonsiliasi pada galat, supaya gangguan sesaat tak memutus semua perangkat). */
  readLeases(): Promise<Lease[] | null>;
  ping(ip: string): Promise<boolean>;
  readInfo(
    ip: string,
    cred: Credential,
    brand: Brand,
  ): Promise<
    | { ok: true; model: string; serial: string; country: string }
    | { ok: false; error: 'PERMISSION_DENIED' | 'UNAVAILABLE' }
  >;
  /**
   * Sandi yang pernah berhasil, dicoba sesudah antrean habis. Yang berhasil sudah dimasukkan ke antrean
   * (`credentialId`); `null` atau `PERMISSION_DENIED` = tak ada yang cocok.
   */
  readRemembered?(
    ip: string,
    brand: Brand,
    /** `false` = batch berhenti atau perangkat/alamatnya berganti: jangan kirim sandi lagi. */
    stillWanted: () => boolean,
  ): Promise<
    | { ok: true; model: string; serial: string; country: string; credentialId: number }
    | { ok: false; error: 'PERMISSION_DENIED' | 'UNAVAILABLE' }
    | null
  >;
  inject(
    req: {
      id: string;
      ip: string;
      cred: Credential;
      firmwareCode: string;
      brandId?: string;
      brand: Brand;
    },
    signal: AbortSignal,
    onProgress: (message: string) => void,
  ): Promise<{ ok: boolean; stage: 'completed' | 'failed' | 'cancelled'; message: string }>;
  events: { add(e: InjectedEvent): void; list(): InjectedEvent[]; ack(ids: string[]): void };
  newId(): string;
  /**
   * Kolam kredensial tambahan yang dibagi dengan jalur lain (mode Tunggal di proses utama). Tak diisi = engine membuat
   * kolamnya sendiri. Engine hanya memakai `add`, `entries`, `touchMany`, `prune`, `retain`, dan `count`.
   */
  credentialStore?: CredentialStore;
  /** Tak diisi = data perangkat hilang begitu barisnya dibuang. */
  deviceMemory?: DeviceMemory;
  /** Detail galat internal (bisa memuat jalur lokal): hanya untuk log proses utama, TIDAK pernah masuk snapshot. */
  logError?(scope: string, error: unknown): void;
}

export interface MultiStartConfig {
  firmwareCode: string;
  /** Identitas Merk (Data Item) yang dipakai batch ini; memilih profil bila ada lebih dari satu berdriver sama. */
  brandId?: string;
  /** Cara membaca dan meng-inject perangkat batch ini, dari profil Merk-nya; bawaan Ubiquiti. */
  brand?: Brand;
  concurrency: number;
  /**
   * Tipe batch boleh di-inject paralel (Data Item "Boleh inject paralel"). `false` = satu per satu apa pun `concurrency`.
   * Diisi proses utama dari katalognya, tak pernah dari renderer.
   */
  parallel: boolean;
  excludeIp: string;
  autoInject: boolean;
  target: MultiTarget;
  base: Credential;
}

export interface MultiEngine {
  start(cfg: MultiStartConfig): void;
  stop(): Promise<void>;
  /** Akhir umur engine (aplikasi keluar): `stop()`, membatalkan loop pembersihan kredensial, dan mengosongkan antrean. */
  dispose(): void;
  /** Pemindaian lease sekarang (Scan manual); bila sudah ada yang berjalan, menunggu yang itu. */
  scan(): Promise<void>;
  setConcurrency(n: number): void;
  setAutoInject(on: boolean): void;
  addCredential(c: Credential): void;
  addScanned(entry: ScanEntry): ScanOutcome;
  /**
   * Entri kolam diubah atau dihapus operator: penolakan pasangan-pasangan itu dilupakan. `retryId` = entri yang diubah,
   * dicoba lagi pada perangkat yang kredensialnya sudah habis.
   */
  forgetCredentials(pairs: readonly Credential[], retryId?: number): void;
  /** Serial yang sudah ada di draft (didorong renderer tiap draft berubah). */
  setRegistered(serials: string[]): void;
  /** Alasan inject ditahan oleh draft (penuh/rusak/belum termuat) atau `null`; didorong renderer. */
  setBlocked(reason: string | null): void;
  /**
   * Alasan inject ditahan oleh proses utama sendiri (unduhan bundel) atau `null`. Sumber kedua pada penahan yang sama
   * dengan `setBlocked`: menahan bila salah satu terisi, dan melepas satu tak melepas yang lain.
   */
  setHold(reason: string | null): void;
  /**
   * Alasan inject ditahan karena jaringan komputer belum sesuai bundel (fase 3) atau `null`. Sumber ketiga pada penahan yang
   * sama: unduhan bundel didahulukan, lalu jaringan, lalu draft; melepas satu tak melepas yang lain.
   */
  setNetworkHold(reason: string | null): void;
  /**
   * Antre inject satu perangkat (`ready` atau `failed` = Retry). Pada perangkat `waiting` yang kredensialnya sudah habis,
   * aksi yang sama berarti "coba ulang kredensial dari awal" (pemicu Retry manual di spek). Ditolak saat diblokir,
   * antrean dihentikan operator, atau sesi inject sebelumnya ke perangkat itu belum tertutup.
   */
  injectDevice(mac: string): void;
  /**
   * Perangkat antre kembali `ready`; yang sedang `injecting` diminta batal (menjadi `failed` "Dibatalkan"). Auto Inject
   * tak mengulang perangkat itu pada batch ini; `injectDevice` dan `injectAll` tetap boleh.
   */
  cancelDevice(mac: string): void;
  /**
   * Menyapu perangkat `ready` sekali dan mencabut penghentian antrean. Yang sudah di-inject di sesi ini atau serialnya
   * sudah terdaftar di draft dilewati (inject manual per perangkat tetap boleh).
   */
  injectAll(): void;
  /** Menghentikan antrean: yang `queued` dibatalkan, yang `injecting` dibiarkan selesai. */
  stopQueue(): void;
  /**
   * Seperti `stopQueue` lalu membatalkan juga yang `injecting`; semuanya, termasuk yang lebih dulu dijeda `stopQueue`,
   * diperlakukan seperti `cancelDevice`.
   */
  cancelAll(): void;
  /**
   * Masih ada inject yang berjalan atau antre, TERMASUK setiap sesi inject yang promise port-nya belum selesai (juga yang
   * sudah dibatalkan, lewat masa tenggang, atau milik batch yang sudah dihentikan).
   */
  isBusy(): boolean;
  /** Jumlah sesi inject yang belum tertutup, lintas batch; `serial` = yang dibuka batch tak paralel. */
  openSessions(): { total: number; serial: number };
  /** Perangkat masih punya sesi inject yang belum tertutup (juga yang sudah dibatalkan). */
  hasOpenSession(mac: string): boolean;
  /**
   * `isBusy` menjadi salah SETELAH snapshot sudah tak sibuk (sesi tertinggal akhirnya tertutup, atau `stop()` selesai
   * menunggu inject), jadi `onChange` tak memberitahunya.
   */
  onIdle(cb: () => void): () => void;
  /** Peristiwa inject sukses yang belum di-ack (bertahan setelah berhenti dan muat ulang renderer). */
  pendingEvents(): InjectedEvent[];
  ackInjected(ids: string[]): void;
  snapshot(): MultiSnapshot;
  onChange(cb: (s: MultiSnapshot) => void): () => void;
}

// --- Konstanta waktu (spek) ----------------------------------------------------------------

const GRACE_MS = 60_000;
/**
 * Sesi inject yang lebih lama dari ini pasti melewati jeda tak wajar (PC tidur): port nyata memutus sesi di 5 menit.
 * Penutupannya tak memperpanjang masa berlaku.
 */
const INJECT_CONFIRM_MS = 10 * 60_000;
const SCAN_IDLE_MS = 1000;
const SCAN_WITH_DEVICES_MS = 3000;
const SCAN_INJECTING_MS = 5000;
const LOOP_FAST_MS = 500;
const LOOP_STABLE_MS = 800;
const MAX_LOG_LINES = 100;
/** Jeda minimum antar emisi snapshot (leading + trailing): progres SSH sering datang beruntun. */
export const EMIT_MIN_INTERVAL_MS = 150;
/** Jeda sebelum perangkat yang gagal diverifikasi leasenya (jalur Auto Inject) diantre lagi. */
const AUTO_RETRY_MS = 3000;
/** Maks. percobaan ulang otomatis berturut-turut per perangkat atas verifikasi lease yang gagal (bukan retry tak berujung). */
const AUTO_RETRY_MAX = 5;
/** Jeda awal dan batas jeda menulis ulang peristiwa yang gagal tercatat (digandakan tiap gagal). */
const UNWRITTEN_RETRY_MS = 5000;
const UNWRITTEN_RETRY_MAX_MS = 60_000;
/**
 * Inject yang dibatalkan ditunggu tampilan dan `stop()` paling lama ini. Sesinya tetap dihitung terbuka (slot, `isBusy`)
 * sampai port benar-benar selesai.
 */
const INJECT_CANCEL_GRACE_MS = 30_000;
/** Sandi lebih pendek dari ini tidak disamarkan di teks (akan merusak angka/IP di baris log). */
const MIN_MASK_LENGTH = 4;

const MSG_NO_PING = 'Tidak merespon ping';
/** Batas percobaan sandi tersimpan pada perangkat yang tak menjawab. */
const REMEMBERED_ATTEMPTS = 3;
const MSG_DENIED = 'Permission denied!!!';
const MSG_ALT_EXHAUSTED = 'Jatah huruf mirip habis';
const MSG_INCOMPLETE = 'Info perangkat tidak lengkap';
const MSG_INFO_UNAVAILABLE = 'Info perangkat tidak terbaca';
const MSG_IP_CHANGED = 'IP berubah, memeriksa ulang';
const MSG_RECORD_FAILED =
  'Inject selesai tetapi hasil gagal dicatat (dicoba lagi otomatis, atau tekan Retry)';
const MSG_LEASE_RETRY = 'Gagal memeriksa lease, coba lagi';
const MSG_LEASE_GIVE_UP = 'Gagal memeriksa lease, tekan Retry';
const MSG_CANCELLED = 'Dibatalkan';
const MSG_CREDENTIAL_EXPIRED = 'Kredensial sudah kedaluwarsa, memeriksa ulang';
const MSG_CREDENTIAL_LAPSED = 'Masa berlaku password habis, tambahkan lagi kredensialnya';
const MSG_QUEUE_CANCELLED = 'Dibatalkan (masih antri)';
const MSG_READY_CANCELLED = 'Siap inject (dibatalkan; tidak diulang Auto Inject)';
const MSG_SESSION_OPEN =
  'Inject sebelumnya ke perangkat ini masih ditutup. Tunggu sebentar lalu coba lagi.';

type InfoResult = Awaited<ReturnType<MultiPorts['readInfo']>>;

interface InjectJob {
  ctl: AbortController;
  phase: 'queued' | 'injecting';
  cancelled: boolean;
  /** Diantre Auto Inject (bukan aksi operator). */
  auto: boolean;
}

interface InjectSession {
  /** Perangkat yang sesinya terbuka: selama itu tak boleh ada job inject lain untuknya. */
  mac: string;
  /** `cfg.parallel` batch yang membukanya. */
  parallel: boolean;
  /** Entri antrean yang sandinya dipakai sesi ini: tak dibuang (dan tetap disamarkan) selama sesinya terbuka. */
  credentialId: number;
  /** Pelepas slot yang ditahan karena sesinya masih terbuka setelah job selesai. */
  release: (() => void) | null;
}

interface LeaseRead {
  seq: number;
  /** `null` = galat baca. */
  leases: Lease[] | null;
}

interface Run {
  ctl: AbortController;
  cfg: MultiStartConfig;
  devices: Map<string, DeviceRecord>;
  loops: Map<string, AbortController>;
  jobs: Map<string, InjectJob>;
  tasks: Set<Promise<void>>;
  /** MAC dan serial yang sukses selama sesi ini (mencegah inject ulang otomatis; hilang saat berhenti). */
  sessionMacs: Set<string>;
  sessionSerials: Set<string>;
  /**
   * MAC yang pekerjaan injectnya dibatalkan operator pada batch ini: Auto Inject tak pernah mengulangnya, juga sesudah
   * perangkat tersambung ulang atau recordnya dibuang lalu dibuat lagi (keputusan pemilik 2026-12-03). Dilepas hanya saat
   * operator meminta inject lagi, atau injectnya ternyata sukses.
   */
  cancelledMacs: Set<string>;
  /** MAC yang pekerjaannya dijeda Stop Antrean; dikosongkan saat antrean dilanjutkan. Cancel All membatalkannya. */
  pausedMacs: Set<string>;
  readSeq: number;
  appliedSeq: number;
  /** Satu pembacaan lease segar pada satu waktu; pemindaian dan verifikasi inject bergabung ke yang sedang berjalan. */
  reading: Promise<LeaseRead> | null;
  scanError: string | null;
  queueStopped: boolean;
  /** Perangkat yang dikembalikan `ready` oleh blokir draft (nilai = diantre manual?): diantre lagi saat blokir dicabut. */
  heldByBlock: Map<string, boolean>;
  /** Perangkat dengan percobaan ulang Auto Inject terjadwal (satu per perangkat). */
  autoRetry: Set<string>;
  /** Percobaan ulang otomatis berturut-turut atas verifikasi lease yang gagal; direset saat verifikasi menjawab. */
  autoRetryCount: Map<string, number>;
}

/** Kunci pembanding serial: MAC-like tanpa pemisah dan huruf besar; lainnya sekadar huruf besar. */
function serialKey(serial: string): string {
  const mac = normalizeMac(serial);
  return mac ? mac.replace(/:/g, '') : serial.trim().toUpperCase();
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function clockText(ms: number): string {
  const t = new Date(ms);
  return `${pad2(t.getHours())}:${pad2(t.getMinutes())}:${pad2(t.getSeconds())}`;
}

const detachers = new WeakMap<AbortController, () => void>();

/**
 * Controller anak: batal bersama induknya. Listener di induk dilepas saat anak batal sendiri atau `release(anak)`
 * dipanggil (loop/job selesai), jadi tidak menumpuk di signal induk yang berumur panjang.
 */
function child(parent: AbortSignal): AbortController {
  const ctl = new AbortController();
  if (parent.aborted) {
    ctl.abort();
    return ctl;
  }
  const onAbort = (): void => ctl.abort();
  const detach = (): void => parent.removeEventListener('abort', onAbort);
  parent.addEventListener('abort', onAbort, { once: true });
  ctl.signal.addEventListener('abort', detach, { once: true });
  detachers.set(ctl, detach);
  return ctl;
}

/** Melepas anak dari induknya tanpa membatalkannya. */
function detachChild(ctl: AbortController): void {
  detachers.get(ctl)?.();
  detachers.delete(ctl);
}

/** Menunggu `p`, tetapi berhenti menunggu begitu `signal` batal (port nyata tak selalu menghormati pembatalan). */
function raceAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

export function createMultiEngine(ports: MultiPorts): MultiEngine {
  // Keadaan yang bertahan antar start/stop selama umur engine.
  let concurrency = 4;
  let autoInject = false;
  let blockedReason: string | null = null;
  let holdReason: string | null = null;
  let networkReason: string | null = null;
  let notice = '';
  const store: CredentialStore = ports.credentialStore ?? createCredentialStore(() => ports.now());
  /** Jumlah `readInfo` yang sedang berjalan per ID kredensial: entri itu tak dibuang di tengah pemakaian. */
  const reading = new Map<number, number>();
  let sweepLoopOn = false;
  /** Sesudah `dispose()`: tak ada sandi yang disimpan lagi dan tak ada batch baru. */
  let disposed = false;
  /** Hanya `dispose()` yang membatalkannya: pembersihan sengaja hidup melewati `stop()`. */
  const sweepCtl = new AbortController();
  let baseCred: Credential | null = null;
  let registered = new Set<string>();
  let run: Run | null = null;

  const listeners = new Set<(s: MultiSnapshot) => void>();
  let lastJson = '';
  let emitScheduled = false;
  let lastEmitAt = Number.NEGATIVE_INFINITY;
  let trailingPending = false;
  let emitCtl = new AbortController();
  /** Run yang sudah dihentikan tetapi inject/tugasnya belum selesai (lihat `isBusy`). */
  const draining = new Set<Run>();
  /**
   * Sesi inject yang promise port-nya belum selesai, lintas Run. Sesi yang dibatalkan tetap di sini setelah masa tenggang
   * (tampilan dan `stop()` sudah menganggapnya selesai) sampai port benar-benar selesai: ia tetap memegang slot, membuat
   * `isBusy` benar, menahan batch baru, dan menahan inject lain ke MAC yang sama (keputusan pemilik 2026-12-03). Sesi
   * yang macet menahan antrean dan perangkatnya.
   */
  const openSessions = new Set<InjectSession>();
  /** Satu penjadwal untuk semua Run, agar slot sesi yang belum tertutup ikut dihitung setelah `stop()` lalu `start()`. */
  const scheduler = createScheduler(concurrency);
  const idleListeners = new Set<() => void>();
  /** Ada pihak yang menunggu engine tak sibuk lagi tanpa perubahan snapshot yang akan memberitahunya. */
  let idleOwed = false;
  /** Penghitung monoton peristiwa `injected` yang berhasil ditulis (pemicu pencatatan di renderer). */
  let injectedSeq = 0;
  /**
   * Peristiwa yang gagal ditulis (dikunci eventId). Hidup lintas Run: tidak hilang saat perangkat dicabut atau engine
   * dihentikan; ditulis ulang otomatis (jeda bertahap) dan lewat Retry.
   */
  const unwritten = new Map<string, InjectedEvent>();
  let unwrittenLoopOn = false;
  const unwrittenCtl = new AbortController();

  /** Slot inject sebuah batch: satu-satunya gerbang semua jalur (Inject All, Auto Inject, manual, antre ulang). */
  const slotsFor = (cfg: MultiStartConfig): number => (cfg.parallel ? concurrency : 1);

  // --- Emisi snapshot ------------------------------------------------------------------------

  function snapshot(): MultiSnapshot {
    const devices = run ? [...run.devices.values()] : [];
    return {
      running: run !== null,
      blockedReason: activeBlock(),
      queueStopped: run?.queueStopped ?? false,
      autoInject,
      // Selalu pilihan operator (renderer menyimpannya); pembatasan Tipe tampil terpisah lewat `parallel`.
      concurrency,
      parallel: run?.cfg.parallel ?? true,
      devices: devices.map(toDeviceDto),
      counts: countDevices(devices),
      // Hanya yang masih berlaku, juga di sela dua pembersihan.
      credentialCount: store.count({ held: heldIds(), now: ports.now() }),
      message: run?.scanError ?? notice,
      injectedSeq,
      ...(run
        ? {
            batch: {
              ...run.cfg.target,
              firmwareCode: run.cfg.firmwareCode,
              ...(run.cfg.brandId === undefined ? {} : { brandId: run.cfg.brandId }),
            },
          }
        : {}),
    };
  }

  function flushEmit(): void {
    if (listeners.size === 0) return;
    const snap = snapshot();
    const json = JSON.stringify(snap);
    if (json === lastJson) return;
    lastJson = json;
    lastEmitAt = ports.now();
    for (const cb of [...listeners]) cb(snap);
  }

  /**
   * Digabung per rantai microtask dan ditahan paling cepat `EMIT_MIN_INTERVAL_MS` antar emisi (leading + trailing: emisi
   * pertama langsung, perubahan sesudahnya digabung menjadi satu emisi akhir). Timer trailing memakai `ports.sleep` dengan
   * signal sendiri yang dibatalkan `stop()`, jadi tak ada timer tersisa saat berhenti; engine berhenti memancar langsung.
   */
  function scheduleEmit(): void {
    if (emitScheduled || trailingPending) return;
    const wait = run ? lastEmitAt + EMIT_MIN_INTERVAL_MS - ports.now() : 0;
    if (wait > 0) {
      trailingPending = true;
      const ctl = emitCtl;
      ports.sleep(wait, ctl.signal).then(
        () => {
          if (emitCtl !== ctl) return;
          trailingPending = false;
          flushEmit();
        },
        () => {
          if (emitCtl === ctl) trailingPending = false;
        },
      );
      return;
    }
    emitScheduled = true;
    void Promise.resolve().then(() => {
      emitScheduled = false;
      flushEmit();
    });
  }

  function cancelTrailingEmit(): void {
    emitCtl.abort();
    emitCtl = new AbortController();
    trailingPending = false;
  }

  // --- Util perangkat ------------------------------------------------------------------------

  /** Menyamarkan sandi yang dikenal (pertahanan ganda; port sudah menyamarkan). */
  function mask(text: string): string {
    let out = text;
    const secrets: string[] = [];
    if (baseCred) secrets.push(baseCred.password);
    for (const c of store.entries()) {
      secrets.push(c.password);
      if (c.alternatives) secrets.push(...c.alternatives);
      if (c.original) secrets.push(c.original);
    }
    for (const secret of secrets) {
      if (secret.length >= MIN_MASK_LENGTH) out = out.split(secret).join('***');
    }
    return out;
  }

  /** Kredensial yang saat ini ditunjuk perangkat (alternatif aktif atau entri kolam/bawaan). */
  function currentCred(base: Credential, d: DeviceRecord): Credential | null {
    if (d.alternative) {
      const entry = store.entries().find((c) => c.id === d.alternative?.id);
      return entry ? { username: entry.username, password: d.alternative.password } : null;
    }
    return credentialById(d.credentialId, base, store.entries());
  }

  function log(d: DeviceRecord, text: string, lines = d.log): void {
    lines.push(`[${clockText(ports.now())}] ${mask(text)}`);
    if (lines.length > MAX_LOG_LINES) lines.splice(0, lines.length - MAX_LOG_LINES);
    scheduleEmit();
  }

  function setStatus(d: DeviceRecord, status: DeviceStatus, message: string): void {
    d.status = status;
    d.message = mask(message);
    scheduleEmit();
  }

  function setNotice(text: string): void {
    notice = mask(text);
    scheduleEmit();
  }

  /** Pesan penolakan antrean dibersihkan begitu penyebabnya dicabut (blokir dilepas, antrean dinyalakan lagi). */
  function clearNoticeIfHold(): void {
    if (notice.startsWith('Inject ditahan') || notice.startsWith('Antrian sedang dihentikan')) {
      notice = '';
      scheduleEmit();
    }
  }

  /**
   * Alasan inject ditahan: unduhan bundel dari proses utama (didahulukan, karena juga menonaktifkan Mulai di UI), jaringan
   * komputer belum sesuai (juga dari proses utama), atau blokir draft dari renderer (penuh/rusak/belum termuat). Tiga
   * sumber, satu penahan.
   */
  function activeBlock(): string | null {
    return holdReason ?? networkReason ?? blockedReason;
  }

  function live(r: Run, d: DeviceRecord, signal?: AbortSignal): boolean {
    return run === r && r.devices.get(d.mac) === d && !(signal?.aborted ?? r.ctl.signal.aborted);
  }

  function track(r: Run, p: Promise<void>): void {
    const t: Promise<void> = p
      .catch((e: unknown) => {
        if (isAbortError(e)) return;
        if (run === r) setNotice(`Galat internal: ${e instanceof Error ? e.message : String(e)}`);
      })
      .then(() => {
        r.tasks.delete(t);
      });
    r.tasks.add(t);
  }

  async function safePing(ip: string, signal: AbortSignal): Promise<boolean> {
    try {
      return await raceAbort(ports.ping(ip), signal);
    } catch (e) {
      if (isAbortError(e)) throw e;
      return false;
    }
  }

  async function safeReadInfo(
    d: DeviceRecord,
    ip: string,
    cred: Credential,
    signal: AbortSignal,
  ): Promise<InfoResult> {
    const credentialId = d.credentialId;
    reading.set(credentialId, (reading.get(credentialId) ?? 0) + 1);
    try {
      let res: InfoResult;
      try {
        res = await raceAbort(ports.readInfo(ip, cred, run?.cfg.brand ?? 'ubiquiti'), signal);
      } catch (e) {
        if (isAbortError(e)) throw e;
        res = { ok: false, error: 'UNAVAILABLE' };
      }
      // Dipakai = hasil apa pun kecuali ditolak, juga tak terbaca (perangkat reboot atau tak menjawab).
      if (res.ok || res.error !== 'PERMISSION_DENIED') markUsed(d, credentialId, res.ok);
      return res;
    } finally {
      const left = (reading.get(credentialId) ?? 1) - 1;
      if (left > 0) reading.set(credentialId, left);
      else reading.delete(credentialId);
    }
  }

  // --- Antrean kredensial tambahan -------------------------------------------------------------

  function touch(ids: ReadonlySet<number>): void {
    store.touchMany(ids, ports.now());
  }

  /** Bukti perangkatnya masih ada (pindai lease, atau ping/pembacaan yang menyambung) belum lebih tua dari masa tenggang. */
  function evidenceFresh(d: DeviceRecord): boolean {
    return ports.now() - Math.max(d.lastSeenAt, d.aliveAt) <= GRACE_MS;
  }

  /**
   * Ping berhasil. Ia hanya menyambung rantai bukti yang belum putus: sesudah PC tidur IP perangkat bisa sudah dipakai
   * perangkat lain, jadi sebelum pindai lease melihat MAC-nya lagi ping tak memperpanjang apa pun.
   */
  function noteAlive(d: DeviceRecord): void {
    if (!evidenceFresh(d)) return;
    d.aliveAt = ports.now();
    if (d.credentialHeld) touch(new Set([d.credentialId]));
  }

  /**
   * Pembacaan yang tak ditolak: perangkat memegang entrinya (juga bila sesudah itu ia bungkam). Masa berlakunya
   * disegarkan, dan pembacaan berhasil ikut menjadi bukti, hanya bila rantai buktinya belum putus; selain itu (pembacaan
   * melewati PC tidur, atau sesudahnya sebelum ada pindai) entrinya sekadar dipegang sampai pindai lease memutuskan.
   */
  function markUsed(d: DeviceRecord, credentialId: number, ok: boolean): void {
    if (d.credentialId === credentialId) d.credentialHeld = true;
    if (!evidenceFresh(d)) return;
    if (ok) d.aliveAt = ports.now();
    touch(new Set([credentialId]));
  }

  /**
   * ID yang dilindungi dari pembuangan: dipegang perangkat di daftar, sedang dipakai membaca info, atau dipakai sesi
   * inject yang belum tertutup. Dilindungi tidak sama dengan disegarkan.
   */
  function heldIds(): Set<number> {
    const ids = new Set(reading.keys());
    for (const session of openSessions) ids.add(session.credentialId);
    for (const d of run?.devices.values() ?? []) {
      if (d.credentialHeld) ids.add(d.credentialId);
    }
    return ids;
  }

  /** Pindah ke entri berikutnya; `false` = antrean sudah habis. */
  function advanceCredential(d: DeviceRecord): boolean {
    // Entri yang sudah lewat masa tetapi belum tersapu tak boleh dipilih.
    sweepCredentials();
    const next = nextCredentialId(Math.max(d.credentialId, d.rejectedUpTo), store.entries());
    if (next === null) return false;
    d.credentialId = next;
    d.credentialHeld = false;
    d.currentRejected = false;
    return true;
  }

  /** Perangkat mulai lagi: tanda tentang entri yang ditunjuk dan habisnya antrean dibersihkan. */
  function clearCredentialFlags(d: DeviceRecord): void {
    d.credentialLost = false;
    d.credentialsLapsed = false;
    d.credentialsExhausted = false;
  }

  /** Sesudah `dispose()` hanya sandi yang masih dipakai sesi terbuka yang disimpan (untuk menyamarkan keluarannya). */
  function dropUnusedCredentials(): void {
    const open = new Set([...openSessions].map((session) => session.credentialId));
    store.retain(open);
  }

  function sweepCredentials(): void {
    if (store.prune(heldIds(), ports.now())) scheduleEmit();
  }

  /** Satu loop pembersihan selama antrean berisi, juga saat batch tak berjalan. */
  function ensureSweepLoop(): void {
    if (sweepLoopOn || store.entries().length === 0) return;
    sweepLoopOn = true;
    void (async () => {
      try {
        while (store.entries().length > 0) {
          await ports.sleep(CREDENTIAL_SWEEP_MS, sweepCtl.signal);
          sweepCredentials();
        }
      } catch {
        // Dibatalkan.
      } finally {
        sweepLoopOn = false;
      }
    })();
  }

  /** Hanya perangkat yang infonya pernah terbaca: sisanya tak punya data untuk diingat. */
  function remember(r: Run): void {
    const read = [...r.devices.values()].filter((d) => d.serial !== '');
    ports.deviceMemory?.save(
      read.map(({ mac, model, serial, country, log, sshLog }) => ({
        mac,
        model,
        serial,
        country,
        log: [...log],
        sshLog: [...sshLog],
      })),
    );
  }

  // --- Pemindaian lease ----------------------------------------------------------------------

  function abortJob(job: InjectJob): void {
    job.cancelled = true;
    job.ctl.abort();
  }

  /**
   * Menerapkan hasil lease ke registri. `seq` = urutan pemanggilan `readLeases`; hasil yang lebih lama dari yang sudah
   * diterapkan dibuang (pemindaian lambat tak boleh menimpa pembacaan yang lebih baru).
   */
  function applyLeases(r: Run, leases: readonly Lease[], seq: number): void {
    if (seq < r.appliedSeq) return;
    r.appliedSeq = seq;
    const now = ports.now();
    // Dicatat sebelum rekonsiliasi: IP yang berganti mereset catatan perangkatnya.
    const holders = [...r.devices.values()]
      .filter((d) => d.credentialHeld)
      .map((d) => ({ mac: d.mac, credentialId: d.credentialId }));
    remember(r);
    const before = new Map<string, DeviceStatus>();
    for (const [mac, d] of r.devices) before.set(mac, d.status);
    const res = reconcileLeases([...r.devices.values()], leases, now, {
      excludeIp: r.cfg.excludeIp,
      graceMs: GRACE_MS,
    });
    const next = new Map<string, DeviceRecord>();
    for (const rec of res.devices) {
      const existing = r.devices.get(rec.mac);
      if (existing) {
        Object.assign(existing, rec);
        next.set(rec.mac, existing);
      } else {
        next.set(rec.mac, rec);
      }
    }
    r.devices = next;

    // Hanya pemegang yang terlihat di pindai segar ini yang disegarkan: yang dicabut (juga selama PC tidur) tidak.
    const seen = new Set<number>();
    for (const { mac, credentialId } of holders) {
      const d = next.get(mac);
      if (d?.lastSeenAt !== now) continue;
      seen.add(credentialId);
    }
    touch(seen);

    for (const mac of res.removed) {
      r.loops.get(mac)?.abort();
      r.loops.delete(mac);
      r.heldByBlock.delete(mac);
      r.autoRetry.delete(mac);
      r.autoRetryCount.delete(mac);
      const job = r.jobs.get(mac);
      if (job) abortJob(job);
    }
    for (const mac of res.added) {
      const d = next.get(mac);
      if (!d) continue;
      if (r.sessionMacs.has(mac)) d.injectedThisSession = true;
      const kept = ports.deviceMemory?.get(mac);
      if (kept) {
        // Field disebut satu per satu: isi berkas tak boleh menimpa status atau kredensial.
        d.model = kept.model;
        d.serial = kept.serial;
        d.country = kept.country;
        d.log = kept.log.slice(-MAX_LOG_LINES);
        d.sshLog = kept.sshLog.slice(-MAX_LOG_LINES);
      }
      log(d, `Perangkat terdeteksi (${d.ip})`);
      const ctl = child(r.ctl.signal);
      r.loops.set(mac, ctl);
      track(r, deviceLoop(r, d, ctl));
    }
    for (const mac of res.ipChanged) {
      const d = next.get(mac);
      if (!d) continue;
      if (d.status === 'waiting') d.message = MSG_IP_CHANGED;
      log(d, `IP berubah menjadi ${d.ip}`);
    }
    for (const d of next.values()) {
      const prev = before.get(d.mac);
      if (prev !== undefined && prev !== 'disconnected' && d.status === 'disconnected') {
        d.pingable = false;
        log(d, d.message);
      } else if (prev === 'disconnected' && d.status !== 'disconnected') {
        log(d, 'Terhubung kembali');
      }
      // Job yang masih antre untuk perangkat yang tak lagi `queued` (IP berubah, terputus) dibatalkan; status sudah
      // diatur registri, jadi jalur batal job tidak boleh menimpanya.
      const job = r.jobs.get(d.mac);
      if (job && job.phase === 'queued' && d.status !== 'queued') abortJob(job);
    }
    scheduleEmit();
  }

  /**
   * Satu pembacaan lease segar pada satu waktu (spek Risiko: satu pemindaian pada satu waktu): panggilan yang datang saat
   * pembacaan sedang berjalan bergabung ke yang itu. Hasil diterapkan ke registri SEKALI, di sini. Menolak `AbortError`
   * bila engine berhenti.
   */
  function readLeasesShared(r: Run): Promise<LeaseRead> {
    if (r.reading) return r.reading;
    const p = (async (): Promise<LeaseRead> => {
      const seq = ++r.readSeq;
      let leases: Lease[] | null;
      try {
        leases = await raceAbort(ports.readLeases(), r.ctl.signal);
      } catch (e) {
        if (isAbortError(e)) throw e;
        leases = null;
      }
      if (run === r) {
        if (leases === null) {
          r.scanError = 'Gagal membaca DHCP lease dari router';
          scheduleEmit();
        } else {
          r.scanError = null;
          applyLeases(r, leases, seq);
        }
      }
      return { seq, leases };
    })().finally(() => {
      r.reading = null;
    });
    r.reading = p;
    return p;
  }

  async function scanOnce(r: Run): Promise<void> {
    try {
      await readLeasesShared(r);
    } catch (e) {
      if (!isAbortError(e)) throw e;
    }
  }

  function scanInterval(r: Run): number {
    let injecting = false;
    for (const d of r.devices.values()) {
      if (d.status === 'injecting') injecting = true;
    }
    if (injecting) return SCAN_INJECTING_MS;
    return r.devices.size > 0 ? SCAN_WITH_DEVICES_MS : SCAN_IDLE_MS;
  }

  async function scanLoop(r: Run): Promise<void> {
    while (!r.ctl.signal.aborted) {
      await scanOnce(r);
      await ports.sleep(scanInterval(r), r.ctl.signal);
    }
  }

  // --- Loop per perangkat (L4.4) -------------------------------------------------------------

  async function deviceLoop(r: Run, d: DeviceRecord, ctl: AbortController): Promise<void> {
    const signal = ctl.signal;
    try {
      while (live(r, d, signal)) {
        const wait = await deviceStep(r, d, signal);
        await ports.sleep(wait, signal);
      }
    } catch (e) {
      if (!isAbortError(e)) throw e;
    } finally {
      detachChild(ctl);
    }
  }

  /** Satu putaran loop; mengembalikan lama jeda berikutnya. */
  async function deviceStep(r: Run, d: DeviceRecord, signal: AbortSignal): Promise<number> {
    const st = d.status;
    if (
      st === 'pinging' ||
      st === 'fetching_info' ||
      st === 'queued' ||
      st === 'injecting' ||
      st === 'disconnected'
    ) {
      return LOOP_FAST_MS;
    }
    const ip = d.ip;
    // Antrean sudah habis (semua ditolak, atau masa berlaku entrinya habis): tak dibaca lagi sampai ada pemicu.
    const done = st === 'waiting' && (d.credentialsExhausted || d.credentialsLapsed);
    let expected: DeviceStatus = st;
    // Percobaan ulang atas kegagalan yang sudah ditandai (tak merespon, info tak lengkap/tak terbaca) dijalankan
    // "diam" tanpa mengedipkan status tiap putaran; `pinging`/`fetching_info` hanya tampil pada percobaan pertama.
    const retrying =
      st === 'waiting' &&
      (d.message === MSG_NO_PING ||
        d.message === MSG_INCOMPLETE ||
        d.message === MSG_INFO_UNAVAILABLE);
    const quietFetch =
      st === 'waiting' && (d.message === MSG_INCOMPLETE || d.message === MSG_INFO_UNAVAILABLE);
    if (st === 'waiting' && !done && !retrying) {
      setStatus(d, 'pinging', 'Ping...');
      expected = 'pinging';
    }
    const ok = await safePing(ip, signal);
    if (!live(r, d, signal) || d.ip !== ip || d.status !== expected) return LOOP_FAST_MS;
    if (ok) noteAlive(d);
    if (d.pingable !== ok) {
      d.pingable = ok;
      scheduleEmit();
    }

    if (!ok) {
      // `success` tetap `success` (perangkat reboot setelah inject; menurunkannya membuka jalan inject ulang).
      if (expected === 'pinging' || st === 'ready' || st === 'failed') {
        setStatus(d, 'waiting', MSG_NO_PING);
        log(d, MSG_NO_PING);
      }
      return LOOP_FAST_MS;
    }

    switch (d.status) {
      case 'success':
        await refreshInfo(r, d, ip, signal);
        return LOOP_STABLE_MS;
      case 'ready':
      case 'failed':
        return LOOP_STABLE_MS;
      default:
        if (done) return LOOP_FAST_MS;
        await processDevice(r, d, ip, signal, quietFetch);
        return LOOP_FAST_MS;
    }
  }

  async function refreshInfo(
    r: Run,
    d: DeviceRecord,
    ip: string,
    signal: AbortSignal,
  ): Promise<void> {
    const cred = currentCred(r.cfg.base, d);
    if (!cred) return;
    const res = await safeReadInfo(d, ip, cred, signal);
    if (!live(r, d, signal) || d.ip !== ip || d.status !== 'success' || !res.ok) return;
    // Pembacaan ulang berkala (tiap 800 ms) hanya memicu emisi bila ada yang benar-benar berubah.
    let changed = false;
    if (res.model && res.model !== d.model) {
      d.model = res.model;
      changed = true;
    }
    if (res.serial && res.serial !== d.serial) {
      d.serial = res.serial;
      changed = true;
    }
    if (res.country && res.country !== d.country) {
      d.country = res.country;
      changed = true;
    }
    if (changed) scheduleEmit();
  }

  /** Dari `waiting`: baca info dengan kredensial berurutan, lalu `ready` (dan Auto Inject bila memenuhi syarat). */
  async function processDevice(
    r: Run,
    d: DeviceRecord,
    ip: string,
    signal: AbortSignal,
    quiet: boolean,
  ): Promise<void> {
    const expected: DeviceStatus = quiet ? 'waiting' : 'fetching_info';
    if (!quiet) setStatus(d, 'fetching_info', 'Cek info...');
    let found: InfoResult | null = null;
    // Antrean dulu, lalu sandi tersimpan, baru alternatif huruf mirip; entri utama yang baru masuk tetap didahulukan.
    for (;;) {
      found = await readQueue(
        r.cfg.base,
        d,
        ip,
        signal,
        () => live(r, d, signal) && d.status === expected,
      );
      if (!live(r, d, signal) || d.ip !== ip || d.status !== expected) return;
      if (found) break;
      // Baris yang disunting operator bisa ber-ID di bawah titik antrean: dicoba sebelum lanjut.
      sweepCredentials();
      const fresh = store.entries().find((c) => !d.memory.rejected.has(pairKey(c)));
      if (fresh) {
        d.credentialId = fresh.id;
        d.credentialHeld = false;
        d.currentRejected = false;
        continue;
      }
      if (!d.rememberedRejected) {
        found = await safeReadRemembered(r, d, ip, signal);
        if (!live(r, d, signal) || d.ip !== ip || d.status !== expected) return;
        if (found?.ok) break;
        // Ditandai lebih dulu: entri baru di bawah tak boleh mengulang sandi tersimpan yang sudah ditolak.
        const silent = found?.ok === false && found.error === 'UNAVAILABLE';
        if (!silent) d.rememberedRejected = true;
        // Entri yang ditambahkan selagi itu dicoba dulu.
        if (advanceCredential(d)) {
          found = null;
          continue;
        }
        // Perangkat tak menjawab: dibatasi, agar tak dibanjiri login.
        if (silent) {
          d.rememberedFailures += 1;
          if (d.rememberedFailures < REMEMBERED_ATTEMPTS) break;
          found = null;
          break;
        }
        found = null;
      }
      // Alternatif huruf mirip (lintas baris bergiliran, maksimal 6 percobaan per sesi IP).
      sweepCredentials();
      const alt = store.nextAlternative(d.memory.rejected);
      if (!alt) break;
      if (d.memory.alternatives >= ALTERNATIVE_ATTEMPTS_MAX) {
        d.credentialsExhausted = true;
        setWaiting(d, MSG_ALT_EXHAUSTED);
        return;
      }
      d.credentialId = alt.id;
      d.alternative = { id: alt.id, password: alt.password };
      d.credentialHeld = false;
      store.report(alt.id, alt.password, 'trying', undefined, alt.username);
      const altRes = await safeReadInfo(
        d,
        ip,
        { username: alt.username, password: alt.password },
        signal,
      ).catch((e: unknown) => {
        // Stop atau batal: tanda "Dicoba" tak boleh tertinggal.
        store.report(alt.id, alt.password, 'released', undefined, alt.username);
        d.alternative = null;
        throw e;
      });
      if (!live(r, d, signal) || d.ip !== ip || d.status !== expected) {
        store.report(alt.id, alt.password, 'released', undefined, alt.username);
        d.alternative = null;
        return;
      }
      if (altRes.ok) {
        // Promosikan password alternatif di kolam dulu sebelum `d.alternative` dikosongkan.
        store.report(
          alt.id,
          alt.password,
          'success',
          altRes.serial.trim() || undefined,
          alt.username,
        );
        d.alternative = null;
        d.currentRejected = false;
        d.credentialHeld = true;
        found = altRes;
        break;
      }
      if (altRes.error === 'UNAVAILABLE') {
        store.report(alt.id, alt.password, 'released', undefined, alt.username);
        d.alternative = null;
        found = altRes;
        break;
      }
      d.memory.rejected.add(pairKey({ username: alt.username, password: alt.password }));
      d.memory.alternatives += 1;
      store.report(alt.id, alt.password, 'rejected', undefined, alt.username);
      d.credentialHeld = false;
      d.alternative = null;
      if (advanceCredential(d)) {
        found = null;
        continue;
      }
      found = null;
    }
    if (!found || (!found.ok && found.error === 'PERMISSION_DENIED')) {
      endOfQueue(d);
      return;
    }
    if (!found.ok) {
      setWaiting(d, MSG_INFO_UNAVAILABLE);
      return;
    }
    d.credentialLost = false;
    const model = found.model.trim();
    const serial = found.serial.trim();
    if (serial === '' || model === '') {
      setWaiting(d, MSG_INCOMPLETE);
      return;
    }
    d.model = model;
    d.serial = serial;
    d.country = found.country;
    d.credentialsExhausted = false;
    const key = serialKey(serial);
    d.alreadyRegistered = registered.has(key);
    if (r.sessionSerials.has(key)) d.injectedThisSession = true;
    setStatus(d, 'ready', readyMessage(r, d));
    log(d, d.message);
    maybeAutoInject(r, d);
  }

  /** Antrean dari `credentialId` ke atas; `null` = semuanya ditolak. `UNAVAILABLE` menghentikan penelusuran. */
  async function readQueue(
    base: Credential,
    d: DeviceRecord,
    ip: string,
    signal: AbortSignal,
    current: () => boolean,
  ): Promise<InfoResult | null> {
    for (;;) {
      // Dicek di titik pakai: loop perangkat bisa bangun (sesudah PC tidur) sebelum pembersihan berkala.
      sweepCredentials();
      if (d.currentRejected) {
        if (advanceCredential(d)) continue;
        return null;
      }
      const cred = currentCred(base, d);
      if (!cred) {
        // Entri yang ditunjuk sudah dibuang: lanjut ke ID berikutnya, dan ingat bahwa perangkat tak menolaknya.
        d.credentialLost = true;
        if (advanceCredential(d)) continue;
        return null;
      }
      if (d.memory.rejected.has(pairKey(cred))) {
        d.currentRejected = true;
        d.rejectedUpTo = Math.max(d.rejectedUpTo, d.credentialId);
        if (advanceCredential(d)) continue;
        return null;
      }
      const id = d.credentialId;
      if (id > 0) store.report(id, cred.password, 'trying', undefined, cred.username);
      const res = await safeReadInfo(d, ip, cred, signal).catch((e: unknown) => {
        if (id > 0) store.report(id, cred.password, 'released', undefined, cred.username);
        throw e;
      });
      if (!current() || d.ip !== ip) {
        if (d.credentialId > 0)
          store.report(d.credentialId, cred.password, 'released', undefined, cred.username);
        return res;
      }
      if (res.ok) {
        if (d.credentialId > 0) {
          store.report(
            d.credentialId,
            cred.password,
            'success',
            res.serial.trim() || undefined,
            cred.username,
          );
        }
        return res;
      }
      if (res.error !== 'PERMISSION_DENIED') {
        if (d.credentialId > 0)
          store.report(d.credentialId, cred.password, 'released', undefined, cred.username);
        return res;
      }
      // Pegangan lepas; penolakan tidak memperpanjang masa berlaku.
      d.memory.rejected.add(pairKey(cred));
      if (d.credentialId > 0)
        store.report(d.credentialId, cred.password, 'rejected', undefined, cred.username);
      d.credentialHeld = false;
      d.currentRejected = true;
      d.rejectedUpTo = Math.max(d.rejectedUpTo, d.credentialId);
    }
  }

  async function safeReadRemembered(
    r: Run,
    d: DeviceRecord,
    ip: string,
    signal: AbortSignal,
  ): Promise<InfoResult | null> {
    if (!ports.readRemembered) return null;
    try {
      const res = await raceAbort(
        ports.readRemembered(
          ip,
          r.cfg.brand ?? 'ubiquiti',
          () => live(r, d, signal) && d.ip === ip,
        ),
        signal,
      );
      if (res?.ok && live(r, d, signal) && d.ip === ip) {
        d.credentialId = res.credentialId;
        d.currentRejected = false;
        d.rememberedFailures = 0;
        markUsed(d, res.credentialId, true);
        ensureSweepLoop();
        // Entri baru di antrean: perangkat lain yang sudah habis mencobanya juga.
        retryExhausted(res.credentialId);
      }
      return res;
    } catch (e) {
      if (isAbortError(e)) throw e;
      return { ok: false, error: 'UNAVAILABLE' };
    }
  }

  /** Perangkat yang kredensialnya habis dicoba lagi, mulai dari entri `id` saja. */
  function retryExhausted(id: number): void {
    const entry = store.entries().find((c) => c.id === id);
    for (const d of run?.devices.values() ?? []) {
      const done = d.credentialsExhausted || d.credentialsLapsed;
      if (d.status !== 'waiting' || !done) continue;
      // Tak ada yang baru untuk dicoba (stiker yang sama terus terbaca): status dan log dibiarkan.
      if (
        entry &&
        d.memory.rejected.has(pairKey(entry)) &&
        (d.memory.alternatives >= ALTERNATIVE_ATTEMPTS_MAX ||
          store.nextAlternative(d.memory.rejected) === null)
      ) {
        continue;
      }
      // Hanya entri ini (dan yang lebih baru) yang dicoba; yang sudah ditolak tidak diulang.
      d.credentialId = id;
      d.credentialHeld = false;
      d.currentRejected = false;
      d.alternative = null;
      d.rememberedFailures = 0;
      clearCredentialFlags(d);
      d.message = MSG_WAITING;
    }
  }

  /** `waiting` dengan alasan; baris log hanya ditulis saat alasan berubah (percobaan ulang tak membanjiri log). */
  function setWaiting(d: DeviceRecord, message: string): void {
    const changed = d.message !== message;
    setStatus(d, 'waiting', message);
    if (changed) log(d, message);
  }

  /**
   * Antrean habis. Bila ada entri yang dibuang di tengah jalan, perangkat tak dianggap sudah mencoba semua password:
   * pesannya masa berlaku, bukan penolakan, dan tak ada password lain yang dipakai diam-diam.
   */
  function endOfQueue(d: DeviceRecord): void {
    const message = d.credentialLost ? MSG_CREDENTIAL_LAPSED : MSG_DENIED;
    if (d.credentialLost) d.credentialsLapsed = true;
    else d.credentialsExhausted = true;
    setStatus(d, 'waiting', message);
    log(d, message);
  }

  function readyMessage(r: Run, d: DeviceRecord): string {
    if (d.alreadyRegistered) return 'Siap inject (SN sudah terdaftar)';
    return r.cancelledMacs.has(d.mac) ? MSG_READY_CANCELLED : 'Siap inject';
  }

  /** Auto Inject hanya untuk perangkat yang belum terdaftar, belum di-inject pada sesi ini, dan tak dibatalkan operator. */
  function autoEligible(r: Run, d: DeviceRecord): boolean {
    return (
      autoInject &&
      activeBlock() === null &&
      !r.queueStopped &&
      d.status === 'ready' &&
      !d.alreadyRegistered &&
      !d.injectedThisSession &&
      !r.cancelledMacs.has(d.mac)
    );
  }

  function maybeAutoInject(r: Run, d: DeviceRecord): void {
    if (autoEligible(r, d)) queueDevice(r, d, false);
  }

  // --- Antrean dan eksekusi inject (L4.5) -----------------------------------------------------

  function backToReady(d: DeviceRecord, message: string): void {
    setStatus(d, 'ready', message);
    log(d, message);
  }

  /**
   * Memasukkan perangkat ke antrean. `manual` = aksi operator (menulis pesan bila ditolak; Auto Inject diam).
   * Mengembalikan `true` bila job dibuat.
   */
  function queueDevice(r: Run, d: DeviceRecord, manual: boolean): boolean {
    if (d.status !== 'ready' && d.status !== 'failed') return false;
    if (r.jobs.has(d.mac)) return false;
    const block = activeBlock();
    if (block !== null) {
      if (manual) setNotice(`Inject ditahan: ${block}`);
      return false;
    }
    if (r.queueStopped) {
      if (manual) setNotice('Antrian sedang dihentikan operator');
      return false;
    }
    // Satu sesi per perangkat, lintas batch: dua skrip tak boleh berjalan bersamaan di satu perangkat. Auto Inject diam
    // dan menyapunya lagi saat sesi itu tertutup (`afterSessionClosed`).
    if (hasOpenSession(d.mac)) {
      if (manual && d.message !== MSG_SESSION_OPEN) {
        setStatus(d, d.status, MSG_SESSION_OPEN);
        log(d, MSG_SESSION_OPEN);
      }
      return false;
    }
    if (manual && d.alreadyRegistered) {
      log(d, 'SN sudah terdaftar di draft; inject manual dilanjutkan');
    }
    r.heldByBlock.delete(d.mac);
    if (manual) r.autoRetryCount.delete(d.mac);
    const job: InjectJob = {
      ctl: child(r.ctl.signal),
      phase: 'queued',
      cancelled: false,
      auto: !manual,
    };
    r.jobs.set(d.mac, job);
    setStatus(d, 'queued', 'Antri');
    log(d, 'Masuk antrean inject');
    track(r, runInject(r, d, job));
    return true;
  }

  /** Job masih relevan: engine sama, record sama, tak dibatalkan. */
  function jobAlive(r: Run, d: DeviceRecord, job: InjectJob): boolean {
    return run === r && r.devices.get(d.mac) === d && !job.cancelled && !job.ctl.signal.aborted;
  }

  /**
   * Mencocokkan IP perangkat dengan lease TERBARU (Review Focus 1: dua MAC bertukar IP tidak boleh membuat inject
   * salah sasaran). Keputusan diambil dari daftar lease segar itu sendiri, bukan dari hasil rekonsiliasi (yang dapat
   * dibuang karena usang). Hasil pembacaan tetap diterapkan agar status perangkat konsisten.
   */
  async function verifyLease(
    r: Run,
    d: DeviceRecord,
    ip: string,
  ): Promise<'ok' | 'moved' | 'unknown'> {
    // Bergabung ke pembacaan yang sedang berjalan (satu sesi SSH untuk semua inject yang menunggu verifikasi).
    const { leases } = await readLeasesShared(r);
    if (leases === null) return 'unknown';
    const usable = leases.filter((l) => !(r.cfg.excludeIp !== '' && l.ip === r.cfg.excludeIp));
    const mine = usable.find((l) => l.mac === d.mac);
    if (!mine || mine.ip !== ip) return 'moved';
    if (usable.some((l) => l.ip === ip && l.mac !== d.mac)) return 'moved';
    return 'ok';
  }

  /** Memberi tahu pendengar `onIdle` bila ada yang menunggu dan engine kini benar-benar tak sibuk. */
  function notifyIfIdle(): void {
    if (!idleOwed || engine.isBusy()) return;
    idleOwed = false;
    for (const cb of [...idleListeners]) cb();
  }

  function hasOpenSession(mac: string): boolean {
    for (const session of openSessions) if (session.mac === mac) return true;
    return false;
  }

  /** Sesi tertutup: perangkatnya, di batch yang KINI berjalan, boleh diproses lagi. */
  function afterSessionClosed(mac: string): void {
    const r = run;
    const d = r?.devices.get(mac);
    if (!r || !d) return;
    if (d.message === MSG_SESSION_OPEN) {
      setStatus(d, d.status, d.status === 'ready' ? readyMessage(r, d) : MSG_CANCELLED);
    }
    maybeAutoInject(r, d);
  }

  /** Mencatat sesi inject sampai promise port-nya selesai (berhasil maupun melempar). */
  function openSession(
    p: Promise<unknown>,
    mac: string,
    parallel: boolean,
    credentialId: number,
  ): InjectSession {
    const session: InjectSession = { mac, parallel, credentialId, release: null };
    const openedAt = ports.now();
    openSessions.add(session);
    const close = (): void => {
      // Masa berlaku dihitung sesudah inject. Sesi berumur tak wajar melewati PC tidur dan tak memperpanjang apa pun.
      if (ports.now() - openedAt < INJECT_CONFIRM_MS) touch(new Set([credentialId]));
      openSessions.delete(session);
      if (disposed) dropUnusedCredentials();
      // `release` terisi hanya bila job-nya sudah selesai lebih dulu (sesi tertinggal).
      session.release?.();
      // Juga bila tertutup di dalam masa tenggang: batch baru (stop lalu start) bisa sudah menahan perangkat ini.
      // Di batch pemilik sesi, status `injecting` membuat sapuan ini tak berbuat apa-apa.
      afterSessionClosed(mac);
      notifyIfIdle();
    };
    p.then(close, close);
    return session;
  }

  async function runInject(r: Run, d: DeviceRecord, job: InjectJob): Promise<void> {
    const mac = d.mac;
    const ip = d.ip;
    let release: (() => void) | null = null;
    let session: InjectSession | null = null;
    try {
      try {
        release = await scheduler.acquire(job.ctl.signal);
      } catch (e) {
        if (isAbortError(e)) return; // status sudah diatur pembatal
        throw e;
      }
      if (!jobAlive(r, d, job) || d.status !== 'queued') return;
      if (activeBlock() !== null) {
        holdForBlock(r, d, job);
        return;
      }

      let check: 'ok' | 'moved' | 'unknown';
      try {
        // Pembacaan bersama tak boleh membuat job ini menunggu setelah dibatalkan (port nyata tak selalu menghormati abort).
        check = await raceAbort(verifyLease(r, d, ip), job.ctl.signal);
      } catch (e) {
        if (isAbortError(e)) return;
        throw e;
      }
      if (!jobAlive(r, d, job) || d.status !== 'queued') return;
      if (check !== 'unknown') r.autoRetryCount.delete(mac);
      if (check === 'moved') {
        // Registri sudah mengatur status bila lease berubah/hilang; sisanya (mis. IP kembar) kembali memeriksa ulang.
        setStatus(d, 'waiting', MSG_IP_CHANGED);
        log(d, MSG_IP_CHANGED);
        return;
      }
      if (check === 'unknown') {
        // Auto Inject tak akan menyapu perangkat ini lagi sendiri: coba lagi setelah jeda, dengan batas jumlah
        // percobaan berturut-turut (bukan retry tak berujung); setelah itu operator menekan Retry.
        const attempts = (r.autoRetryCount.get(mac) ?? 0) + 1;
        if (job.auto && attempts < AUTO_RETRY_MAX) {
          r.autoRetryCount.set(mac, attempts);
          backToReady(d, MSG_LEASE_RETRY);
          scheduleAutoRetry(r, d);
        } else {
          backToReady(d, job.auto ? MSG_LEASE_GIVE_UP : MSG_LEASE_RETRY);
        }
        return;
      }
      if (activeBlock() !== null) {
        holdForBlock(r, d, job);
        return;
      }

      const cred = currentCred(r.cfg.base, d);
      if (!cred) {
        // Pengaman: entri yang dipegang tak pernah dibuang. Bila toh hilang, jangan memakai kredensial lain (juga bukan
        // bawaan): periksa ulang dari awal.
        d.credentialId = 0;
        d.credentialHeld = false;
        d.alternative = null;
        setStatus(d, 'waiting', MSG_WAITING);
        log(d, MSG_CREDENTIAL_EXPIRED);
        return;
      }
      const usedCredentialId = d.credentialId;
      const usedPassword = cred.password;
      const usedUsername = cred.username;
      job.phase = 'injecting';
      setStatus(d, 'injecting', 'Inject...');
      d.sshLog = [];
      log(d, `Proses inject dimulai (${ip})`);
      if (usedCredentialId > 0)
        store.report(usedCredentialId, usedPassword, 'trying', undefined, usedUsername);
      let result: Awaited<ReturnType<MultiPorts['inject']>>;
      try {
        const pending = ports.inject(
          {
            id: ports.newId(),
            ip,
            cred,
            firmwareCode: r.cfg.firmwareCode,
            ...(r.cfg.brandId === undefined ? {} : { brandId: r.cfg.brandId }),
            brand: r.cfg.brand ?? 'ubiquiti',
          },
          job.ctl.signal,
          (message) => {
            if (r.devices.get(mac) !== d || d.status !== 'injecting') return;
            d.message = mask(message);
            log(d, message, d.sshLog);
          },
        );
        // Didaftarkan sebelum `injectWithGrace`: saat hasil biasa sampai di bawah, sesinya sudah tercatat tertutup.
        session = openSession(pending, mac, r.cfg.parallel, usedCredentialId);
        result = await injectWithGrace(pending, job.ctl.signal);
      } catch (e) {
        const cancelled = isAbortError(e) || job.cancelled || job.ctl.signal.aborted;
        result = {
          ok: false,
          stage: cancelled ? 'cancelled' : 'failed',
          message: cancelled ? 'Dibatalkan' : e instanceof Error ? e.message : 'Inject gagal',
        };
      }
      if (usedCredentialId > 0) {
        if (result.ok && result.stage === 'completed') {
          const serial = d.serial.trim() || undefined;
          store.report(usedCredentialId, usedPassword, 'success', serial, usedUsername);
        } else {
          store.report(usedCredentialId, usedPassword, 'released', undefined, usedUsername);
        }
      }
      finishInject(r, d, job, result);
    } finally {
      if (r.jobs.get(mac) === job) r.jobs.delete(mac);
      detachChild(job.ctl);
      if (session && openSessions.has(session)) {
        // Masa tenggang lewat tetapi sesinya masih terbuka: slot baru dilepas saat port benar-benar selesai.
        session.release = release;
        idleOwed = true;
      } else {
        release?.();
      }
    }
  }

  /**
   * Menunggu hasil inject untuk TAMPILAN. Setelah dibatalkan, port diberi `INJECT_CANCEL_GRACE_MS` untuk menyelesaikan
   * diri; selewatnya perangkat ditandai "Dibatalkan" dan `stop()` boleh kembali (hasil yang datang kemudian diabaikan).
   * Sesinya sendiri tetap tercatat terbuka (`openSessions`) sampai port selesai.
   */
  function injectWithGrace(
    p: Promise<Awaited<ReturnType<MultiPorts['inject']>>>,
    signal: AbortSignal,
  ): Promise<Awaited<ReturnType<MultiPorts['inject']>>> {
    return new Promise((resolve, reject) => {
      let graceCtl: AbortController | null = null;
      const startGrace = (): void => {
        if (graceCtl) return;
        const ctl = new AbortController();
        graceCtl = ctl;
        ports.sleep(INJECT_CANCEL_GRACE_MS, ctl.signal).then(
          () => resolve({ ok: false, stage: 'cancelled', message: 'Dibatalkan' }),
          () => undefined,
        );
      };
      const cleanup = (): void => {
        signal.removeEventListener('abort', startGrace);
        graceCtl?.abort();
      };
      if (signal.aborted) startGrace();
      else signal.addEventListener('abort', startGrace, { once: true });
      p.then(
        (value) => {
          cleanup();
          resolve(value);
        },
        (error: unknown) => {
          cleanup();
          reject(error);
        },
      );
    });
  }

  /** Perangkat kembali `ready` karena penahan; diantre lagi (dengan asal yang sama) saat penahan dicabut. */
  function holdForBlock(r: Run, d: DeviceRecord, job: InjectJob): void {
    r.heldByBlock.set(d.mac, !job.auto);
    backToReady(d, `Ditahan: ${activeBlock() ?? 'draft'}`);
  }

  function scheduleAutoRetry(r: Run, d: DeviceRecord): void {
    if (r.autoRetry.has(d.mac)) return;
    r.autoRetry.add(d.mac);
    track(
      r,
      (async () => {
        try {
          await ports.sleep(AUTO_RETRY_MS, r.ctl.signal);
        } finally {
          r.autoRetry.delete(d.mac);
        }
        if (live(r, d)) maybeAutoInject(r, d);
      })(),
    );
  }

  function finishInject(
    r: Run,
    d: DeviceRecord,
    job: InjectJob,
    result: Awaited<ReturnType<MultiPorts['inject']>>,
  ): void {
    if (result.ok && result.stage === 'completed') {
      const event: InjectedEvent = {
        eventId: ports.newId(),
        mac: d.mac,
        serial: d.serial,
        model: d.model,
        injectedAt: new Date(ports.now()).toISOString(),
        target: { ...r.cfg.target },
      };
      // Sesi menandai perangkat ini sebelum apa pun: inject ulang otomatis tak boleh terjadi walau pencatatan gagal.
      r.sessionMacs.add(d.mac);
      r.sessionSerials.add(serialKey(d.serial));
      d.injectedThisSession = true;
      // Negara pra-skrip bukan bukti: kosongkan, diisi lagi hanya oleh pembacaan sesudah inject (`refreshInfo`).
      d.country = '';
      // Sukses mengalahkan pembatalan yang terlambat; inject ulang otomatis tetap dijaga himpunan sesi di atas.
      r.cancelledMacs.delete(d.mac);
      // Ditulis SEBELUM status `success` terlihat, jadi renderer tak pernah melihat "Selesai" tanpa peristiwanya.
      if (!recordEvent(d, event)) return;
      setStatus(d, 'success', 'Selesai');
      log(d, 'Inject berhasil');
      return;
    }
    if (result.stage === 'cancelled' || job.cancelled) {
      setStatus(d, 'failed', MSG_CANCELLED);
      log(d, 'Inject dibatalkan operator');
      return;
    }
    setStatus(d, 'failed', result.message || 'Inject gagal');
    log(d, `Inject gagal: ${d.message}`);
  }

  /**
   * Menulis peristiwa ke penyimpanan. Gagal = `failed` dengan pesan generik (detail, yang bisa memuat jalur lokal, hanya
   * ke `ports.logError`) dan peristiwa ditahan di engine: Retry menulis ulang, bukan meng-inject ulang perangkat yang
   * sudah ter-inject.
   */
  function recordEvent(d: DeviceRecord, event: InjectedEvent): boolean {
    try {
      ports.events.add(event);
      unwritten.delete(event.eventId);
      injectedSeq += 1;
      return true;
    } catch (e) {
      ports.logError?.('multi.events.add', e);
      unwritten.set(event.eventId, event);
      ensureUnwrittenLoop();
      setStatus(d, 'failed', MSG_RECORD_FAILED);
      log(d, d.message);
      return false;
    }
  }

  /** Menulis ulang peristiwa yang tertahan; perangkat yang masih ada ikut menjadi `success`. */
  function flushUnwritten(): void {
    for (const [id, event] of [...unwritten]) {
      try {
        ports.events.add(event);
      } catch (e) {
        ports.logError?.('multi.events.add', e);
        continue;
      }
      unwritten.delete(id);
      injectedSeq += 1;
      const d = run?.devices.get(event.mac);
      if (d && d.status === 'failed' && d.message === MSG_RECORD_FAILED) {
        setStatus(d, 'success', 'Selesai');
        log(d, 'Hasil inject berhasil dicatat');
      }
    }
    scheduleEmit();
  }

  /** Satu loop penulisan ulang (jeda bertahap 5 dtk sampai 60 dtk) selama ada peristiwa tertahan, juga setelah stop. */
  function ensureUnwrittenLoop(): void {
    if (unwrittenLoopOn) return;
    unwrittenLoopOn = true;
    void (async () => {
      let delay = UNWRITTEN_RETRY_MS;
      try {
        while (unwritten.size > 0) {
          await ports.sleep(delay, unwrittenCtl.signal);
          flushUnwritten();
          delay = Math.min(delay * 2, UNWRITTEN_RETRY_MAX_MS);
        }
      } catch {
        // Dibatalkan.
      } finally {
        unwrittenLoopOn = false;
      }
    })();
  }

  /** Antre → `ready` (segera, tanpa menunggu job); injecting → minta batal (hasil dari port). */
  function cancelJob(r: Run, d: DeviceRecord, readyMessage: string): void {
    const job = r.jobs.get(d.mac);
    if (!job) return;
    if (job.phase === 'queued') {
      abortJob(job);
      // Dilepas segera (bukan menunggu job menyelesaikan diri) agar perangkat dapat diantre lagi seketika.
      if (r.jobs.get(d.mac) === job) r.jobs.delete(d.mac);
      if (d.status === 'queued') backToReady(d, readyMessage);
    } else {
      abortJob(job);
      log(d, 'Pembatalan diminta...');
    }
  }

  /**
   * Pembatalan oleh OPERATOR atas pekerjaan inject satu perangkat: job antre atau berjalan, antrean yang sedang ditahan
   * atau dijeda Stop Antrean, atau percobaan ulang yang terjadwal. Hanya jalur ini yang menandai `cancelledMacs`;
   * pembatalan oleh penahan, Stop Antrean saja, pencabutan lease, dan `stop()` tidak.
   */
  function cancelByOperator(r: Run, mac: string): void {
    const held = r.heldByBlock.delete(mac);
    const paused = r.pausedMacs.delete(mac);
    const waiting = held || paused || r.autoRetry.has(mac);
    const job = r.jobs.get(mac);
    const d = r.devices.get(mac);
    // Record yang sudah dibuang registri tak terlihat operator, jadi tak ditandai walau job-nya belum selesai.
    if (!d || (!job && !waiting)) return;
    r.cancelledMacs.add(mac);
    if (job) cancelJob(r, d, MSG_QUEUE_CANCELLED);
    else if (d.status === 'ready') backToReady(d, MSG_QUEUE_CANCELLED);
  }

  /** Mencabut Stop Antrean; yang tadinya dijeda tak lagi dianggap dijeda. */
  function resumeQueue(r: Run): void {
    r.queueStopped = false;
    r.pausedMacs.clear();
  }

  /** Menerapkan alasan tahan yang berlaku (unduhan bundel atau draft) pada antrean yang ada. */
  function applyBlock(): void {
    const r = run;
    if (!r) return;
    const block = activeBlock();
    if (block !== null) {
      // Tak ada slot baru: yang masih antre kembali `ready`; yang sudah `injecting` dibiarkan selesai.
      for (const d of [...r.devices.values()]) {
        const job = r.jobs.get(d.mac);
        if (job && job.phase === 'queued') {
          r.heldByBlock.set(d.mac, !job.auto);
          cancelJob(r, d, `Ditahan: ${block}`);
        }
      }
      return;
    }
    clearNoticeIfHold();
    // Hanya antrean MANUAL yang diantre lagi; yang asalnya Auto Inject diserahkan ke `autoSweep` (memeriksa
    // `autoEligible`: Auto Inject bisa sudah dimatikan atau serial baru terdaftar selama blokir).
    const held = [...r.heldByBlock];
    r.heldByBlock.clear();
    for (const [mac, manual] of held) {
      const d = r.devices.get(mac);
      if (manual && d && d.status === 'ready') queueDevice(r, d, true);
    }
    autoSweep(r);
  }

  function autoSweep(r: Run): void {
    for (const d of [...r.devices.values()]) maybeAutoInject(r, d);
  }

  // --- API ----------------------------------------------------------------------------------

  const engine: MultiEngine = {
    start(cfg) {
      if (disposed || run) return;
      baseCred = cfg.base;
      concurrency = clampConcurrency(cfg.concurrency);
      autoInject = cfg.autoInject;
      notice = '';
      const ctl = new AbortController();
      const r: Run = {
        ctl,
        cfg: { ...cfg, base: { ...cfg.base }, target: { ...cfg.target } },
        devices: new Map(),
        loops: new Map(),
        jobs: new Map(),
        tasks: new Set(),
        sessionMacs: new Set(),
        sessionSerials: new Set(),
        cancelledMacs: new Set(),
        pausedMacs: new Set(),
        readSeq: 0,
        appliedSeq: 0,
        reading: null,
        scanError: null,
        queueStopped: false,
        heldByBlock: new Map(),
        autoRetry: new Set(),
        autoRetryCount: new Map(),
      };
      scheduler.setLimit(slotsFor(cfg));
      run = r;
      // Jeda panjang sejak batch sebelumnya (PC tidur): entri basi dibuang sebelum perangkat mana pun dibaca.
      sweepCredentials();
      if (unwritten.size > 0) flushUnwritten();
      lastEmitAt = Number.NEGATIVE_INFINITY;
      scheduleEmit();
      track(r, scanLoop(r));
    },

    async stop() {
      const r = run;
      if (!r) return;
      // Pegangan lepas bersama batchnya: bagi pemegang yang buktinya masih baru (juga lewat ping, bila daftar lease
      // sedang tak terbaca) 30 menit dihitung dari sekarang. Rantai yang putus (PC tidur) tidak diperpanjang.
      const present = new Set<number>();
      for (const d of r.devices.values()) {
        if (d.credentialHeld && evidenceFresh(d)) present.add(d.credentialId);
      }
      touch(present);
      // Sekarang, bukan hanya sesudah tugas selesai: saat aplikasi ditutup `stop()` tak ditunggu.
      remember(r);
      run = null;
      notice = '';
      // Snapshot berhenti sibuk sebelum sesinya tertutup: pendengar `onIdle` diberi tahu setelahnya.
      if (openSessions.size > 0) idleOwed = true;
      draining.add(r);
      r.ctl.abort();
      cancelTrailingEmit();
      flushEmit();
      try {
        while (r.tasks.size > 0) await Promise.allSettled([...r.tasks]);
      } finally {
        draining.delete(r);
        remember(r);
      }
      flushEmit();
      notifyIfIdle();
    },

    dispose() {
      disposed = true;
      // `stop()` membatalkan loop dan inject secara sinkron sebelum menunggu.
      void engine.stop();
      sweepCtl.abort();
      dropUnusedCredentials();
    },

    scan() {
      return run ? scanOnce(run) : Promise.resolve();
    },

    setConcurrency(n) {
      concurrency = clampConcurrency(n);
      if (run) scheduler.setLimit(slotsFor(run.cfg));
      scheduleEmit();
    },

    setAutoInject(on) {
      autoInject = on;
      if (on && run) {
        // Menyalakan Auto Inject mencabut penghentian antrean (L4.5) dan menyapu perangkat yang sudah `ready`.
        resumeQueue(run);
        clearNoticeIfHold();
        autoSweep(run);
      }
      scheduleEmit();
    },

    addCredential(c) {
      if (disposed) return;
      // Pasangan yang sudah lewat masa tetapi belum tersapu ditambahkan sebagai entri baru.
      sweepCredentials();
      const id = store.add(c, ports.now());
      if (id === 0) return;
      const key = pairKey(c);
      for (const d of run?.devices.values() ?? []) {
        d.memory.rejected.delete(key);
      }
      ensureSweepLoop();
      // Juga untuk pasangan yang sudah ada: sandi di perangkat bisa baru saja diganti ke pasangan itu.
      retryExhausted(id);
      scheduleEmit();
    },

    addScanned(entry) {
      if (disposed) return 'invalid';
      sweepCredentials();
      const { outcome, id } = store.addScan(entry, ports.now());
      if (outcome === 'added' || outcome === 'replaced' || outcome === 'exists') {
        ensureSweepLoop();
        retryExhausted(id);
      }
      scheduleEmit();
      return outcome;
    },

    forgetCredentials(pairs, retryId) {
      if (disposed) return;
      for (const d of run?.devices.values() ?? []) {
        for (const pair of pairs) d.memory.rejected.delete(pairKey(pair));
      }
      if (retryId !== undefined) retryExhausted(retryId);
      scheduleEmit();
    },

    setRegistered(serials) {
      registered = new Set(serials.map(serialKey));
      if (run) {
        for (const d of run.devices.values()) {
          if (d.serial === '') continue;
          const was = d.alreadyRegistered;
          d.alreadyRegistered = registered.has(serialKey(d.serial));
          if (d.status === 'ready' && was !== d.alreadyRegistered) d.message = readyMessage(run, d);
        }
      }
      scheduleEmit();
    },

    setBlocked(reason) {
      blockedReason = reason;
      applyBlock();
      scheduleEmit();
    },

    setHold(reason) {
      // Dipanggil pada tiap publish status sinkron; tanpa perubahan alasan tak boleh menyentuh antrean atau pesan.
      if (reason === holdReason) return;
      holdReason = reason;
      applyBlock();
      scheduleEmit();
    },

    setNetworkHold(reason) {
      // Seperti setHold: layanan jaringan memanggilnya pada tiap perubahan status; tanpa perubahan alasan = diam.
      if (reason === networkReason) return;
      networkReason = reason;
      applyBlock();
      scheduleEmit();
    },

    injectDevice(mac) {
      const r = run;
      const d = r?.devices.get(mac);
      if (!r || !d) return;
      const pendingEvent = [...unwritten.values()].reverse().find((e) => e.mac === mac);
      if (pendingEvent && (d.status === 'failed' || d.status === 'ready')) {
        // Perangkat sudah ter-inject; hanya pencatatan hasilnya yang gagal: tulis ulang, jangan inject lagi.
        log(d, 'Mencatat ulang hasil inject');
        if (recordEvent(d, pendingEvent)) {
          setStatus(d, 'success', 'Selesai');
          log(d, 'Inject berhasil');
        }
        return;
      }
      if (d.status === 'waiting' && (d.credentialsExhausted || d.credentialsLapsed)) {
        // Retry manual: kredensial dicoba lagi dari awal.
        d.credentialId = 0;
        clearCredentialFlags(d);
        d.rejectedUpTo = 0;
        d.currentRejected = false;
        d.rememberedRejected = false;
        d.rememberedFailures = 0;
        d.memory = createAttemptMemory();
        d.alternative = null;
        r.cancelledMacs.delete(mac);
        setStatus(d, 'waiting', MSG_WAITING);
        log(d, 'Coba ulang kredensial');
        return;
      }
      // Penanda batal dilepas hanya bila permintaan operator benar-benar diterima (bukan di `queueDevice`, yang juga
      // dipakai penahan untuk mengantre ulang).
      if (queueDevice(r, d, true)) r.cancelledMacs.delete(mac);
    },

    cancelDevice(mac) {
      const r = run;
      if (!r?.devices.has(mac)) return;
      cancelByOperator(r, mac);
    },

    injectAll() {
      const r = run;
      if (!r) return;
      resumeQueue(r);
      clearNoticeIfHold();
      const block = activeBlock();
      if (block !== null) {
        setNotice(`Inject ditahan: ${block}`);
        return;
      }
      for (const d of [...r.devices.values()]) {
        // Dilewati: perangkat yang sudah di-inject pada sesi ini (mis. muncul lagi setelah dicabut) dan yang serialnya
        // sudah terdaftar di draft (keputusan pemilik 2026-11-19; inject manual per perangkat tetap boleh).
        if (d.status === 'ready' && !d.injectedThisSession && !d.alreadyRegistered) {
          // Juga perangkat yang dibatalkan operator: Inject All adalah perintah baru (keputusan pemilik 2026-12-03).
          if (queueDevice(r, d, true)) r.cancelledMacs.delete(d.mac);
        }
      }
    },

    stopQueue() {
      const r = run;
      if (!r) return;
      r.queueStopped = true;
      // Dicatat sebelum `heldByBlock` dikosongkan: Cancel All sesudahnya harus tahu siapa yang sedang dijeda.
      for (const mac of [...r.heldByBlock.keys(), ...r.autoRetry]) r.pausedMacs.add(mac);
      r.heldByBlock.clear();
      for (const d of [...r.devices.values()]) {
        const job = r.jobs.get(d.mac);
        if (job && job.phase === 'queued') {
          r.pausedMacs.add(d.mac);
          cancelJob(r, d, MSG_QUEUE_CANCELLED);
        }
      }
      scheduleEmit();
    },

    cancelAll() {
      const r = run;
      if (!r) return;
      r.queueStopped = true;
      const pending = new Set([
        ...r.jobs.keys(),
        ...r.heldByBlock.keys(),
        ...r.pausedMacs,
        ...r.autoRetry,
      ]);
      for (const mac of pending) cancelByOperator(r, mac);
      scheduleEmit();
    },

    isBusy() {
      if (draining.size > 0 || openSessions.size > 0) return true;
      if (!run) return false;
      for (const d of run.devices.values()) {
        if (d.status === 'queued' || d.status === 'injecting') return true;
      }
      return false;
    },

    hasOpenSession,

    openSessions() {
      let serial = 0;
      for (const session of openSessions) if (!session.parallel) serial += 1;
      return { total: openSessions.size, serial };
    },

    onIdle(cb) {
      idleListeners.add(cb);
      return () => {
        idleListeners.delete(cb);
      };
    },

    pendingEvents() {
      return ports.events.list();
    },

    ackInjected(ids) {
      ports.events.ack(ids);
    },

    snapshot,

    onChange(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };

  return engine;
}
