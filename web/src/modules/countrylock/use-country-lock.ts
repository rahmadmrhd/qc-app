// Hook halaman Country Lock mode tunggal (spek §6.1): memuat bundel aktif, memutar loop ping perangkat dan
// router jump (interval dari `nextPingDelayMs`), membaca info perangkat saat ping naik, menjaga
// `reduceSession`, menjalankan inject, dan mencatat hasilnya sebagai baris draft Catat Serial Number HANYA setelah
// `inject.run` sukses.
// Semua efek samping ada di sini; aturan murninya di `@countrylock/*`.

import {
  CREDENTIAL_TRY_BRIDGE_VERSION,
  OCR_BRIDGE_VERSION,
  UNKNOWN_INJECT_MESSAGE,
} from '@countrylock/bridge-channels';
import type {
  BundleDto,
  BundleStatus,
  InjectProgressDto,
  InjectResult,
  NetworkStatus,
  QcBridge,
  RouterStatus,
  SingleInjectEvent,
} from '@countrylock/bridge-contract';
import { bundleBlockerOf } from '@countrylock/bundle-hold';
import { isCredentialFailure } from '@countrylock/credential-failure';
import type { DeviceInfo } from '@countrylock/device-info';
import {
  blocksInjectForSync,
  nextBridgeIndex,
  nextPingDelayMs,
  type PingKind,
} from '@countrylock/inject-plan';
import type { Brand } from '@countrylock/script-template';
import {
  canInject,
  INITIAL_SESSION,
  reduceSession,
  type SessionEvent,
  type SessionState,
} from '@countrylock/session-machine';
import type { ClProfile } from '@shared/countrylock-bundle';
import type { CatalogItemDto } from '@shared/desktop-catalog';
import { injectText, normalizeSerial, SERIAL_LIMITS, type SerialInject } from '@shared/serials';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { holdAutoInject, runBusy } from '@/app/pwa/busy';
import { newUuid } from '@/lib/uuid';
import { firmwaresOf, profileOf } from './lib/bundle-profile';
import {
  awaitingReboot,
  countryLabel,
  type DeviceRecord,
  isIndonesia,
  nextInjectAt,
  pickRecord,
  recordKey,
  withSerialHistory,
} from './lib/device-records';
import { waitingInject } from './lib/inject-queue';
import { safeErrorMessage, safeLine } from './lib/safe-text';
import { resolveTypeApplication, type TypeApplication, tipeOptionsFor } from './lib/type-firmware';
import { useBundle } from './use-bundle';
import { type UseCredentials, useCredentials } from './use-credentials';
import { type DeviceRef, logLine, useDeviceRecords } from './use-device-records';
import type { AddInjectedResult, DraftRows } from './use-draft-rows';
import type { PendingTarget } from './use-inject-target';
import { type UseRouterRotation, useRouterRotation } from './use-router-rotation';
import { singleClientId, supportsSingleEvents, useSingleEvents } from './use-single-events';

/** Jeda sebelum dialog progres menutup sendiri setelah inject sukses/dibatalkan (legacy: 1 detik). */
export const AUTO_CLOSE_MS = 1000;

/** Jeda sebelum Auto Inject mencoba lagi serial yang ditahan pemeriksaan router di proses utama. */
export const HELD_RETRY_MS = 10_000;

/** Interface hanya maju sendiri bila perangkat hidup lagi dalam waktu ini; lebih lama = operator sudah mengerjakan hal lain. */
const REBOOT_ADVANCE_MS = 10 * 60_000;

export type ProgressStage = Exclude<InjectProgressDto['stage'], 'sending'>;

export interface InjectProgress {
  id: string;
  stage: ProgressStage;
  /** Pesan akhir (hasil `inject.run`); kosong selama berjalan. */
  message: string;
  running: boolean;
  outcome: 'success' | 'failed' | 'cancelled' | null;
}

const OUTCOME_KIND = { success: 'success', failed: 'error', cancelled: 'warning' } as const;

/** Hasil inject terakhir pada sesi ini (satu per inject; dipakai kartu "Hasil inject"). */
export interface InjectLastResult {
  outcome: 'success' | 'failed' | 'cancelled';
  /** Waktu hasil diterima (`Date.now()`). */
  at: number;
  /** Pesan akhir, sudah disamarkan (`safeLine`). */
  message: string;
  /** Salinan rincian perangkat saat inject dimulai (info yang terbaca dan alamat mode tunggal). */
  device?: { model: string; serial: string; country: string; address: string };
  /**
   * Model/serial/negara dari baca-ulang verifikasi (tahap `verifying`, Task 16/butir 64); sama dengan `info` pada
   * `InjectResult`. Terisi begitu baca-ulang berhasil, TERMASUK saat hasil akhirnya tetap `failed`/`cancelled`
   * (SN sudah sempat dicatat lebih awal ke draft — lihat `ResultPanel`/`DraftTable` "Perlu dicek ulang").
   */
  info?: InjectResult['info'];
  /** Skrip selesai tetapi negara Indonesia belum terbaca: baris draft "perlu dicek ulang". */
  unverified?: true;
  /** Merk saat inject; interface hanya maju sendiri bila Merk terpilih masih sama. */
  brandId?: string;
}

export interface CredentialPrompt {
  /** Perangkat yang ditanya (mode Multi): ganti perangkat = isian baru. */
  key?: string;
  username: string;
  password: string;
  reason: string;
}

/**
 * Pesan saat kolam kredensial tambahan (Task 13/15) kehabisan kandidat untuk perangkat mode Tunggal. Dialog
 * kredensial LAMA (`CredentialDialog`) tidak dibuka lagi pada jembatan yang punya kolam ini (`credentialQueue.supported`);
 * membuka bagian "Kredensial" yang terfokus adalah tugas halaman (Task 9), bukan hook ini.
 */
export const CREDENTIALS_EXHAUSTED_MESSAGE =
  'Kredensial ditolak. Tambah kredensial di panel kontrol.';

/**
 * Tipe katalog yang dipilih di form inject (spek desktop §6.6, alur aplikasi lama: Merk -> Tipe -> Firmware). `name`
 * (model) dicatat bersama serial di antrean pending; `application` menentukan apakah Firmware terisi dan terkunci
 * (`ok`) atau dipilih manual dengan alasan. `item` disimpan agar pencocokan dapat diulang saat bundel berganti. Tipe
 * selalu milik Merk terpilih; ganti Merk membuangnya.
 */
export interface TipeSelection {
  id: string;
  name: string;
  item: CatalogItemDto;
  application: TypeApplication;
}

export interface CountryLockActions {
  /** Memilih Merk (id Merk yang punya profil di bundel) dan firmware; ganti Merk membuang semua milik Merk lama. */
  select(brandId: string, firmwareCode: string | null): void;
  /**
   * Diisi halaman dari pilihan form: `target` = BU dan lokasi tujuan yang dicatat bersama serial saat inject sukses
   * (hanya dikirim ke jembatan v6 ke atas karena skema `pending.add` jembatan lama menolak field itu); `complete` =
   * semua field form yang berlaku sudah terisi (keputusan pemilik 2026-11-18: semua wajib sebelum inject, termasuk
   * Auto Inject).
   */
  setForm(form: { target: PendingTarget; complete: boolean }): void;
  /** Memilih (atau mengosongkan, `null`) Tipe katalog; mengisi Firmware bila Tipe punya firmware yang ada di bundel. */
  selectTipe(item: CatalogItemDto | null): void;
  inject(): void;
  cancel(): void;
  toggleAuto(on: boolean): void;
  submitCredentials(username: string, password: string): void;
  /** Menyinkronkan bundel dari server sekarang. */
  syncBundle(): void;
  applyBundle(): Promise<boolean>;
  closeProgress(): void;
  openCredentials(): void;
  dismissCredentials(): void;
}

export interface UseCountryLock {
  state: SessionState;
  /** Bundel aktif di komputer ini (null = belum ada atau belum termuat). */
  bundle: BundleDto | null;
  /** Status sinkron bundel dari server (null = belum diketahui). */
  bundleStatus: BundleStatus | null;
  /** Bundel yang diunduh selama inject/batch dan menunggu `actions.applyBundle`; `null` bila tak ada. */
  pendingBundle: number | null;
  /** Merk terpilih operator (null = belum dipilih, atau tak punya profil lagi di bundel). */
  brandId: string | null;
  /** Profil Merk terpilih, dipakai inject. */
  profile: ClProfile | null;
  info: DeviceInfo | null;
  /** Tipe katalog terpilih (null = belum dipilih atau dipilih manual tanpa katalog). */
  tipe: TipeSelection | null;
  /**
   * Catatan perangkat yang ditampilkan (info, hasil inject, log ringkas, log SSH), per interface dan serial; tetap ada
   * sesudah perangkat terputus. `null` = belum pernah ada perangkat.
   */
  device: DeviceRecord | null;
  /** `device` adalah perangkat yang sedang terhubung; `false` = data terakhir sebelum terputus. */
  deviceConnected: boolean;
  loading: boolean;
  progress: InjectProgress | null;
  /** Hasil inject terakhir sejak halaman dibuka (null = belum ada inject). Tetap ada setelah dialog progres ditutup. */
  lastResult: InjectLastResult | null;
  credentialPrompt: CredentialPrompt | null;
  /**
   * Antrean kredensial tambahan (Task 13): SATU `useCredentials(bridge)` dipanggil di sini, diteruskan apa adanya
   * (Task 5/9 memakainya untuk `CredentialSection` tanpa memanggil `useCredentials` lagi).
   */
  credentialQueue: UseCredentials;
  /**
   * `credentialQueue.supported` DAN kandidat (bawaan profil + antrean) habis dicoba untuk perangkat mode Tunggal saat
   * ini (`PERMISSION_DENIED` pada `readInfo` atau `inject.run`). Direset saat perangkat/Merk berganti, pembacaan
   * berikutnya sukses, atau kredensial ditambah/diubah (memicu percobaan ulang `readInfo`). Pesannya
   * `CREDENTIALS_EXHAUSTED_MESSAGE`; dialog kredensial LAMA tidak dibuka untuk kasus ini.
   */
  credentialsExhausted: boolean;
  /** Jatah percobaan huruf mirip (6) habis untuk perangkat saat ini (`hint: 'similar-exhausted'`). */
  similarExhausted: boolean;
  /** Ada perangkat tersambung dan aplikasinya bisa menguji kredensial lewat dialog. */
  canTestCredential: boolean;
  /**
   * Alasan inject (dan Auto Inject) diblokir selain form belum lengkap: bundel sedang diunduh, atau draft belum termuat,
   * gagal dimuat (berkas rusak: draft tidak boleh ditimpa), atau penuh. `null` = tidak diblokir.
   */
  injectBlocker: string | null;
  /**
   * Rotasi interface Mode Tunggal (jembatan v19, fase 6 potongan): SATU `useRouterRotation(bridge, brandId)`
   * dipanggil di sini (bukan di `SingleDeviceForm`) karena `brandId` sudah dimiliki hook ini -- diteruskan apa
   * adanya ke `country-lock-page.tsx` lalu ke `SingleDeviceForm` sebagai props (pola sama dengan
   * `credentialQueue` di atas: satu pemilik, komponen bawahnya hanya menerima hasilnya).
   */
  routerRotation: UseRouterRotation;
  /**
   * Interface router yang SUDAH selesai diinject (port aktif saat inject sukses), fase 6 potongan Task 8 (G6):
   * ditambah tiap inject tunggal sukses, direset saat sesi Country Lock dimulai ulang (state lokal hook, bukan
   * disk). Dikonsumsi `SingleDeviceForm` (Task 7) untuk pesan "Perangkat di interface ini sudah selesai diinject".
   */
  completedInterfaces: ReadonlySet<string>;
  /** Berapa kali proses utama menahan inject sebelum menyentuh perangkat (router tidak sesuai atau tidak terbaca). */
  heldCount: number;
  actions: CountryLockActions;
}

interface Credentials {
  username: string;
  password: string;
}

/** Ringkasan inject berhasil; negara hanya disebut bila terbaca sesudah skrip. */
const successText = (country: string) => {
  if (isIndonesia(country)) return `Country berhasil ${country}`;
  return `Inject selesai, perlu dicek ulang (negara ${country === '' ? 'belum terbaca' : country})`;
};

/** Satu toast untuk satu proses inject: memuat, lalu diganti hasilnya. */
const INJECT_TOAST = 'country-lock-inject';
const RESUMED_BLOCK = 'Inject masih berjalan';

let injectCounter = 0;
/** Alasan draft memblokir inject (`null` = tidak diblokir). */
export function draftBlockerOf(draft: DraftRows): string | null {
  if (draft.status === 'loading') return 'Memuat draft...';
  if (draft.status === 'error') {
    return `Draft tidak dapat dimuat: ${draft.error ?? 'galat tak dikenal'}. Inject dinonaktifkan agar draft tersimpan tidak tertimpa.`;
  }
  if (draft.isFull) {
    return `Draft penuh (maks. ${SERIAL_LIMITS.tableRows} baris): simpan atau hapus beberapa baris dulu.`;
  }
  return null;
}

/** Pesan blokir G4 (gerbang inject, langkah 4, spek §5.3): SATU teks tetap, dipakai `routerSyncBlockerOf` di bawah. */
export const ROUTER_SYNC_BLOCK = 'Router belum sinkron dengan konfigurasi terbaru';

/**
 * Alasan router jump memblokir inject (G4, langkah 4): `null` bila router belum diketahui sama sekali
 * (`routerStatus` atau `routerStatus.router` masih `null` -- mis. belum ada bundel, atau probe terakhir gagal
 * `auth-failed`/jaringan, BUKAN keadaan "sinkron"/"tidak sinkron" yang relevan di sini) atau sudah terbukti
 * `'in-sync'`; selain itu (`'out-of-sync'`/`'none'`/`'unreadable'`, lewat `blocksInjectForSync`) -> `ROUTER_SYNC_BLOCK`.
 * SATU fungsi ini (bukan dua perhitungan di tempat berbeda) dipakai mode Tunggal (lewat `blockerOf` di bawah)
 * DAN mode Multi (`country-lock-page.tsx`, diteruskan ke `useMulti`'s `extraBlocker`) -- brief Task 4 Step 13
 * memperingatkan eksplisit: jangan ada DUA sumber kebenaran untuk pesan G4 yang sama, supaya kedua mode SELALU
 * menampilkan pesan yang identik, bukan sekadar teks yang kebetulan sama dari dua tempat terpisah.
 */
export function routerSyncBlockerOf(routerStatus: RouterStatus | null): string | null {
  return routerStatus?.router && blocksInjectForSync(routerStatus.router.marker)
    ? ROUTER_SYNC_BLOCK
    : null;
}

/**
 * Penahan inject yang terlihat di renderer (mode tunggal dan panel Multi sebelum batch): unduhan bundel lebih dulu (ia juga
 * menonaktifkan Mulai Multi, jadi alasannya harus terlihat), lalu jaringan komputer (`held` dari proses utama, sudah
 * memperhitungkan pintasan), lalu router jump belum sinkron (G4, langkah 4 -- infrastruktur seperti jaringan, jadi
 * diletakkan SETELAH jaringan dan SEBELUM draft; urutan relatif router/jaringan tak berpengaruh fungsional, cuma
 * menjaga pengelompokan logis "kesiapan infrastruktur" lalu "integritas data lokal"), lalu mode router, lalu draft. Ke
 * mesin Multi renderer hanya mendorong blokir draft + blokir router (lewat `extraBlocker`, lihat `routerSyncBlockerOf`); alasan
 * unduhan dan jaringan dipasang proses utama sendiri.
 */
export function blockerOf(
  draft: DraftRows,
  bundleStatus: BundleStatus | null,
  networkStatus: NetworkStatus | null = null,
  routerStatus: RouterStatus | null = null,
  rotationDrift: 'none' | 'half' | 'diverged' | null = null,
  modeBlocker: string | null = null,
): string | null {
  return (
    bundleBlockerOf(bundleStatus) ??
    networkStatus?.held ??
    routerSyncBlockerOf(routerStatus) ??
    modeBlocker ??
    rotationDriftBlockerOf(rotationDrift) ??
    draftBlockerOf(draft)
  );
}

/** Pesan blokir drift rotasi interface (review PR 217-221): `half`/`diverged` = port router tak sesuai rencana. */
export const ROTATION_DRIFT_BLOCK =
  'Interface router belum konsisten, selesaikan rotasi interface dulu';

/** Drift `half`/`diverged` (mis. dua port perangkat aktif sekaligus) memblokir inject: perangkat salah bisa terinject. */
function rotationDriftBlockerOf(drift: 'none' | 'half' | 'diverged' | null): string | null {
  return drift === 'half' || drift === 'diverged' ? ROTATION_DRIFT_BLOCK : null;
}

/** Id inject: hanya huruf, angka, `_` dan `-` (skema kontrak jembatan). */
function newInjectId(): string {
  injectCounter += 1;
  return `inj-${Date.now().toString(36)}-${injectCounter}`;
}

/**
 * Baca `.current` lewat pemanggilan fungsi, bukan akses langsung: TypeScript menyempitkan `ref.current` seolah
 * variabel lokal dan TIDAK melupakan penyempitan itu melewati `await`, walau nilainya diubah closure LAIN (listener
 * `onProgress`) di antara keduanya. Akibatnya `ref.current` yang dibaca setelah `await` bisa dianggap statis masih
 * sama dengan nilai SEBELUM `await` (mis. `null` dari reset di awal `runInject`), padahal nilainya sudah berubah saat
 * runtime. Pemanggilan fungsi memutus pelacakan alur itu sehingga tipe baliknya kembali ke tipe deklarasi ref.
 */
function currentOf<T>(ref: { current: T }): T {
  return ref.current;
}

function credentialSignature(rows: readonly UseCredentials['rows'][number][]): string {
  return JSON.stringify(rows.map((r) => [r.id, r.username, r.password, r.altTotal ?? 0]));
}

export function useCountryLock(
  bridge: QcBridge,
  draft: DraftRows,
  networkStatus: NetworkStatus | null = null,
  routerStatus: RouterStatus | null = null,
  mode: 'single' | 'multi' = 'single',
  /** Router belum dalam mode layar (`routerModeBlockerOf`). */
  modeBlocker: string | null = null,
  /** Status batch Multi belum diketahui (baru dimuat ulang): pemeriksaan perangkat Tunggal ditunda. */
  multiUnknown = false,
  /** Saklar OCR Scan menyala: dialog kredensial tidak terbuka sendiri sesudah login ditolak. */
  ocrEnabled = false,
): UseCountryLock {
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const {
    bundle,
    status: bundleStatus,
    loading,
    sync: syncBundle,
    pendingNumber: pendingBundle,
    apply: applyBundle,
  } = useBundle(bridge);
  // Antrean kredensial tambahan (Task 13): SATU instance di sini, diteruskan apa adanya di `return` (Task 5/9 tidak
  // memanggil `useCredentials` sendiri, lihat dok `UseCountryLock.credentialQueue`).
  const credentialQueue = useCredentials(bridge);
  // Tanda antrean terbaru: penolakan yang dihitung dari antrean lama tidak boleh mengunci baca ulang.
  const credentialSigRef = useRef('');
  credentialSigRef.current = credentialSignature(credentialQueue.rows);
  const [state, setState] = useState<SessionState>(INITIAL_SESSION);
  const [info, setInfo] = useState<DeviceInfo | null>(null);
  const infoRef = useRef<DeviceInfo | null>(null);
  infoRef.current = info;
  // Mesin sesi hanya mengenal driver; Merk terpilih disimpan di sini karena satu driver dapat dipakai beberapa Merk.
  const [brandId, setBrandId] = useState<string | null>(null);
  const brandIdRef = useRef<string | null>(null);
  // Rotasi interface Mode Tunggal (jembatan v19, fase 6 potongan): SATU panggilan di sini -- lihat dok
  // `UseCountryLock.routerRotation` di atas kenapa bukan di `SingleDeviceForm`.
  const routerRotation = useRouterRotation(bridge, brandId);
  // Salinan sinkron (pola sama dengan `bundleRef`/`infoRef` di atas): `runInject` membaca lewat `currentOf()`
  // SETELAH `await bridge.inject.run(...)`, jadi butuh nilai TERBARU, bukan closure beku dari saat dipanggil.
  // `routerRotation` sendiri tidak masuk dependency `runInject` (akan membuat identitasnya berubah tiap tick
  // polling candidates/status, mem-restart efek Auto Inject di bawah yang memakainya di deps).
  const routerRotationRef = useRef(routerRotation);
  routerRotationRef.current = routerRotation;
  // G6 (fase 6 potongan, Task 8): interface yang SUDAH selesai diinject pada sesi ini; direset implisit tiap
  // kali hook ini dipasang ulang (mis. sesi Country Lock dimulai ulang), bukan disimpan ke disk.
  const [completedInterfaces, setCompletedInterfaces] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [tipe, setTipe] = useState<TipeSelection | null>(null);
  const {
    records,
    update: updateDevice,
    note: noteDevice,
    rename: renameDevice,
  } = useDeviceRecords();
  /** Perangkat yang sedang terbaca; dilepas saat ping putus, interface berpindah, atau Merk berganti. */
  const [currentDevice, setCurrentDevice] = useState<DeviceRef | null>(null);
  const currentDeviceRef = useRef<DeviceRef | null>(null);
  const selectDevice = useCallback((next: DeviceRef | null) => {
    currentDeviceRef.current = next;
    setCurrentDevice(next);
  }, []);
  /** Perangkat yang sedang di-inject: progres SSH ditulis ke catatannya walau interface aktif sudah berpindah. */
  const injectDeviceRef = useRef<DeviceRef | null>(null);
  const [injectDevice, setInjectDevice] = useState<DeviceRef | null>(null);
  const [progress, setProgress] = useState<InjectProgress | null>(null);
  const [credentialPrompt, setCredentialPrompt] = useState<CredentialPrompt | null>(null);
  const [credentialsExhausted, setCredentialsExhausted] = useState(false);
  const [similarExhausted, setSimilarExhausted] = useState(false);
  const supportsAttemptSession = (bridge?.version ?? 0) >= OCR_BRIDGE_VERSION;
  const attemptSessionRef = useRef<string>(newUuid());
  const rotateAttemptSession = useCallback(() => {
    attemptSessionRef.current = newUuid();
  }, []);
  const ocrEnabledRef = useRef(ocrEnabled);
  ocrEnabledRef.current = ocrEnabled;

  // Salinan sinkron untuk penjaga re-entry dan loop async (state React baru terlihat setelah render).
  const stateRef = useRef<SessionState>(INITIAL_SESSION);
  const bundleRef = useRef<BundleDto | null>(null);
  bundleRef.current = bundle;
  /** Salinan sinkron `tipe`: dibaca saat inject selesai untuk dicatat ke pending. */
  const tipeRef = useRef<TipeSelection | null>(null);
  const targetRef = useRef<PendingTarget>({});
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const injectBlocker = blockerOf(
    draft,
    bundleStatus,
    networkStatus,
    routerStatus,
    // Drift = lebih dari satu port aktif, yang di Multi memang keadaan yang benar.
    mode === 'single' ? (routerRotation.status?.drift ?? null) : null,
    modeBlocker,
  );
  const injectBlockerRef = useRef<string | null>(injectBlocker);
  injectBlockerRef.current = injectBlocker;
  const formCompleteRef = useRef(true);
  const [formComplete, setFormComplete] = useState(true);
  const credentialsRef = useRef<Credentials>({ username: '', password: '' });
  /** Merk yang kredensialnya diketik operator; selama Merk terpilih tetap Merk itu, ketikannya tidak ditimpa. */
  const typedForRef = useRef<string | null>(null);
  /** Kredensial ditolak: pembacaan info berhenti sampai kredensial baru atau perangkat berganti. */
  const deniedRef = useRef(false);
  const injectIdRef = useRef<string | null>(null);
  /** Inject yang hasilnya sedang ditangani `runInject` (termasuk pencatatannya). */
  const liveIdRef = useRef<string | null>(null);
  /** Inject yang berjalan di proses utama sejak sebelum tampilan ini ada (jembatan v31). */
  const resumedRef = useRef(false);
  /** Peristiwa yang gagalnya sudah diberitahukan: percobaan ulang tidak mengulang toast. */
  const unsavedEventsRef = useRef(new Set<string>());
  const secretsRef = useRef<string[]>([]);
  /**
   * SN-lebih-awal (butir 64): begitu tahap `verifying` membawa `info` (SN terbaca), baris draft dicatat SEKARANG,
   * bukan menunggu hasil akhir. `id` menjaga agar event `verifying` kedua untuk inject yang sama tidak menambah
   * baris dua kali; `promise` ditunggu di akhir `runInject` sebelum menyimpulkan `added/duplicate/full/unsaved`.
   */
  const verifyingAddRef = useRef<{
    id: string;
    at: number;
    info: NonNullable<InjectProgressDto['info']>;
    promise: Promise<AddInjectedResult>;
  } | null>(null);
  /** Bacaan yang hasilnya gagal disimpan ke draft: dicoba lagi pada bacaan berikutnya, bukan diulang terus. */
  const unsavedInfoRef = useRef<DeviceInfo | null>(null);
  /** Konfirmasi sesudah reboot sedang disimpan: efeknya tidak boleh berjalan dua kali. */
  const confirmingRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  /** Serial yang sudah berhasil di-inject pada sesi ini (jaring pengaman bila pencatatan ke draft gagal). */
  const injectedSerialsRef = useRef<Set<string>>(new Set());
  /** Auto inject hanya sekali per serial; dilepas saat serial kosong atau Auto Inject diganti. */
  const lastAutoSerialRef = useRef<string | null>(null);
  const [heldCount, setHeldCount] = useState(0);
  /** Naik saat serial yang tertahan boleh dicoba Auto Inject lagi. */
  const [autoRetry, setAutoRetry] = useState(0);
  const heldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Alasan tahan terakhir yang sudah diberitahukan; Auto Inject yang mencoba lagi tidak mengulang toast yang sama. */
  const heldNoticeRef = useRef<string | null>(null);
  /** Toast proses yang ditunda sampai inject benar-benar berjalan (percobaan sesudah ditahan). */
  const pendingToastRef = useRef<(() => void) | null>(null);
  /** Satu pembacaan `readInfo` dalam-jalan pada satu waktu (penjaga antara loop ping dan percobaan ulang kredensial). */
  const readingInfoRef = useRef(false);
  /** Salinan `readInfo` loop ping terbaru; dipanggil ulang effect percobaan ulang kredensial di luar loop. */
  const readInfoRef = useRef<() => void>(() => undefined);

  const apply = useCallback((event: SessionEvent) => {
    // Antarmuka bridge sudah ditangani bundel/server (bukan lagi syarat sesi): jumlahnya tak dihitung di renderer.
    const next = reduceSession(stateRef.current, event, { interfaceCount: 0 });
    stateRef.current = next;
    setState(next);
  }, []);

  // Kredensial dari dialog diuji ke perangkat ini (jembatan v26).
  const canTryCredential = (bridge?.version ?? 0) >= CREDENTIAL_TRY_BRIDGE_VERSION;
  const tryTargetRef = useRef<{ brand: Brand; host: string } | null>(null);
  /** Perangkat (alamat + interface) yang dialognya sudah pernah muncul: tidak dibuka sendiri lagi. */
  const askedRef = useRef(new Set<string>());
  const tryingRef = useRef(false);
  const dismissedRef = useRef(false);
  const askCredential = useCallback(() => {
    if (ocrEnabledRef.current) return;
    const target = tryTargetRef.current;
    if (!target || modeRef.current !== 'single') return;
    const key = `${target.host}|${routerRotationRef.current.status?.activePort ?? ''}`;
    if (askedRef.current.has(key)) return;
    askedRef.current.add(key);
    toast.error('Login perangkat ditolak', { description: target.host, duration: 10_000 });
    setCredentialPrompt({
      username: credentialsRef.current.username,
      password: '',
      reason: 'Perangkat menolak username atau password. Isi kredensial perangkat ini.',
    });
  }, []);

  const requestCredentials = useCallback((reason: string) => {
    deniedRef.current = true;
    if (ocrEnabledRef.current) return;
    const { username, password } = credentialsRef.current;
    setCredentialPrompt({ username, password, reason });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      if (heldTimerRef.current) clearTimeout(heldTimerRef.current);
    };
  }, []);

  // --- Progres inject dari proses utama ---------------------------------------------------
  useEffect(
    () =>
      bridge.inject.onProgress((event) => {
        if (event.id !== injectIdRef.current) return;
        // Pemeriksaan router selesai sebelum kemajuan pertama, jadi inject ini tidak ditahan.
        pendingToastRef.current?.();
        pendingToastRef.current = null;
        // Teks dari shell perangkat: dibersihkan lagi di sini dan hanya dirender sebagai teks.
        const line = safeLine(event.message, secretsRef.current);
        const target = injectDeviceRef.current;
        if (line !== '' && target) {
          updateDevice(target, (record) => ({ ssh: [...record.ssh, logLine(line)] }));
        }
        // Tahap `sending` tidak mengubah judul (perilaku lama).
        if (event.stage !== 'sending') {
          const stage = event.stage;
          setProgress((current) =>
            current && current.id === event.id && current.running ? { ...current, stage } : current,
          );
        }
        // SN-lebih-awal (butir 64): SEKALI per inject (`id`), begitu baca-ulang verifikasi berhasil, catat ke
        // draft SEKARANG — tidak menunggu hasil akhir. `runInject` menunggu promise ini sebelum menyimpulkan
        // berhasil/gagal catat, dan menandai "perlu dicek ulang" bila hasil akhirnya ternyata tidak sukses.
        if (
          event.stage === 'verifying' &&
          event.info &&
          !resumedRef.current &&
          verifyingAddRef.current?.id !== event.id
        ) {
          const info = event.info;
          const picked = tipeRef.current;
          const target = targetRef.current;
          verifyingAddRef.current = {
            id: event.id,
            at: Date.now(),
            info,
            promise: draftRef.current.addInjected({
              clientId: singleClientId(event.id),
              serial: info.serial,
              itemId: picked?.id ?? '',
              itemLabel: picked?.name ?? '',
              serialCount: picked?.item.serialCount === 2 ? 2 : 1,
              buId: target.buId ?? '',
              buLabel: target.buLabel ?? '',
              locationId: target.locationId ?? '',
              locationLabel: target.locationLabel ?? '',
            }),
          };
        }
      }),
    [bridge, updateDevice],
  );

  const brand = state.brand;
  const profile = profileOf(bundle, brandId);

  const clearTipe = useCallback(() => {
    tipeRef.current = null;
    setTipe(null);
  }, []);

  /**
   * Semua yang milik Merk lama dibuang: Tipe, kredensial (diganti bawaan Merk baru, atau kosong), dialog kredensial,
   * serta serial dan info perangkat yang terbaca. Mesin sesi tak dapat melakukannya: dua Merk dapat berdriver sama.
   */
  const forgetBrandState = useCallback(
    (next: ClProfile | null) => {
      clearTipe();
      typedForRef.current = null;
      credentialsRef.current = { username: next?.username ?? '', password: next?.password ?? '' };
      deniedRef.current = false;
      setCredentialPrompt(null);
      setCredentialsExhausted(false);
      setSimilarExhausted(false);
      rotateAttemptSession();
      setInfo(null);
      selectDevice(null);
      apply({ type: 'ping-device', ok: false, serial: '' });
    },
    [apply, clearTipe, selectDevice, rotateAttemptSession],
  );

  // --- Bundel berganti --------------------------------------------------------------------
  // Pilihan form dicocokkan ulang terhadap isi bundel yang sekarang: Merk, Tipe, lalu firmware yang sudah tak tersedia.
  useEffect(() => {
    const current = stateRef.current;
    const selectedId = brandIdRef.current;
    if (!bundle || !current.brand || selectedId === null) return;
    const selected = profileOf(bundle, selectedId);
    // Merk terpilih tak punya profil lagi, atau cara injectnya berubah: tak ada yang dipakai ulang. Profil Merk lain
    // berdriver sama tak pernah menggantikannya diam-diam.
    if (!selected || selected.driver !== current.brand) {
      if (!selected) {
        brandIdRef.current = null;
        setBrandId(null);
      }
      forgetBrandState(selected);
      apply({ type: 'select', brand: selected?.driver ?? current.brand, firmwareCode: null });
      return;
    }
    const picked = tipeRef.current;
    let selection = picked;
    if (picked) {
      selection = {
        ...picked,
        application: resolveTypeApplication(picked.item, bundle, selected.brandId),
      };
      tipeRef.current = selection;
      setTipe(selection);
    }
    let code = current.firmwareCode;
    if (selection?.application.ok) code = selection.application.firmwareCode;
    else if (picked?.application.ok)
      code = null; // firmware sebelumnya datang dari Tipe
    else if (code) {
      const available = firmwaresOf(bundle, current.brand, selected.brandId);
      if (!available.some((firmware) => firmware.code === code)) code = null;
    }
    if (code !== current.firmwareCode) {
      apply({ type: 'select', brand: current.brand, firmwareCode: code });
    }
  }, [bundle, apply, forgetBrandState]);

  // --- Kredensial bawaan mengikuti profil Merk terpilih -----------------------------------
  // Dideklarasikan sebelum loop ping agar pembacaan info pertama sudah memakai kredensial profil yang benar.
  const profileBrandId = profile?.brandId ?? null;
  const profileUsername = profile?.username ?? '';
  const profilePassword = profile?.password ?? '';
  useEffect(() => {
    if (profileBrandId !== null && typedForRef.current === profileBrandId) return;
    typedForRef.current = null;
    const current = credentialsRef.current;
    if (current.username === profileUsername && current.password === profilePassword) return;
    credentialsRef.current = { username: profileUsername, password: profilePassword };
    deniedRef.current = false;
    setCredentialPrompt(null);
  }, [profileBrandId, profileUsername, profilePassword]);

  // --- Loop ping perangkat dan baca info --------------------------------------------------
  const deviceHost = profile?.modes.single.ip ?? '';
  const routerHost = bundle?.settings.router.ip ?? '';
  // Hanya satu mode yang hidup: selama Multi perangkat Tunggal tidak di-ping, dibaca, atau dicoba login.
  const singlePaused = mode === 'multi' || multiUnknown;
  useEffect(() => {
    const host = deviceHost;
    if (!brand || brandId === null || host === '') return;

    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      });

    // Perangkat/merk baru: mulai dari keadaan bersih.
    apply({ type: 'ping-device', ok: false, serial: '' });
    setInfo(null);
    selectDevice(null);
    deniedRef.current = false;
    setCredentialsExhausted(false);
    setSimilarExhausted(false);
    rotateAttemptSession();
    if (singlePaused) {
      askedRef.current.clear();
      setCredentialPrompt(null);
      return;
    }

    const deviceRead = (read: DeviceInfo, credential: string) => {
      setInfo(read);
      const ref = {
        interface: routerRotationRef.current.status?.activePort ?? '',
        serial: read.serial,
      };
      // Perangkat yang sama dibaca ulang sesudah inject: bukan sambungan baru.
      const same = currentDeviceRef.current;
      const known = same !== null && same.interface === ref.interface && same.serial === ref.serial;
      selectDevice(ref);
      const country = read.country === '' ? '' : `, negara ${countryLabel(read.country)}`;
      updateDevice(ref, (record) => ({
        info: read,
        address: host,
        credential,
        log: known
          ? record.log
          : [...record.log, logLine(`Perangkat terbaca: ${read.model}${country}`)],
      }));
    };

    const readInfo = async () => {
      const current = stateRef.current;
      if (
        resumedRef.current ||
        current.injecting ||
        current.serial !== '' ||
        deniedRef.current ||
        readingInfoRef.current ||
        // Port sedang berpindah: perangkat yang menjawab belum tentu milik interface yang tercatat aktif.
        routerRotationRef.current.switching
      ) {
        return;
      }
      readingInfoRef.current = true;
      try {
        if (credentialQueue.supported) {
          // Kredensial (bawaan profil + antrean) dicoba berurutan oleh PROSES UTAMA (Task 12/13); renderer tak
          // pernah mengetik atau mengirimnya untuk perangkat ini.
          let result: Awaited<ReturnType<QcBridge['device']['readInfo']>>;
          const queueAtStart = credentialSigRef.current;
          try {
            // Proses utama mengingat sandi per interface; jembatan lama menolak field ini.
            const port = canTryCredential ? routerRotationRef.current.status?.activePort : null;
            result = await bridge.device.readInfo({
              brand,
              host,
              ...(port ? { port } : {}),
              ...(supportsAttemptSession ? { attemptSession: attemptSessionRef.current } : {}),
            });
          } catch {
            return; // dicoba lagi pada ping berikutnya
          }
          if (!alive) return;
          if (result.ok) {
            setCredentialsExhausted(false);
            setSimilarExhausted(false);
            const used = result.credential;
            deviceRead(
              result.info,
              used ? `${used.id === 0 ? 'Bawaan Merk' : 'Antrean'} (${used.username})` : '',
            );
            apply({ type: 'ping-device', ok: true, serial: result.info.serial });
          } else if (result.error === 'PERMISSION_DENIED') {
            // Antrean berubah selagi login berjalan (scan baru): jangan mengunci, ping berikutnya membaca ulang.
            if (credentialSigRef.current !== queueAtStart) return;
            // Semua kandidat sudah dicoba habis: berhenti sampai kredensial ditambah/diubah (effect percobaan
            // ulang di bawah) atau perangkat/Merk berganti. Dialog kredensial LAMA tidak dibuka di sini.
            deniedRef.current = true;
            setCredentialsExhausted(true);
            setSimilarExhausted(result.hint === 'similar-exhausted');
            if (canTryCredential) askCredential();
          }
          // UNAVAILABLE (SSH belum siap): dicoba lagi pada ping berikutnya.
          return;
        }
        const { username, password } = credentialsRef.current;
        if (username === '') {
          requestCredentials('Username perangkat belum diisi.');
          return;
        }
        let result: Awaited<ReturnType<QcBridge['device']['readInfo']>>;
        try {
          result = await bridge.device.readInfo({ brand, host, username, password });
        } catch {
          return; // dicoba lagi pada ping berikutnya
        }
        if (!alive) return;
        if (result.ok) {
          deviceRead(result.info, username);
          apply({ type: 'ping-device', ok: true, serial: result.info.serial });
        } else if (result.error === 'PERMISSION_DENIED') {
          requestCredentials('Perangkat menolak username atau password.');
        }
        // UNAVAILABLE (SSH belum siap): dicoba lagi pada ping berikutnya.
      } finally {
        readingInfoRef.current = false;
      }
    };
    readInfoRef.current = () => {
      void readInfo();
    };

    tryTargetRef.current = { brand, host };
    void (async () => {
      while (alive) {
        let ok = false;
        let kind: PingKind = 'error';
        try {
          const result = await bridge.device.ping(host);
          ok = result.ok;
          kind = result.kind;
        } catch {
          // galat jaringan/IPC = ping gagal
        }
        if (!alive) return;
        if (ok) {
          if (!stateRef.current.devicePingable) {
            apply({ type: 'ping-device', ok: true, serial: stateRef.current.serial });
          }
          await readInfo();
          if (!alive) return;
        } else if (stateRef.current.devicePingable || stateRef.current.serial !== '') {
          apply({ type: 'ping-device', ok: false, serial: '' });
          setInfo(null);
          if (currentDeviceRef.current) noteDevice(currentDeviceRef.current, 'Perangkat terputus');
          selectDevice(null);
          deniedRef.current = false;
          // Perangkat berikutnya di alamat pabrik yang sama harus ditanya lagi.
          askedRef.current.clear();
          setCredentialsExhausted(false);
          setSimilarExhausted(false);
          rotateAttemptSession();
        }
        const { injecting, serial } = stateRef.current;
        await sleep(nextPingDelayMs(kind, !injecting && serial === '' && !deniedRef.current));
      }
    })();

    return () => {
      tryTargetRef.current = null;
      readInfoRef.current = () => undefined;
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [
    bridge,
    brand,
    brandId,
    deviceHost,
    singlePaused,
    apply,
    requestCredentials,
    credentialQueue.supported,
    selectDevice,
    updateDevice,
    noteDevice,
    askCredential,
    canTryCredential,
    supportsAttemptSession,
    rotateAttemptSession,
  ]);

  // --- Interface aktif berpindah ----------------------------------------------------------
  const activePort = routerRotation.status?.activePort ?? '';
  const { movedTo } = routerRotation;
  const previousPortRef = useRef(activePort);
  useEffect(() => {
    const previous = previousPortRef.current;
    previousPortRef.current = activePort;
    if (previous === activePort || activePort === '') return;
    const device = currentDeviceRef.current;
    if (movedTo !== activePort) {
      // Port akhirnya TERBACA (bukan dipindah): perangkat yang sudah terbaca memang ada di port ini. Perangkat yang sedang
      // di-inject diperiksa tersendiri karena bisa sudah terputus (reboot).
      const injecting = injectDeviceRef.current;
      if (injecting?.interface === '') {
        const known = { ...injecting, interface: activePort };
        renameDevice(injecting, known);
        injectDeviceRef.current = known;
        setInjectDevice(known);
      }
      if (device?.interface === '') {
        const known = { ...device, interface: activePort };
        renameDevice(device, known);
        selectDevice(known);
        return;
      }
    }
    if (previous !== '' || movedTo === activePort) {
      rotateAttemptSession();
      deniedRef.current = false;
      askedRef.current.clear();
      setCredentialsExhausted(false);
      setSimilarExhausted(false);
    }
    if (!device || device.interface === activePort) return;
    // Alamat perangkat sama di semua interface: tanpa ini serial perangkat lama tetap dipakai bila perangkat di interface
    // baru langsung menjawab ping.
    apply({ type: 'ping-device', ok: false, serial: '' });
    setInfo(null);
    selectDevice(null);
  }, [activePort, movedTo, apply, renameDevice, selectDevice, rotateAttemptSession]);

  // --- Percobaan ulang readInfo setelah kredensial ditambah/diubah (Task 13, Task 9 OCR) ---
  // Membandingkan tanda `(id, username, password, altTotal)` — BUKAN referensi `rows` — sehingga perubahan
  // `state` baris saja (`waiting` -> `trying` -> `rejected`) tidak memanggil `readInfo` ulang terus-menerus.
  const credentialSig = credentialSignature(credentialQueue.rows);
  const previousCredentialSigRef = useRef(credentialSig);
  useEffect(() => {
    if (!credentialQueue.supported) return;
    if (credentialSig === previousCredentialSigRef.current) return;
    previousCredentialSigRef.current = credentialSig;
    if (!deniedRef.current) return;
    deniedRef.current = false;
    setCredentialsExhausted(false);
    setSimilarExhausted(false);
    readInfoRef.current();
  }, [credentialSig, credentialQueue.supported]);

  // --- Loop ping router jump --------------------------------------------------------------
  useEffect(() => {
    const host = routerHost;
    if (!brand || host === '') return;

    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      });
    apply({ type: 'ping-router', ok: false });

    void (async () => {
      while (alive) {
        let ok = false;
        let kind: PingKind = 'error';
        try {
          const result = await bridge.device.ping(host);
          ok = result.ok;
          kind = result.kind;
        } catch {
          // galat jaringan/IPC = ping gagal
        }
        if (!alive) return;
        apply({ type: 'ping-router', ok });
        await sleep(nextPingDelayMs(kind));
      }
    })();

    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [bridge, brand, routerHost, apply]);

  // --- Inject -----------------------------------------------------------------------------
  /**
   * G6 (fase 6 potongan, Task 8): tandai interface yang BARU SELESAI diinject (sebelum rotasi berjalan -- pesan ini soal
   * interface yang baru selesai, bukan yang akan dituju), lalu bila ada lebih dari satu kandidat, majukan rotasi ke
   * kandidat berikutnya.
   */
  const advanceInterface = useCallback(
    async (deviceRef: () => DeviceRef) => {
      const rotation = currentOf(routerRotationRef);
      const activePort = rotation.status?.activePort ?? null;
      if (activePort !== null) {
        setCompletedInterfaces((previous) =>
          previous.has(activePort) ? previous : new Set(previous).add(activePort),
        );
      }
      if (rotation.candidates.length <= 1) return;
      const currentIndex = rotation.candidates.indexOf(activePort ?? '');
      const targetIndex =
        currentIndex === -1 ? 0 : nextBridgeIndex(currentIndex, rotation.candidates.length, true);
      const rotationTarget = rotation.candidates[targetIndex];
      if (rotationTarget === undefined) return;
      const rotationResult = await rotation.switchTo(rotationTarget);
      if (!rotationResult.ok) {
        // Minor (review akhir): "interface tetap di posisi semula" bisa SALAH untuk outcome `verify-failed`
        // (port mungkin sudah berpindah, hanya verifikasi yang gagal) dan `busy` (bukan soal posisi port
        // sama sekali) -- pesan netral, arahkan periksa status alih-alih mengklaim keadaan port secara pasti.
        noteDevice(
          deviceRef(),
          'Rotasi otomatis gagal. Cek interface aktif, pindah manual lewat tombol panah bila perlu.',
        );
      }
    },
    [noteDevice],
  );

  const runInject = useCallback(async () => {
    const start = stateRef.current;
    const brandName = start.brand;
    const config = profileOf(bundleRef.current, brandIdRef.current);
    if (!canInject(start) || !brandName || !start.firmwareCode) return;
    if (config?.driver !== brandName) return;
    // Semua field form wajib terisi (juga bagi Auto Inject): jaring pengaman di luar tombol yang dinonaktifkan.
    if (!formCompleteRef.current) return;
    // Bundel sedang diunduh, atau draft belum siap/rusak/penuh (serial hasil inject tak boleh hilang): inject tak dimulai.
    if (injectBlockerRef.current !== null) return;
    const host = config.modes.single.ip;
    if (host === '') return;

    // Penjaga re-entry: diklaim sinkron sebelum kerja async apa pun.
    apply({ type: 'inject-start' });
    if (!stateRef.current.injecting) return;

    const serial = start.serial;
    // Tipe (= Item Serial Number), BU, dan lokasi dicatat sesuai pilihan saat inject dimulai (bukan saat selesai), agar
    // tak berubah di tengah jalan.
    const picked = tipeRef.current;
    const target = { ...targetRef.current };
    const credentials = credentialsRef.current;
    const device = {
      model: infoRef.current?.model ?? '',
      serial,
      country: infoRef.current?.country ?? '',
      address: host,
    };
    const id = newInjectId();
    injectIdRef.current = id;
    liveIdRef.current = id;
    // Inject baru: baris draft lebih-awal (bila ada) milik percobaan SEBELUMNYA, bukan ini.
    verifyingAddRef.current = null;
    secretsRef.current = credentialQueue.supported
      ? // Kandidat sesungguhnya yang dipakai PROSES UTAMA (bawaan profil lalu antrean, berurutan) tidak diketahui
        // renderer: samarkan SEMUA kandidat yang mungkin terpakai, bukan hanya satu.
        [config.password, ...credentialQueue.rows.map((row) => row.password)].filter(
          (secret) => secret !== '',
        )
      : [credentials.password];
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    const startedOn = currentDeviceRef.current ?? {
      interface: routerRotationRef.current.status?.activePort ?? '',
      serial,
    };
    injectDeviceRef.current = startedOn;
    setInjectDevice(startedOn);
    // Dibaca tiap kali dipakai: kuncinya dipindah bila interface baru diketahui di tengah inject.
    const deviceRef = () => injectDeviceRef.current ?? startedOn;
    updateDevice(startedOn, (record) => ({
      address: host,
      firmware: start.firmwareCode ?? '',
      // Hasil percobaan sebelumnya tidak boleh dipastikan oleh bacaan sesudah percobaan ini.
      last: null,
      ssh: [],
      log: [...record.log, logLine('Proses inject dimulai')],
    }));
    const about = [device.model, serial].filter((part) => part !== '').join(' · ');
    if (!start.autoInject) heldNoticeRef.current = null;
    const showLoading = () => {
      heldNoticeRef.current = null;
      toast.loading('Proses inject', {
        id: INJECT_TOAST,
        description: about,
        duration: Number.POSITIVE_INFINITY,
        closeButton: true,
      });
    };
    pendingToastRef.current = heldNoticeRef.current === null ? null : showLoading;
    if (pendingToastRef.current === null) showLoading();
    const reportDraft = (added: AddInjectedResult | null) => {
      if (added === 'added') {
        noteDevice(deviceRef(), 'Serial tercatat di draft', 'success');
        toast.success(`SN ${normalizeSerial(serial)} tercatat di draft`);
        return;
      }
      const text =
        added === 'duplicate'
          ? 'Serial sudah ada di draft'
          : added === 'full'
            ? supportsSingleEvents(bridge)
              ? 'Draft penuh, serial dicatat setelah ada tempat'
              : 'Draft penuh, serial tidak dicatat'
            : 'Serial belum tersimpan ke draft (penyimpanan gagal)';
      noteDevice(deviceRef(), text, added === 'duplicate' ? 'warning' : 'error');
      if (added === 'duplicate') toast.info(`SN ${normalizeSerial(serial)} sudah ada di draft`);
      else toast.error(text, { description: `SN ${normalizeSerial(serial)}`, duration: 10_000 });
    };
    setProgress({ id, stage: 'connecting', message: '', running: true, outcome: null });
    const firmwareLabel =
      firmwaresOf(bundleRef.current, brandName, config.brandId).find(
        (firmware) => firmware.code === start.firmwareCode,
      )?.label || start.firmwareCode;

    let result: InjectResult;
    const queueAtStart = credentialSigRef.current;
    try {
      result = await bridge.inject.run({
        id,
        brand: brandName,
        brandId: config.brandId,
        firmwareCode: start.firmwareCode,
        target: credentialQueue.supported
          ? { ip: host }
          : { ip: host, username: credentials.username, password: credentials.password },
        // Butir 70: bacaan SEBELUM skrip dijalankan (sudah terbaca/ditampilkan sebelum tombol Inject ditekan) —
        // proses utama memakainya LANGSUNG untuk tahap `verifying`, tanpa menunggu bacaan baru pasca-skrip (skrip
        // inject rutin diakhiri reboot perangkat sehingga bacaan baru nyaris selalu time-out).
        knownInfo: { model: device.model, serial: device.serial, country: device.country },
        ...(supportsAttemptSession ? { attemptSession: attemptSessionRef.current } : {}),
        // Bahan baris draft bila tampilan dimuat ulang sebelum hasilnya dicatat.
        ...(supportsSingleEvents(bridge)
          ? {
              record: {
                itemId: picked?.id ?? '',
                itemLabel: (picked?.name ?? '').slice(0, 200),
                serialCount: picked?.item.serialCount === 2 ? (2 as const) : (1 as const),
                buId: target.buId ?? '',
                buLabel: target.buLabel ?? '',
                locationId: target.locationId ?? '',
                locationLabel: target.locationLabel ?? '',
                firmware: injectText(firmwareLabel),
                interface: injectText(startedOn.interface),
              },
            }
          : {}),
      });
    } catch (error) {
      result = {
        ok: false,
        stage: 'failed',
        message: safeErrorMessage(error, secretsRef.current),
      };
    }

    const outcome = result.ok ? 'success' : result.stage === 'cancelled' ? 'cancelled' : 'failed';
    const message = safeLine(result.message, secretsRef.current);

    // SN-lebih-awal (butir 64): bila tahap `verifying` sudah mencatat baris draft untuk inject INI (`id` yang
    // sama), tunggu penyimpanannya di sini — hasil akhir (termasuk needsRecheck di bawah) tidak boleh mendahului.
    const pendingVerifyingAdd = currentOf(verifyingAddRef);
    const verifyingAdd =
      pendingVerifyingAdd !== null && pendingVerifyingAdd.id === id ? pendingVerifyingAdd : null;
    let added: AddInjectedResult | null = null;
    if (verifyingAdd) {
      try {
        added = await verifyingAdd.promise;
      } catch {
        added = null;
      }
    }

    // Hanya bacaan SESUDAH skrip yang menjadi bukti negara (bukan bacaan pra-skrip tahap `verifying`).
    const readCountry = outcome === 'success' ? countryLabel(result.info?.country ?? '') : '';
    const unverified = outcome === 'success' && !isIndonesia(readCountry);

    if (outcome === 'success') {
      // Dicatat HANYA setelah sukses; `injecting` tetap menyala sampai pencatatan selesai agar
      // pembacaan serial berikutnya (perangkat yang sama) sudah melihat draft terbaru.
      injectedSerialsRef.current.add(normalizeSerial(serial));
      if (verifyingAdd) {
        // Sudah dicatat lebih awal (tahap verifying): jangan mencatat ulang (addInjected sendiri aman dipanggil
        // dua kali karena menolak duplikat, tetapi memanggilnya di sini hanya akan menambah log "sudah ada" yang
        // membingungkan, seolah ada masalah).
        reportDraft(added);
      } else {
        // Jalur lama (jembatan tanpa tahap `verifying`+`info`, mis. fake bridge di tes): catat sekarang seperti semula.
        try {
          const recorded = await draftRef.current.addInjected({
            clientId: singleClientId(id),
            serial,
            itemId: picked?.id ?? '',
            itemLabel: picked?.name ?? '',
            serialCount: picked?.item.serialCount === 2 ? 2 : 1,
            buId: target.buId ?? '',
            buLabel: target.buLabel ?? '',
            locationId: target.locationId ?? '',
            locationLabel: target.locationLabel ?? '',
          });
          added = recorded;
          reportDraft(recorded);
        } catch {
          reportDraft(null);
        }
      }

      // DI-AWAIT sebelum `injecting` kembali ke `false` di bawah agar Auto Inject tidak mencoba menginject perangkat
      // berikutnya selagi rotasi masih menulis port router (lihat Catatan await, brief Task 8).
      // Belum terverifikasi = port dipertahankan agar perangkat yang sedang memulai ulang dapat dibaca lagi.
      if (!unverified) await advanceInterface(deviceRef);
    } else if (verifyingAdd) {
      reportDraft(added);
    }
    apply({ type: 'inject-done', outcome });
    if (outcome === 'success') setInfo(null); // dibaca ulang pada ping berikutnya
    if ((outcome === 'failed' || unverified) && verifyingAdd) {
      // Skrip selesai tetapi belum terverifikasi: serial lama dilepas agar perangkat dibaca ulang walau ia hidup lagi
      // di antara dua ping. Bacaan itulah yang memastikan hasilnya (efek "Inject dipastikan" di bawah).
      setInfo(null);
      apply({ type: 'ping-device', ok: stateRef.current.devicePingable, serial: '' });
    }
    // Dicatat untuk semua hasil, juga kredensial ditolak (dialog progres ditutup, tetapi percobaannya tetap gagal).
    // `info`: hasil baca-ulang verifikasi (butir 64), dari `result` (jembatan baru) atau dari tahap `verifying`
    // yang sudah terlihat (jaring pengaman bila `result.info` entah mengapa tak ikut pada hasil akhir).
    const info = result.info ?? verifyingAdd?.info;
    const country = readCountry;
    const summary =
      outcome === 'success'
        ? successText(country)
        : outcome === 'cancelled'
          ? 'Inject dibatalkan'
          : `Inject gagal: ${message}`;
    // Hasil ikut ke data Serial Number lewat baris draftnya. SN yang sudah tercatat lebih awal (tahap `verifying`) tetap
    // ada walau inject akhirnya gagal atau dibatalkan; hasilnya itulah yang menandainya "perlu dicek ulang".
    if (outcome === 'success' || verifyingAdd) {
      const saved = await draftRef.current
        .recordInject(verifyingAdd?.info.serial ?? serial, {
          outcome,
          at: new Date().toISOString(),
          model: injectText(info?.model || device.model),
          country: injectText(country),
          firmware: injectText(firmwareLabel),
          interface: injectText(deviceRef().interface),
        })
        .catch(() => false);
      // Dibuang hanya setelah barisnya benar-benar tersimpan; selain itu dicoba lagi lewat peristiwa tertunda.
      if (saved && (added === 'added' || added === 'duplicate') && supportsSingleEvents(bridge)) {
        await bridge.inject.ack?.([id]).catch(() => undefined);
      }
    }
    liveIdRef.current = null;
    updateDevice(deviceRef(), (record) => ({
      last: {
        outcome,
        at: Date.now(),
        message,
        device,
        info,
        ...(unverified ? { unverified: true as const } : {}),
        brandId: config.brandId,
      },
      info: info ?? record.info,
      log: [...record.log, logLine(summary, OUTCOME_KIND[outcome])],
    }));
    injectDeviceRef.current = null;
    setInjectDevice(null);
    const ended = { id: INJECT_TOAST, closeButton: true };
    pendingToastRef.current = null;
    const heldNotice = result.held ? `${about}: ${message}` : null;
    const repeated = heldNotice !== null && heldNotice === heldNoticeRef.current;
    heldNoticeRef.current = heldNotice;
    if (repeated) {
      // Keadaannya tetap tampil di Hasil inject.
    } else if (unverified) {
      toast.warning(summary, { ...ended, description: about, duration: 10_000 });
    } else if (outcome === 'success') {
      toast.success(summary, { ...ended, description: about, duration: 5_000 });
    } else if (outcome === 'cancelled') {
      toast.warning(summary, { ...ended, description: about, duration: 5_000 });
    } else {
      toast.error(result.held ? 'Inject ditahan' : 'Inject gagal', {
        ...ended,
        description: `${about}: ${message}`,
        duration: 10_000,
      });
    }

    if (result.held && mountedRef.current) {
      // Perangkat belum tersentuh: percobaan ini tidak menghabiskan jatah Auto Inject serial itu, tetapi diberi jeda agar
      // router yang tidak terbaca tidak dihantam terus.
      setHeldCount((count) => count + 1);
      if (heldTimerRef.current) clearTimeout(heldTimerRef.current);
      const key = normalizeSerial(serial);
      heldTimerRef.current = setTimeout(() => {
        if (lastAutoSerialRef.current === key) lastAutoSerialRef.current = null;
        setAutoRetry((count) => count + 1);
      }, HELD_RETRY_MS);
    }

    if (outcome === 'failed' && isCredentialFailure(result.message)) {
      // Kredensial ditolak: dialog progres ditutup.
      setProgress(null);
      // Antrean berubah selagi inject berjalan: penolakan ini sudah basi, jangan mengunci.
      if (credentialQueue.supported && credentialSigRef.current !== queueAtStart) {
        toast.info('Antrean kredensial berubah. Tekan Inject lagi.');
        return;
      }
      if (credentialQueue.supported) {
        // Kandidat sudah dicoba habis oleh proses utama (lihat `readInfo`): berhenti sampai kredensial
        // ditambah/diubah, bukan dialog kredensial lama.
        deniedRef.current = true;
        setCredentialsExhausted(true);
        if (canTryCredential) askCredential();
      } else {
        requestCredentials('Perangkat menolak username atau password.');
      }
      return;
    }

    setProgress({
      id,
      stage: outcome === 'success' ? 'completed' : outcome === 'cancelled' ? 'cancelled' : 'failed',
      message,
      running: false,
      outcome,
    });
    if (outcome !== 'failed' && mountedRef.current) {
      closeTimerRef.current = setTimeout(() => {
        setProgress((current) => (current?.id === id ? null : current));
      }, AUTO_CLOSE_MS);
    }
  }, [
    bridge,
    apply,
    requestCredentials,
    credentialQueue.supported,
    credentialQueue.rows,
    updateDevice,
    noteDevice,
    advanceInterface,
    askCredential,
    canTryCredential,
    supportsAttemptSession,
  ]);

  /** Tampilan tidak boleh dimuat ulang sendiri sampai hasilnya selesai dicatat, bukan hanya sampai SSH selesai. */
  const injectSafely = useCallback(() => runBusy(runInject), [runInject]);

  // --- Inject diverifikasi sesudah perangkat terbaca lagi ----------------------------------
  // Skrip sudah selesai tetapi negaranya belum terbukti (biasanya perangkat memulai ulang): begitu SN yang sama terbaca
  // dengan negara Indonesia, hasilnya terverifikasi (keputusan pemilik 2026-12-27). Diturunkan dari catatan perangkat, jadi tetap berlaku sesudah tampilan dimuat ulang. Harus sebelum efek Auto Inject: serialnya
  // ditandai selesai lebih dulu.
  useEffect(() => {
    if (info === null || state.injecting || draft.status !== 'ready') return;
    if (confirmingRef.current || unsavedInfoRef.current === info) return;
    const record = awaitingReboot(records, info.serial);
    if (!record?.last) {
      // SN tanpa catatan perangkat (tergeser `RECORDS_MAX`) atau yang catatannya lebih lama daripada hasil di draft atau
      // yang ditunggu (mis. di-inject ulang lewat Multi): hasil itu tetap diverifikasi.
      const serial = normalizeSerial(info.serial);
      if (!isIndonesia(info.country)) return;
      const inject =
        draft.rows.find((entry) => entry.serial === serial)?.inject ?? waitingInject(serial);
      if (inject?.outcome !== 'success' || isIndonesia(inject.country)) return;
      const injectedAt = Date.parse(inject.at);
      if (
        records.some(
          ({ last, serial: owner }) =>
            last && last.at >= injectedAt && normalizeSerial(owner) === serial,
        )
      ) {
        return;
      }
      // Sebelum efek Auto Inject: perangkat yang baru dipastikan tidak di-inject ulang.
      injectedSerialsRef.current.add(serial);
      void draft
        .recordInject(serial, {
          ...inject,
          at: nextInjectAt(inject.at, Date.now()),
          country: injectText(countryLabel(info.country)),
        })
        .catch(() => undefined);
      return;
    }
    const { last } = record;
    if (!isIndonesia(info.country)) return;
    const now = Date.now();
    const country = countryLabel(info.country);
    const summary = successText(country);
    const key = normalizeSerial(info.serial);
    injectedSerialsRef.current.add(key);
    confirmingRef.current = true;
    void runBusy(async () => {
      try {
        // Draft disimpan lebih dulu: bila aplikasi mati di tengah, catatan yang masih gagal membuatnya diulang.
        const row = draft.rows.find((entry) => entry.serial === key);
        // Hasil di baris draft menang; baris tanpa hasil (SN di-scan lagi) tidak menghapus yang ditunggu.
        const inject = row?.inject ?? waitingInject(key);
        if (inject) {
          const saved = await draft
            .recordInject(info.serial, {
              ...inject,
              outcome: 'success',
              at: nextInjectAt(inject.at, now),
              model: injectText(info.model),
              country: injectText(country),
            })
            .catch(() => false);
          if (!saved) {
            unsavedInfoRef.current = info;
            toast.error('Hasil inject belum tersimpan ke draft', { description: `SN ${key}` });
            return;
          }
        }
        // Di-inject ulang selagi draft disimpan: hasil percobaan baru itu yang berlaku.
        if (stateRef.current.injecting) return;
        const { unverified: _unverified, ...rest } = last;
        const confirmed: InjectLastResult = {
          ...rest,
          outcome: 'success',
          at: now,
          message: 'Perangkat terbaca lagi sesudah skrip selesai',
          info,
        };
        // Perangkat dapat terbaca lagi di interface lain: hasilnya ditulis juga ke catatan yang sedang tampil.
        const shown = currentDeviceRef.current;
        const targets: DeviceRef[] = [record];
        if (
          shown &&
          normalizeSerial(shown.serial) === key &&
          recordKey(shown.interface, shown.serial) !== record.key
        ) {
          targets.push(shown);
        }
        for (const target of targets) {
          updateDevice(target, (current) => ({
            info,
            last: confirmed,
            log: [...current.log, logLine(summary, 'success')],
          }));
        }
        setProgress((current) => (current?.running ? current : null));
        toast.success(summary, {
          id: INJECT_TOAST,
          description: [info.model, info.serial].filter((part) => part !== '').join(' · '),
          duration: 5_000,
          closeButton: true,
        });
        const rotation = currentOf(routerRotationRef);
        const activePort = rotation.status?.activePort ?? '';
        if (
          modeRef.current === 'single' &&
          now - last.at <= REBOOT_ADVANCE_MS &&
          last.brandId === brandIdRef.current &&
          !rotation.switching &&
          activePort !== '' &&
          activePort === record.interface
        ) {
          await advanceInterface(() => record);
        }
      } finally {
        confirmingRef.current = false;
      }
    });
  }, [info, state.injecting, draft, records, updateDevice, advanceInterface]);

  // --- Jembatan v31: inject dari sebelum tampilan dimuat ulang, dan hasil yang belum dicatat -------
  const recordPending = useCallback(
    async (event: SingleInjectEvent): Promise<boolean> => {
      const country = countryLabel(event.country);
      const inject: SerialInject = {
        outcome: event.outcome,
        at: event.at,
        model: injectText(event.model),
        country: injectText(country),
        firmware: injectText(event.firmware),
        interface: injectText(event.interface),
      };
      const added = await draftRef.current.addInjected({
        clientId: singleClientId(event.eventId),
        serial: event.serial,
        itemId: event.itemId,
        itemLabel: event.itemLabel,
        serialCount: event.serialCount,
        buId: event.buId,
        buLabel: event.buLabel,
        locationId: event.locationId,
        locationLabel: event.locationLabel,
        injectedAt: event.at,
        inject,
      });
      const key = normalizeSerial(event.serial);
      if (added !== 'added' && added !== 'duplicate') {
        if (!unsavedEventsRef.current.has(event.eventId)) {
          unsavedEventsRef.current.add(event.eventId);
          toast.error('Hasil inject belum tersimpan ke draft', {
            description: `SN ${key}`,
            duration: 10_000,
          });
        }
        return false;
      }
      const unverified = event.outcome === 'success' && !isIndonesia(country);
      const message = safeLine(event.message, secretsRef.current);
      const summary =
        event.outcome === 'success'
          ? successText(country)
          : event.outcome === 'cancelled'
            ? 'Inject dibatalkan'
            : event.message === UNKNOWN_INJECT_MESSAGE
              ? `${message}, perlu dicek ulang`
              : `Inject gagal: ${message}`;
      if (event.outcome === 'success') injectedSerialsRef.current.add(key);
      const at = Date.parse(event.at);
      // `info` menandai skrip selesai (`awaitingReboot`): skrip yang putus di tengah tidak boleh naik menjadi berhasil.
      const info =
        event.outcome === 'success' || event.scriptDone
          ? { model: event.model, serial: event.serial, country: event.country }
          : undefined;
      updateDevice({ interface: event.interface, serial: event.serial }, (current) =>
        current.last && current.last.at >= at
          ? {}
          : {
              address: event.address,
              last: {
                outcome: event.outcome,
                at,
                message,
                info,
                brandId: event.brandId,
                ...(unverified ? { unverified: true as const } : {}),
              },
              log: [...current.log, logLine(summary, OUTCOME_KIND[event.outcome])],
            },
      );
      const show = event.outcome !== 'success' || unverified ? toast.warning : toast.success;
      show(summary, {
        id: INJECT_TOAST,
        description: `SN ${key} tercatat di draft`,
        duration: 10_000,
        closeButton: true,
      });
      return true;
    },
    [updateDevice],
  );
  const resumed = useSingleEvents({
    bridge,
    draft,
    injecting: state.injecting,
    liveIdRef,
    record: recordPending,
  });
  resumedRef.current = resumed !== null;
  if (resumed) injectBlockerRef.current = RESUMED_BLOCK;
  useEffect(() => {
    if (!resumed) return;
    const device = { interface: resumed.interface, serial: resumed.serial };
    injectIdRef.current = resumed.id;
    injectDeviceRef.current = device;
    setInjectDevice(device);
    setProgress({
      id: resumed.id,
      stage: 'connecting',
      message: '',
      running: true,
      outcome: null,
    });
    return () => {
      injectDeviceRef.current = null;
      setInjectDevice(null);
      setProgress((current) => (current?.id === resumed.id ? null : current));
    };
  }, [resumed]);

  // --- Auto inject ------------------------------------------------------------------------
  // biome-ignore lint/correctness/useExhaustiveDependencies: `autoRetry` sengaja menjadi pemicu
  useEffect(() => {
    // Keadaan sudah diubah efek lain pada render ini (mis. bundel berganti): tunggu render berikutnya.
    if (state !== stateRef.current) return;
    if (state.serial === '') {
      lastAutoSerialRef.current = null;
      return;
    }
    // Serial yang sudah ada di draft tak di-inject ulang otomatis (cocokkan dengan bentuk web: MAC tanpa pemisah).
    if (!state.autoInject || !canInject(state) || draft.isRegistered(state.serial)) return;
    if (injectBlocker !== null) return;
    // Rotasi interface (manual lewat tombol/dropdown, atau G6 pasca-inject sebelumnya) sedang menulis port
    // router: pola sama dengan `activeBlock` yang menahan inject Multi selama `prepareBridge` berjalan (fase 6
    // potongan, Catatan gerbang `switching`, brief Task 8) -- tanpa ini, galat `routerSyncBusy()`/`canWriteRouter()`
    // (task 6) akan membuat inject OTOMATIS ini gagal dengan pesan yang membingungkan operator.
    if (routerRotation.switching) return;
    // Form belum lengkap: tidak ditandai sebagai sudah dicoba, jadi jalan sendiri begitu form dilengkapi.
    if (!formComplete) return;
    const key = normalizeSerial(state.serial);
    if (injectedSerialsRef.current.has(key) || lastAutoSerialRef.current === key) return;
    lastAutoSerialRef.current = key;
    void injectSafely();
  }, [
    state,
    draft,
    injectBlocker,
    formComplete,
    injectSafely,
    routerRotation.switching,
    autoRetry,
  ]);

  // --- Aksi -------------------------------------------------------------------------------
  const select = useCallback(
    (nextBrandId: string, firmwareCode: string | null) => {
      const next = profileOf(bundleRef.current, nextBrandId);
      if (!next) return;
      if (brandIdRef.current !== next.brandId) {
        // Merk tak boleh berganti di tengah inject: baris draft dan rotasi sesudahnya memakai Merk ini.
        if (stateRef.current.injecting) return;
        brandIdRef.current = next.brandId;
        setBrandId(next.brandId);
        forgetBrandState(next);
      }
      apply({ type: 'select', brand: next.driver, firmwareCode });
    },
    [apply, forgetBrandState],
  );

  const setForm = useCallback((form: { target: PendingTarget; complete: boolean }) => {
    targetRef.current = form.target;
    formCompleteRef.current = form.complete;
    setFormComplete(form.complete);
  }, []);

  const selectTipe = useCallback(
    (item: CatalogItemDto | null) => {
      const selected = profileOf(bundleRef.current, brandIdRef.current);
      // Tipe milik Merk lain (daftar lama) ditolak.
      if (!item || !selected || tipeOptionsFor([item], selected).length === 0) {
        clearTipe();
        return;
      }
      const application = resolveTypeApplication(item, bundleRef.current, selected.brandId);
      const next: TipeSelection = { id: item.id, name: item.model, item, application };
      tipeRef.current = next;
      setTipe(next);
      // Firmware ikut Tipe bila berlaku; selain itu dikosongkan dan dipilih manual (perilaku aplikasi lama).
      apply({
        type: 'select',
        brand: selected.driver,
        firmwareCode: application.ok ? application.firmwareCode : null,
      });
    },
    [apply, clearTipe],
  );

  // Menutup aplikasi desktop menghitung Auto Inject sebagai kegiatan.
  useEffect(() => (state.autoInject ? holdAutoInject() : undefined), [state.autoInject]);

  const toggleAuto = useCallback(
    (on: boolean) => {
      lastAutoSerialRef.current = null;
      apply({ type: 'toggle-auto', on });
    },
    [apply],
  );

  // "Hentikan" saat menutup aplikasi: Auto Inject dimatikan dan tetap mati bila penutupan batal.
  useEffect(
    () =>
      bridge.app?.onStopping?.((stopping) => {
        if (stopping) toggleAuto(false);
      }),
    [bridge, toggleAuto],
  );

  const cancel = useCallback(() => {
    const id = injectIdRef.current;
    if (id) void bridge.inject.cancel(id).catch(() => undefined);
  }, [bridge]);

  const submitCredentials = useCallback(
    (username: string, password: string) => {
      const target = tryTargetRef.current;
      const testable = stateRef.current.devicePingable;
      if (bridge && target && testable && canTryCredential && credentialQueue.supported) {
        if (tryingRef.current) return;
        tryingRef.current = true;
        dismissedRef.current = false;
        const port = routerRotationRef.current.status?.activePort;
        void bridge.credentials
          .tryDevice({ ...target, username, password, ...(port ? { port } : {}) })
          .catch(() => ({ ok: false as const, error: 'UNAVAILABLE' as const }))
          .then((result) => {
            tryingRef.current = false;
            // Mode sudah berganti selagi diuji.
            if (modeRef.current !== 'single') return;
            if (!result.ok) {
              // Operator sudah menutup dialog selagi diuji: jangan dibuka lagi.
              if (dismissedRef.current) return;
              setCredentialPrompt({
                username,
                password,
                reason:
                  result.error === 'PERMISSION_DENIED'
                    ? 'Login ditolak. Periksa username dan password.'
                    : 'Perangkat tidak menjawab. Coba lagi.',
              });
              return;
            }
            // Inject memakai kredensial yang baru terbukti ini.
            credentialsRef.current = { username, password };
            typedForRef.current = brandIdRef.current;
            askedRef.current.clear();
            deniedRef.current = false;
            setCredentialsExhausted(false);
            setSimilarExhausted(false);
            setCredentialPrompt(null);
            readInfoRef.current();
          });
        return;
      }
      credentialsRef.current = { username, password };
      typedForRef.current = brandIdRef.current;
      deniedRef.current = false;
      setCredentialPrompt(null);
    },
    [bridge, canTryCredential, credentialQueue.supported],
  );

  const closeProgress = useCallback(() => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    setProgress((current) => (current && !current.running ? null : current));
  }, []);

  const openCredentials = useCallback(() => {
    const { username, password } = credentialsRef.current;
    setCredentialPrompt({ username, password, reason: '' });
  }, []);

  const dismissCredentials = useCallback(() => {
    dismissedRef.current = true;
    setCredentialPrompt(null);
  }, []);

  const shownRef = injectDevice ?? currentDevice;
  const currentKey = shownRef ? recordKey(shownRef.interface, shownRef.serial) : null;
  const picked = pickRecord(records, currentKey, activePort);
  // Selama di-inject, catatan itu apa adanya: hasil dan SSH lama di port lain tak boleh tampil sebagai yang berjalan.
  const device = picked && !injectDevice ? withSerialHistory(records, picked) : picked;

  return {
    // Inject yang dilanjutkan terlihat sebagai sedang berjalan oleh semua pembaca (form, mode, sidebar).
    state: resumed ? { ...state, injecting: true } : state,
    bundle,
    bundleStatus,
    pendingBundle,
    brandId,
    profile,
    info,
    tipe,
    device,
    deviceConnected: device !== null && currentDevice !== null && device.key === currentKey,
    loading,
    progress,
    lastResult: device?.last ?? null,
    credentialPrompt,
    credentialQueue,
    credentialsExhausted,
    similarExhausted,
    canTestCredential: canTryCredential && state.devicePingable,
    injectBlocker: resumed ? RESUMED_BLOCK : injectBlocker,
    routerRotation,
    completedInterfaces,
    heldCount,
    actions: {
      select,
      selectTipe,
      setForm,
      inject: () => void injectSafely(),
      cancel,
      toggleAuto,
      submitCredentials,
      syncBundle,
      applyBundle,
      closeProgress,
      openCredentials,
      dismissCredentials,
    },
  };
}
