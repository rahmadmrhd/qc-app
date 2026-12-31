// Dialog "Terapkan konfigurasi router" (langkah 3, terapkan selisih router jump): tiga fase Tinjau/Berjalan/Selesai
// (pola `bulk-export-dialog.tsx`, spek §5.4). Tinjau membaca selisih lewat `bridge.routerSync.readDiff()`, lalu
// membangun rencana SENDIRI lewat `buildApplyPlan` (murni, dari `@countrylock/router`) memakai `connectedHost: ''`
// (string kosong tak pernah cocok dengan alamat router nyata, jadi hasilnya SELALU rencana penuh tanpa yang
// diblokir) -- langkah yang sungguh diblokir (dihitung proses utama dengan host NYATA, yang renderer tak pernah
// tahu) dikurangkan dari rencana lokal itu memakai `blockedBySelfConnection` yang dikembalikan `readDiff`. Dengan
// resep ini, langkah yang dikirim ke `backupAndApply` identik -- isi dan urutan -- dengan rencana resmi yang
// dihitung ulang proses utama sebelum menulis; sandi router tidak pernah melewati komponen ini.
//
// Sandi router tidak pernah terlihat di sini (spek §5.4): `routerSync` hanya membawa diff/rencana/progres.

import { ROUTER_SYNC_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import type { QcBridge, RouterDiffOutcome, RouterProbeOutcome } from '@countrylock/bridge-contract';
import type {
  ApplyFailure,
  ApplyFailureReason,
  ApplyObjectType,
  ApplyStep,
  DiffItemKind,
  RouterDiff,
  RouterFilePlan,
  RouterFileSyncFailure,
  RouterFileSyncProgress,
  RouterFileSyncResult,
  RouterInventory,
} from '@countrylock/router';
import { buildApplyPlan, sanitizeMndpText } from '@countrylock/router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatBytes } from '@/components/file-dialog/accept';
import { UploadProgress } from '@/components/file-dialog/upload-progress';
import { BusyLabel } from '@/components/spinner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export function supportsRouterSync(bridge: QcBridge | null): bridge is QcBridge {
  return (
    bridge !== null &&
    bridge.version >= ROUTER_SYNC_BRIDGE_VERSION &&
    typeof bridge.routerSync === 'object' &&
    bridge.routerSync !== null
  );
}

const TYPE_LABEL: Record<ApplyObjectType, string> = {
  bridge: 'Bridge',
  address: 'Address',
  dhcpServer: 'DHCP Server',
  dhcpNetwork: 'DHCP Network',
  nat: 'NAT',
  pool: 'Pool',
};

/** Nama keenam jenis objek yang dilacak, dipakai di teks "Konfigurasi router sudah sesuai" (perbaikan final
 *  #5a) -- dihitung dari `TYPE_LABEL` (bukan ditulis ulang) supaya tak diam-diam menyimpang bila jenis objek
 *  baru ditambah, dan supaya klaimnya SENGAJA terbatas ke enam jenis yang dilacak aplikasi ini, bukan "seluruh
 *  router" (router bisa punya pengaturan lain, DNS/NTP/routing, yang di luar cakupan fitur ini). */
const ALL_TYPES_LABEL = Object.values(TYPE_LABEL).join(', ');

/** Pesan per hasil probe gagal; mengikuti gaya `router/verdict.ts` (bukan nilai baru, hanya disalin untuk konteks dialog ini). */
const PROBE_MESSAGE: Record<RouterDiffOutcome, string> = {
  unreachable: 'Router tidak terjangkau.',
  'auth-failed': 'Kredensial router ditolak atau tak punya izin. Lihat label pada perangkat.',
  'not-v7': 'RouterOS bukan v7.',
  'bad-response': 'Jawaban router tak dikenal (mungkin RouterOS 6 atau perangkat lain).',
  unavailable: 'Router tak dapat dibaca saat ini. Coba periksa lagi nanti.',
  cancelled: 'Pemeriksaan dibatalkan. Coba lagi.',
  'files-unreadable':
    'Router terbaca, tetapi daftar berkasnya tidak. Coba lagi; bila berulang, periksa penyimpanan router.',
};

/** Teks per `ApplyFailureReason` (perbaikan final #1) -- `changed-since-review` memakai TEKS SAMA PERSIS dengan
 *  G3 (spek §8, hanya disesuaikan ke sentence case): "berubah sejak ditinjau, hitung ulang diff". */
const REASON_LABEL: Record<ApplyFailureReason, string> = {
  'changed-since-review': 'Berubah sejak ditinjau, hitung ulang diff.',
  'pool-in-use': 'Pool ini ternyata masih dipakai DHCP Server lain di router, jadi tidak dihapus.',
  'pool-check-failed': 'Tidak dapat memastikan pool ini aman dihapus (jawaban router tak terbaca).',
  'pool-ranges-missing': 'Rentang pool tidak terhitung.',
  'pool-id-invalid': 'ID pool dari router tidak valid.',
};

/** Alasan kiriman berkas `/temp` berhenti. */
const FILE_FAILURE_LABEL: Record<RouterFileSyncFailure, string> = {
  drift: 'Berkas di router berubah sejak ditinjau. Coba lagi untuk meninjau ulang.',
  'local-file':
    'Berkas bundel di komputer ini hilang atau rusak. Sinkronkan bundel lagi, lalu coba lagi.',
  'no-space': 'Ruang penyimpanan router tidak cukup.',
  'too-many': 'Terlalu banyak berkas router untuk dicatat. Hubungi admin.',
  login: 'Router menolak login SSH. Periksa username dan password router di bundel.',
  unreachable: 'Router tidak terjangkau. Periksa kabel dan layanan SSH di router.',
  record: 'Catatan atau daftar berkas di router tidak dapat dibaca atau ditulis.',
  'size-mismatch': 'Ukuran berkas yang sampai di router tidak sama.',
  'path-taken':
    'Nama berkas atau foldernya sudah dipakai di router. Hapus atau ganti namanya di router, lalu coba lagi.',
  transfer: 'Kiriman berkas terputus.',
};

/** Outcome yang AMBIGU soal keadaan router SUNGGUH (perbaikan final #5d): kegagalan JARINGAN (timeout, badan
 *  jawaban tak terbaca/kepanjangan, atau status tak terduga) tak selalu berarti tulisan itu gagal DI ROUTER --
 *  router bisa saja SUNGGUH menerapkannya sebelum jawabannya gagal sampai ke aplikasi. `auth-failed` SENGAJA
 *  dikeluarkan (401/403 = router menolak permintaan secara eksplisit, tak ambigu: pasti belum diterapkan). */
const AMBIGUOUS_WRITE_OUTCOMES = new Set<RouterProbeOutcome>([
  'unreachable',
  'unavailable',
  'bad-response',
  'cancelled',
]);

const WRITE_MAYBE_APPLIED_NOTE =
  'Kegagalan jaringan tidak selalu berarti tulisan ini gagal di router -- periksa ulang keadaan router atau hitung ulang diff sebelum mencoba lagi.';

/**
 * Teks rincian kegagalan satu langkah (perbaikan final #1; disesuaikan re-review fix wave 2026-12-12 -- lihat
 * bawah): `reason` (kode tetap dari `applyStep` sendiri) -> `REASON_LABEL`, selain itu bila ada `routerDetail`
 * (teks mentah TAK TEPERCAYA dari badan jawaban router -- dibersihkan `sanitizeMndpText`, pola pembersih
 * teks-tak-tepercaya yang sudah ada di `@countrylock/router`, bukan fungsi baru) teks itu SENDIRIAN jadi
 * penjelasan utama, selain itu teks `PROBE_MESSAGE[outcome]` + catatan "mungkin sudah diterapkan" bila
 * `outcome`-nya ambigu. `failure === undefined` (bentuk lama/tes lama tanpa field ini, atau jalur yang belum
 * sempat menyertakannya) -> teks umum tanpa rincian.
 *
 * Perbaikan re-review fix wave 2026-12-12: SEBELUMNYA `routerDetail` (bila ada) selalu ditambahkan DI ATAS
 * `PROBE_MESSAGE[outcome]` dan catatan ambigu, padahal `routerDetail` HANYA terisi saat router SUNGGUH menjawab
 * dengan status tak terduga (`failUnexpectedStatus`, `apply-client.ts`) -- router menjawab secara EKSPLISIT, jadi
 * ini bukan kegagalan ambigu (bukan "mungkin sudah diterapkan") dan bukan kegagalan tanpa penjelasan yang perlu
 * dugaan generik `PROBE_MESSAGE` (mis. teks spekulatif "mungkin RouterOS 6 atau perangkat lain" untuk
 * `bad-response`): menggabungkan ketiganya kontradiktif, karena menyarankan sebab yang router SENDIRI sudah
 * membantahnya. `AMBIGUOUS_WRITE_OUTCOMES`/`WRITE_MAYBE_APPLIED_NOTE` tetap dipakai PERSIS seperti semula untuk
 * kegagalan TANPA `routerDetail` (2xx tak terbaca, badan kepanjangan, atau timeout -- perbaikan final #5d).
 */
function failureDetailMessage(failure: ApplyFailure | undefined): string {
  if (failure === undefined) return 'Penerapan gagal di langkah ini.';
  if (failure.reason !== undefined) return REASON_LABEL[failure.reason];
  const detail = failure.routerDetail !== undefined ? sanitizeMndpText(failure.routerDetail) : '';
  if (detail !== '') return `Router menjawab: "${detail}"`;
  const parts = [PROBE_MESSAGE[failure.outcome]];
  if (AMBIGUOUS_WRITE_OUTCOMES.has(failure.outcome)) parts.push(WRITE_MAYBE_APPLIED_NOTE);
  return parts.join(' ');
}

/** Pesan galat dari proses utama: awalan "Error invoking remote method ...: Error: " milik Electron dibuang --
 *  pola yang sama dengan `use-draft-rows.ts`/`use-multi.ts` (perbaikan final #5c/#6, dipakai `fetchDiff` DAN
 *  catch `backupAndApply` di bawah, bukan hanya `fetchDiff`, karena keduanya bisa melempar galat yang sama dari
 *  gerbang K12/K13/K14 di `ipc.ts`). Tanpa helper BERSAMA lintas berkas (dikonfirmasi `use-draft-rows.ts` dan
 *  `use-multi.ts` masing-masing punya salinan SENDIRI, bukan satu fungsi dibagi) -- fallback teksnya khusus
 *  dialog ini, konsisten dengan konvensi itu. */
function errorText(cause: unknown, fallback: string): string {
  const message = cause instanceof Error ? cause.message : '';
  const marker = ': Error: ';
  const at = message.lastIndexOf(marker);
  const text = at >= 0 ? message.slice(at + marker.length) : message;
  return text === '' ? fallback : text;
}

function stepGroupKey(step: ApplyStep): string {
  return `${step.type}:${step.key}`;
}

/** Larik diff yang sesuai `type` langkah (hanya `key`/`kind` yang dipakai di sini). */
function diffArrayFor(
  diff: RouterDiff,
  type: ApplyObjectType,
): { key: string; kind: DiffItemKind }[] {
  switch (type) {
    case 'bridge':
      return diff.bridges;
    case 'address':
      return diff.addresses;
    case 'dhcpServer':
      return diff.dhcpServers;
    case 'dhcpNetwork':
      return diff.dhcpNetworks;
    case 'nat':
      return diff.nat;
    case 'pool':
      return diff.orphanPools;
  }
}

/** Baris "Akan dihapus" yang berasal dari objek yang BENAR-BENAR tak dikenal (`extra-unknown`), bukan nama yang
 *  sudah diputuskan dibuang (`extra-discard`) -- layak diperiksa lebih saksama (lihat spek §4a). */
function isUnknownRemoval(diff: RouterDiff, step: ApplyStep): boolean {
  if (step.op !== 'remove') return false;
  return diffArrayFor(diff, step.type).some(
    (item) => item.key === step.key && item.kind === 'extra-unknown',
  );
}

/** Baris "Akan diubah" yang mengaktifkan kembali objek disabled (K6) -- hanya bermakna untuk bridge/address/NAT. */
function isReactivation(step: ApplyStep): boolean {
  return step.op === 'update' && step.payload.disabled === 'false';
}

interface DisplayPlan {
  /** Langkah yang BENAR-BENAR dikirim ke `backupAndApply` bila disetujui -- identik isi dan urutan dengan rencana
   *  resmi (proses utama, host nyata), lihat dokumentasi berkas ini. */
  actionable: ApplyStep[];
  /** Sama seperti `actionable`, tapi untuk baris yang diblokir (tampil terpisah, tak pernah dikirim). */
  blocked: ApplyStep[];
  /** Entri address `extra-*` yang actual-nya dinamis (K5a) -- tak pernah masuk rencana `remove` manapun,
   *  ditampilkan di luar tiga kelompok aksi sebagai info-saja. */
  dynamic: Array<{ type: 'address'; key: string }>;
}

/** Membangun pratinjau rencana dari hasil `readDiff` -- resep lengkap ada di komentar atas berkas ini. */
function buildDisplayPlan(
  diff: RouterDiff,
  actual: RouterInventory,
  blockedBySelfConnection: Array<{ type: ApplyObjectType; key: string }>,
): DisplayPlan {
  const local = buildApplyPlan(diff, actual, '');
  const blockedKeys = new Set(blockedBySelfConnection.map((b) => `${b.type}:${b.key}`));
  const actionable = local.steps.filter((step) => !blockedKeys.has(stepGroupKey(step)));
  const blocked = local.steps.filter((step) => blockedKeys.has(stepGroupKey(step)));

  const dynamicAddressIds = new Set(
    actual.addresses.filter((address) => address.dynamic).map((address) => address.id),
  );
  const dynamic: Array<{ type: 'address'; key: string }> = [];
  for (const item of diff.addresses) {
    if (item.kind !== 'extra-discard' && item.kind !== 'extra-unknown') continue;
    if (item.actualId === undefined || !dynamicAddressIds.has(item.actualId)) continue;
    dynamic.push({ type: 'address', key: item.key });
  }

  return { actionable, blocked, dynamic };
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; outcome: RouterDiffOutcome | 'exception'; message: string }
  | {
      kind: 'loaded';
      diff: RouterDiff;
      actual: RouterInventory;
      plan: DisplayPlan;
      /** `undefined` = desktop lama (jembatan < v22) yang belum mengirim berkas. */
      files: RouterFilePlan | undefined;
    };

type RunResult = {
  completed: ApplyStep[];
  failedAt: ApplyStep | null;
  remaining: ApplyStep[];
  /** Rincian kegagalan `failedAt` (perbaikan final #1) -- `undefined` pada bentuk lama/tes lama atau bila
   *  `failedAt === null` (tak ada kegagalan untuk dijelaskan); lihat `failureDetailMessage`. */
  failure?: ApplyFailure;
  files?: RouterFileSyncResult;
  backupPath: string;
};

const succeeded = (result: RunResult): boolean =>
  result.failedAt === null && result.files?.ok !== false;

type Phase =
  | { kind: 'tinjau' }
  | {
      kind: 'berjalan';
      steps: ApplyStep[];
      done: ApplyStep[];
      remaining: ApplyStep[];
      files: RouterFilePlan | undefined;
    }
  | { kind: 'selesai'; result: RunResult | null; error: string | null };

function StepRow({ step, note }: { step: ApplyStep; note?: string }) {
  return (
    <li className="flex flex-wrap items-center gap-2 px-3 py-2">
      <span className="font-medium break-words">
        {TYPE_LABEL[step.type]}: {step.key}
      </span>
      {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
    </li>
  );
}

function StepList({
  steps,
  label,
  renderNote,
  className,
}: {
  steps: ApplyStep[];
  label: string;
  renderNote?: (step: ApplyStep) => string | undefined;
  className?: string;
}) {
  if (steps.length === 0) return null;
  return (
    <ul aria-label={label} className={className ?? 'divide-y rounded-md border text-sm'}>
      {steps.map((step, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: kunci NAT boleh kembar (lihat reconcile.ts); index menjaga keunikan.
        <StepRow key={`${stepGroupKey(step)}:${index}`} step={step} note={renderNote?.(step)} />
      ))}
    </ul>
  );
}

/** Berkas `/temp` yang akan dikirim, ditimpa, atau dihapus. */
function FilePlanSections({ plan }: { plan: RouterFilePlan }) {
  const bytes = plan.send.reduce((total, file) => total + file.size, 0);
  return (
    <>
      {plan.send.length > 0 ? (
        <section aria-label="Berkas akan dikirim" className="space-y-1">
          <h3 className="text-sm font-medium">
            Berkas akan dikirim ({plan.send.length}, {formatBytes(bytes)})
          </h3>
          <ul className="divide-y rounded-md border text-sm">
            {plan.send.map((file) => (
              <li key={file.path} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className="font-medium break-all">{file.path}</span>
                <span className="text-xs text-muted-foreground">
                  {formatBytes(file.size)}
                  {file.replaces === null ? '' : ', menimpa yang ada di router'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {plan.remove.length > 0 ? (
        <section aria-label="Berkas akan dihapus" className="space-y-1">
          <h3 className="text-sm font-semibold text-destructive-text">
            Berkas akan dihapus ({plan.remove.length})
          </h3>
          <ul className="divide-y divide-destructive-text/20 rounded-md border border-destructive-text/35 bg-destructive-text/10 text-sm">
            {plan.remove.map((path) => (
              <li key={path} className="px-3 py-2 font-medium break-all">
                {path}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

/**
 * Dialog tiga fase untuk menerapkan selisih router jump. `bridge` dibutuhkan langsung (bukan `UseRouter`) karena
 * dialog ini memanggil `bridge.routerSync.*`, kanal terpisah dari `bridge.router.*` (status hanya-baca) yang
 * dipakai `RouterCard`/`useRouter`.
 */
export function RouterSyncDialog({
  open,
  onOpenChange,
  bridge,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bridge: QcBridge;
}) {
  const supported = supportsRouterSync(bridge);
  const [load, setLoad] = useState<LoadState>({ kind: 'loading' });
  const [phase, setPhase] = useState<Phase>({ kind: 'tinjau' });
  const [fileProgress, setFileProgress] = useState<RouterFileSyncProgress | null>(null);
  const requestRef = useRef(0);

  const fetchDiff = useCallback(() => {
    if (!supported) return;
    const id = ++requestRef.current;
    setLoad({ kind: 'loading' });
    bridge.routerSync
      .readDiff()
      .then((res) => {
        if (requestRef.current !== id) return;
        if (res.ok) {
          setLoad({
            kind: 'loaded',
            diff: res.diff,
            actual: res.actual,
            plan: buildDisplayPlan(res.diff, res.actual, res.blockedBySelfConnection),
            files: res.files,
          });
        } else {
          setLoad({ kind: 'error', outcome: res.outcome, message: PROBE_MESSAGE[res.outcome] });
        }
      })
      .catch((error: unknown) => {
        if (requestRef.current !== id) return;
        // Perbaikan final #5c: SEBELUMNYA teks galat yang sungguh dilempar proses utama (mis. "Tunggu sampai
        // inject selesai..." dari gerbang K12/K13/K14, atau "Bundel Country Lock sudah berganti...") dibuang di
        // sini dan diganti teks generik -- operator tak pernah tahu KENAPA pembacaan diff gagal. `errorText`
        // (di atas) membuang awalan Electron SEBELUM ditampilkan, bukan menampilkan "Error invoking remote
        // method '...': Error: ..." mentah.
        const message = errorText(error, 'Gagal membaca selisih router. Coba lagi.');
        setLoad({ kind: 'error', outcome: 'exception', message });
      });
  }, [bridge, supported]);

  // Tiap dialog dibuka: mulai dari Tinjau dan baca selisih lagi (keadaan router bisa sudah berubah sejak terakhir
  // dibuka). Menutup dialog membatalkan permintaan yang masih berjalan (penghitung `requestRef`).
  useEffect(() => {
    if (!open) {
      requestRef.current++;
      return;
    }
    setPhase({ kind: 'tinjau' });
    fetchDiff();
  }, [open, fetchDiff]);

  // `phase.steps` hanya ada saat `phase.kind === 'berjalan'`, jadi diambil di luar effect agar array dependency
  // tetap valid secara tipe pada SEMUA cabang `Phase` (TypeScript menolak `phase.steps` langsung di larik dependency
  // karena `phase` di situ belum ter-narrow). `berjalanSteps` SECARA NILAI persis `phase.steps` yang dipakai effect
  // di bawah -- biome tak dapat melihat kesetaraan itu, jadi lint `useExhaustiveDependencies`-nya ditekan di bawah.
  const berjalanSteps = phase.kind === 'berjalan' ? phase.steps : null;

  // Fase Berjalan: berlangganan progres SEBELUM memanggil `backupAndApply` supaya tak ada progres awal terlewat.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `berjalanSteps` di larik dependency MEWAKILI `phase.steps` (lihat komentar di atas).
  useEffect(() => {
    if (phase.kind !== 'berjalan') return;
    if (!supported) return;
    let alive = true;
    const { steps, files } = phase;
    setFileProgress(null);
    const stopFiles = files
      ? bridge.routerSync.onFileProgress((progress) => {
          if (alive) setFileProgress(progress);
        })
      : undefined;
    const stop = bridge.routerSync.onProgress((done, remaining) => {
      if (!alive) return;
      setPhase({ kind: 'berjalan', steps, done, remaining, files });
    });
    bridge.routerSync
      .backupAndApply(steps, files)
      .then((result) => {
        if (!alive) return;
        setPhase({ kind: 'selesai', result, error: null });
      })
      .catch((error: unknown) => {
        if (!alive) return;
        // Perbaikan final #6 (sama dengan `fetchDiff` di atas): awalan Electron dibuang sebelum ditampilkan.
        const message = errorText(error, 'Penerapan gagal.');
        setPhase({ kind: 'selesai', result: null, error: message });
      });
    return () => {
      alive = false;
      stop();
      stopFiles?.();
    };
  }, [phase.kind, berjalanSteps, bridge, supported]);

  const plan = load.kind === 'loaded' ? load.plan : null;
  const diff = load.kind === 'loaded' ? load.diff : null;
  const files = load.kind === 'loaded' && load.files?.clean === false ? load.files : undefined;
  const canApply = plan !== null && (plan.actionable.length > 0 || files !== undefined);

  function requestClose(next: boolean) {
    if (next) return;
    if (phase.kind === 'berjalan') return;
    // Fase Selesai: Escape/klik luar/tombol X harus menyegarkan diff di latar persis seperti tombol "Tutup"
    // (review putaran 2026-12-12, temuan Minor) -- spek §5.4 hanya menyebut tombolnya, tapi maksudnya adalah
    // "segarkan sebelum dialog menutup dari fase Selesai", tanpa alasan jalan menutup lain dikecualikan.
    if (phase.kind === 'selesai') {
      finish();
      return;
    }
    onOpenChange(false);
  }

  function begin() {
    if (phase.kind !== 'tinjau' || plan === null || !canApply) return;
    setPhase({
      kind: 'berjalan',
      steps: plan.actionable,
      done: [],
      remaining: plan.actionable,
      files,
    });
  }

  function finish() {
    // Menyegarkan diff langkah 2 di latar (spek §5.4): dipicu, tak ditunggu -- dialog menutup seketika. Dipanggil
    // dari tombol "Tutup" MAUPUN dari `requestClose` (Escape/klik luar/X) selama fase Selesai -- lihat komentar di atas.
    if (supported) bridge.routerSync.readDiff().catch(() => undefined);
    // I1 (perbaikan final putaran whole-branch, review akhir): penerapan yang sukses TOTAL (tanpa `failedAt`)
    // membuat proses utama menulis ulang penanda `qc-state` SENDIRI (lihat `writeMarker` di `ipc.ts`, tepat
    // setelah `applyPlan` sukses) -- tapi kartu router (`RouterCard`/`useRouter`) baru membacanya pada
    // pemeriksaan berkala berikutnya (<= 60 detik). Picu `router.check()` SEKARANG (fire-and-forget, galat
    // ditelan) supaya kartu langsung menunjukkan status terbaru begitu dialog menutup, bukan menunggu.
    if (phase.kind === 'selesai' && phase.result !== null && succeeded(phase.result)) {
      bridge.router.check().catch(() => undefined);
    }
    onOpenChange(false);
  }

  // Perbaikan final #5b ("Coba lagi" di fase Selesai): BEDA dari `finish()` -- dialog TETAP TERBUKA, kembali ke
  // Tinjau dengan diff yang DIHITUNG ULANG (G5), bukan melanjutkan `steps` lama yang mungkin sudah basi (langkah
  // yang gagal/belum dikerjakan bisa saja sudah berubah lagi di router sejak percobaan sebelumnya). `fetchDiff`
  // sendiri yang mengatur `load` kembali ke `loading` lalu `loaded`/`error`.
  function retryAfterFailure() {
    setPhase({ kind: 'tinjau' });
    fetchDiff();
  }

  const addSteps = useMemo(
    () => plan?.actionable.filter((step) => step.op === 'add') ?? [],
    [plan],
  );
  const updateSteps = useMemo(
    () => plan?.actionable.filter((step) => step.op === 'update') ?? [],
    [plan],
  );
  const removeSteps = useMemo(
    () => plan?.actionable.filter((step) => step.op === 'remove') ?? [],
    [plan],
  );

  if (!supported) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Terapkan konfigurasi router</DialogTitle>
            <DialogDescription>
              Perbarui aplikasi desktop untuk menerapkan konfigurasi router dari sini.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => onOpenChange(false)}>Tutup</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={requestClose}>
      <DialogContent
        size="full-on-phone"
        className="sm:max-w-xl"
        showCloseButton={phase.kind !== 'berjalan'}
        // Selagi menerapkan atau sesudah sukses, dialog ini tak menahan penutupan aplikasi. Gagal tetap menahan:
        // galat dan lokasi cadangannya hanya ada di sini.
        {...(phase.kind === 'berjalan' ||
        (phase.kind === 'selesai' && phase.result !== null && succeeded(phase.result))
          ? { 'data-close-safe': '' }
          : {})}
      >
        {phase.kind === 'tinjau' ? (
          <>
            <DialogHeader>
              <DialogTitle>Terapkan konfigurasi router?</DialogTitle>
              <DialogDescription>
                Tinjau seluruh perubahan sebelum menerapkan -- langkah ini menulis langsung ke
                router jump.
              </DialogDescription>
            </DialogHeader>

            {load.kind === 'loading' ? (
              <p role="status" className="text-sm text-muted-foreground">
                <BusyLabel>Memuat selisih konfigurasi…</BusyLabel>
              </p>
            ) : null}

            {load.kind === 'error' ? (
              <p role="alert" className="text-sm text-destructive-text">
                {load.message}
              </p>
            ) : null}

            {load.kind === 'loaded' && diff && plan ? (
              <div className="space-y-3">
                {files ? <FilePlanSections plan={files} /> : null}

                {plan.actionable.length === 0 && plan.blocked.length === 0 ? (
                  <p role="status" className="text-sm text-muted-foreground">
                    {/* Perbaikan final #5a: sebut keenam jenis objek yang DILACAK, bukan klaim "seluruh router"
                        -- router bisa punya pengaturan lain yang di luar cakupan fitur ini. */}
                    Konfigurasi {ALL_TYPES_LABEL} di router sudah sesuai dengan server -- tidak ada
                    yang perlu diterapkan.
                    {load.files?.clean ? ' Berkas router juga sudah sama.' : null}
                  </p>
                ) : null}

                {addSteps.length > 0 ? (
                  <section aria-label="Akan ditambah" className="space-y-1">
                    <h3 className="text-sm font-medium">Akan ditambah ({addSteps.length})</h3>
                    <StepList steps={addSteps} label="Akan ditambah" />
                  </section>
                ) : null}

                {updateSteps.length > 0 ? (
                  <section aria-label="Akan diubah" className="space-y-1">
                    <h3 className="text-sm font-medium">Akan diubah ({updateSteps.length})</h3>
                    <StepList
                      steps={updateSteps}
                      label="Akan diubah"
                      renderNote={(step) =>
                        isReactivation(step) ? 'Diaktifkan kembali' : undefined
                      }
                    />
                  </section>
                ) : null}

                {removeSteps.length > 0 ? (
                  // Menonjol jelas (spek §4a): kelompok ini kini bisa memuat objek yang tak dikenal sama sekali,
                  // bukan hanya nama yang sudah diputuskan dibuang -- warna destructive membedakannya dari dua
                  // kelompok di atas, bukan sekadar daftar netral lain.
                  <section aria-label="Akan dihapus" className="space-y-1">
                    <h3 className="text-sm font-semibold text-destructive-text">
                      Akan dihapus ({removeSteps.length})
                    </h3>
                    <ul
                      aria-label="Akan dihapus"
                      className="divide-y divide-destructive-text/20 rounded-md border border-destructive-text/35 bg-destructive-text/10 text-sm"
                    >
                      {removeSteps.map((step, index) => (
                        <li
                          // biome-ignore lint/suspicious/noArrayIndexKey: kunci NAT boleh kembar; index menjaga keunikan.
                          key={`${stepGroupKey(step)}:${index}`}
                          className="flex flex-wrap items-center gap-2 px-3 py-2"
                        >
                          <span className="font-medium break-words">
                            {TYPE_LABEL[step.type]}: {step.key}
                          </span>
                          {isUnknownRemoval(diff, step) ? (
                            <Badge color="destructive" variant="soft">
                              Tidak dikenal
                            </Badge>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}

                {plan.dynamic.length > 0 ? (
                  <section aria-label="Dikelola otomatis router" className="space-y-1">
                    <h3 className="text-sm font-medium">
                      Dikelola otomatis router, tak disentuh ({plan.dynamic.length})
                    </h3>
                    <ul
                      aria-label="Dikelola otomatis router"
                      className="divide-y rounded-md border text-sm"
                    >
                      {plan.dynamic.map((entry, index) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: dapat ada entri berkunci sama; index menjaga keunikan.
                        <li key={`${entry.type}:${entry.key}:${index}`} className="px-3 py-2">
                          {TYPE_LABEL[entry.type]}: {entry.key}
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}

                {plan.blocked.length > 0 ? (
                  <section aria-label="Tidak diterapkan otomatis" className="space-y-1">
                    <h3 className="text-sm font-medium">
                      Tidak diterapkan otomatis ({plan.blocked.length})
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Langkah ini menyentuh alamat atau bridge yang sedang dipakai koneksi aplikasi
                      ke router, jadi dilewati otomatis. Tata ulang manual lewat WinBox/terminal
                      bila perlu.
                    </p>
                    <StepList steps={plan.blocked} label="Tidak diterapkan otomatis" />
                  </section>
                ) : null}
              </div>
            ) : null}

            <DialogFooter>
              <Button variant="outline" color="primary" onClick={() => requestClose(false)}>
                Batal
              </Button>
              {load.kind === 'error' ? (
                <Button onClick={fetchDiff}>Coba lagi</Button>
              ) : (
                <Button disabled={!canApply} onClick={begin}>
                  {files
                    ? `Terapkan (${files.send.length + files.remove.length} berkas, ${plan?.actionable.length ?? 0} langkah)`
                    : `Terapkan (${plan?.actionable.length ?? 0} langkah)`}
                </Button>
              )}
            </DialogFooter>
          </>
        ) : phase.kind === 'berjalan' ? (
          <>
            <DialogHeader>
              <DialogTitle>Menerapkan ke router</DialogTitle>
              <DialogDescription>
                Jangan tutup aplikasi sampai selesai. Dialog tidak dapat ditutup selama berjalan.
              </DialogDescription>
            </DialogHeader>
            {phase.files && phase.done.length === 0 ? (
              <p role="status" className="text-sm font-medium break-words">
                <BusyLabel>
                  {fileProgress
                    ? `Mengirim berkas ${fileProgress.index + 1} dari ${fileProgress.total}: ${fileProgress.path} (${formatBytes(fileProgress.sentBytes)} dari ${formatBytes(fileProgress.size)})`
                    : 'Menyiapkan kiriman berkas'}
                </BusyLabel>
              </p>
            ) : null}
            {phase.files && phase.done.length === 0 ? (
              // Persen atas seluruh kiriman; rincian berkas ada di teks di atasnya.
              <UploadProgress
                phase="uploading"
                fraction={
                  fileProgress
                    ? (fileProgress.index + fileProgress.sentBytes / (fileProgress.size || 1)) /
                      fileProgress.total
                    : null
                }
              />
            ) : null}
            {phase.steps.length > 0 ? (
              <p role="status" className="text-sm font-medium">
                <BusyLabel>
                  Menerapkan {Math.min(phase.done.length + 1, phase.steps.length)} dari{' '}
                  {phase.steps.length}
                </BusyLabel>
              </p>
            ) : null}
            <ul
              aria-label="Status penerapan per langkah"
              className="divide-y rounded-md border text-sm"
            >
              {phase.steps.map((step, index) => {
                const status =
                  index < phase.done.length
                    ? 'Selesai'
                    : index === phase.done.length &&
                        phase.remaining.length > 0 &&
                        (phase.files === undefined || phase.done.length > 0)
                      ? 'Berjalan'
                      : 'Menunggu';
                return (
                  <li
                    // biome-ignore lint/suspicious/noArrayIndexKey: kunci NAT boleh kembar; index menjaga keunikan.
                    key={`${stepGroupKey(step)}:${index}`}
                    className="flex items-center justify-between gap-2 px-3 py-2"
                  >
                    <span className="break-words">
                      {TYPE_LABEL[step.type]}: {step.key}
                    </span>
                    <span
                      className={
                        status === 'Selesai'
                          ? 'text-success-text'
                          : status === 'Berjalan'
                            ? 'text-muted-foreground'
                            : 'text-muted-foreground'
                      }
                    >
                      {status === 'Berjalan' ? <BusyLabel>{status}</BusyLabel> : status}
                    </span>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Penerapan selesai</DialogTitle>
              <DialogDescription>Ringkasan hasil penerapan ke router.</DialogDescription>
            </DialogHeader>
            {phase.error !== null ? (
              <p role="alert" className="text-sm text-destructive-text">
                {phase.error}
              </p>
            ) : (
              <>
                <ul aria-label="Hasil penerapan" className="space-y-1 text-sm">
                  {phase.result?.files ? (
                    <li>
                      <strong>{phase.result.files.sent}</strong> berkas dikirim,{' '}
                      <strong>{phase.result.files.removed}</strong> berkas dihapus
                    </li>
                  ) : null}
                  {phase.result?.files?.ok === false ? (
                    <li className="space-y-0.5 text-destructive-text">
                      <p>
                        Kiriman berkas gagal
                        {phase.result.files.path ? `: ${phase.result.files.path}` : ''}
                      </p>
                      <p className="text-xs">{FILE_FAILURE_LABEL[phase.result.files.reason]}</p>
                    </li>
                  ) : null}
                  <li>
                    <strong>{phase.result?.completed.length ?? 0}</strong> diterapkan
                  </li>
                  {phase.result?.failedAt ? (
                    <li className="space-y-0.5 text-destructive-text">
                      <p>
                        1 gagal: {TYPE_LABEL[phase.result.failedAt.type]}:{' '}
                        {phase.result.failedAt.key}
                      </p>
                      {/* Perbaikan final #1: rincian kegagalan (alasan tetap/`routerDetail` dibersihkan/catatan
                          "mungkin sudah diterapkan") -- SEBELUMNYA info ini dibuang di `applyPlan`, operator
                          hanya melihat "1 gagal" tanpa tahu kenapa, drift atau penolakan router apa. */}
                      <p className="text-xs">{failureDetailMessage(phase.result.failure)}</p>
                    </li>
                  ) : null}
                  {(phase.result?.remaining.length ?? 0) > 0 ? (
                    <li className="text-muted-foreground">
                      {phase.result?.remaining.length} belum dikerjakan
                    </li>
                  ) : null}
                </ul>
                {phase.result ? (
                  <p className="text-xs text-muted-foreground">
                    Cadangan tersimpan di{' '}
                    <code className="break-all">{phase.result.backupPath}</code>
                  </p>
                ) : null}
              </>
            )}
            <DialogFooter>
              {/* Perbaikan final #5b: "Coba lagi" HANYA saat fase Selesai menunjukkan kegagalan (gagal total,
                  `phase.error`, ATAU sebagian, `failedAt`) -- tak tampil saat seluruh rencana sukses. */}
              {phase.error !== null || (phase.result !== null && !succeeded(phase.result)) ? (
                <Button variant="outline" color="primary" onClick={retryAfterFailure}>
                  Coba lagi
                </Button>
              ) : null}
              <Button onClick={finish}>Tutup</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
