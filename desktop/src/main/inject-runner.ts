// Runner inject bersama (diekstrak dari `runInjectRequest` di `ipc.ts`, perilaku mode tunggal TIDAK berubah): memuat bundel
// aktif dari server, memeriksa apakah skripnya dapat dikirim, mengambil host key router bila skrip memakai {sshKey},
// merencanakan skrip (`planInject`), menjalankan eksekutor SSH, dan memetakan hasilnya ke pesan aman. Dipakai mode
// tunggal (lewat IPC, dengan `emitProgress`) dan mode Multi (lewat port engine, dengan `onProgress`). Semua teks progres
// dan pesan hasil dibersihkan DI SINI (tanpa kontrol terminal, sandi disamarkan) sebelum keluar ke pemanggil mana pun.

import type { InjectProgressDto, InjectResult } from '@countrylock/bridge-contract';
import { PlanError, planInject } from '@countrylock/inject-plan';
import { type Brand, ScriptRenderError } from '@countrylock/script-template';
import type { ClProfile } from '@shared/countrylock-bundle';
import {
  formatInjectIssue,
  type InjectLineIssue,
  prepareInjectScript,
} from '@shared/countrylock-inject-lines';
import { BUNDLE_ERROR_MESSAGES, BundleError, type LoadedBundle } from './bundle/bundle-session';
import { sanitizeProgress } from './ipc-support';
import { type HostKey, HostKeyError, type HostKeyOptions } from './ssh/host-key';
import type { InjectOptions, InjectOutcome, InjectReason } from './ssh/inject-session';
import { LOGIN_PROMPT_MESSAGE } from './ssh/login-prompt';

export const REASON_MESSAGES: Record<InjectReason, string> = {
  completed: 'Inject selesai',
  'dropped-after-output':
    'Inject selesai; perangkat memutus sambungan saat baris terakhir berjalan (kemungkinan memulai ulang)',
  timeout: 'Perangkat tidak menjawab dalam batas waktu',
  dropped: 'Sambungan ke perangkat terputus sebelum skrip selesai',
  auth: 'Perangkat menolak kredensial',
  connect: 'Tidak dapat tersambung ke perangkat',
  cancelled: 'Inject dibatalkan',
  error: 'Terjadi galat saat menjalankan skrip',
  'line-failed': 'Perangkat gagal menjalankan baris skrip',
  'script-rejected': 'Skrip tidak dapat dikirim dengan cara inject ini',
  'login-prompt': LOGIN_PROMPT_MESSAGE,
};

/** Pesan hasil: teks tetap per alasan beserta nomor baris skrip; teks dari perangkat hanya masuk progres. */
function outcomeMessage({ reason, line }: InjectOutcome): string {
  return line === undefined
    ? REASON_MESSAGES[reason]
    : `${REASON_MESSAGES[reason]} (baris ${line})`;
}

/**
 * Profil Merk di bundel untuk satu driver. `brandId` (bila renderer mengirimnya) menentukan profil yang tepat; tanpa itu
 * dipakai profil pertama berdriver itu. Tak ada = `PlanError('BRAND_MISSING')`.
 */
export function findProfile(bundle: LoadedBundle, driver: Brand, brandId?: string): ClProfile {
  const candidates = bundle.settings.profiles.filter((profile) => profile.driver === driver);
  const profile =
    brandId === undefined
      ? candidates[0]
      : candidates.find((candidate) => candidate.brandId === brandId);
  if (!profile) throw new PlanError('BRAND_MISSING', 'Bundel aktif tidak memuat Merk ini');
  return profile;
}

export interface InjectRunnerDeps {
  /** Bundel aktif (tak berubah selama satu inject: pergantian hanya saat tak sibuk); melempar `BundleError`. */
  ensureBundle(): LoadedBundle;
  fetchHostKey(opts: HostKeyOptions): Promise<HostKey>;
  runInject(opts: InjectOptions): Promise<InjectOutcome>;
  /** Progres bertahap ke renderer (hanya mode tunggal; Multi memakai `onProgress` per panggilan). */
  emitProgress?(event: { id: string } & InjectProgressDto): void;
}

export interface InjectRunInput {
  id: string;
  mode: 'single' | 'multi';
  /** Driver (cara inject), bukan identitas Merk. */
  brand: Brand;
  /** Identitas Merk (Data Item) bila diketahui; memilih profil bila ada lebih dari satu berdriver sama. */
  brandId?: string;
  firmwareCode: string;
  target: { ip: string; username: string; password: string };
}

export interface InjectRunner {
  /**
   * Menjalankan satu inject. Tidak pernah melempar: kegagalan apa pun menjadi `{ ok: false }` dengan pesan yang sudah
   * dibersihkan. `onProgress` menerima teks progres yang sudah dibersihkan.
   */
  run(
    input: InjectRunInput,
    signal: AbortSignal,
    onProgress?: (message: string) => void,
  ): Promise<InjectResult>;
}

export function createInjectRunner(deps: InjectRunnerDeps): InjectRunner {
  return {
    async run(req, signal, onProgress) {
      // Sandi yang diketahui sejauh ini; diperluas setelah bundel dimuat. Semua pesan hasil disamarkan.
      let known: string[] = [req.target.password];
      const failed = (message: string): InjectResult => ({
        ok: false,
        stage: 'failed',
        message: sanitizeProgress(message, known),
      });

      try {
        const bundle = deps.ensureBundle();
        const { settings, firmwares, scripts } = bundle;
        const profile = findProfile(bundle, req.brand, req.brandId);
        const router = settings.router;
        known = [req.target.password, router.password];

        // {sshKey} = host key RSA router yang diambil SAAT tersambung; hanya bila skrip memakainya. Firmware atau skrip
        // yang tak ada dilaporkan `planInject` di bawah (SCRIPT_MISSING/FIRMWARE_UNKNOWN), bukan di sini.
        const firmware = firmwares.find(
          (entry) => entry.brandId === profile.brandId && entry.code === req.firmwareCode,
        );
        const rawScript =
          firmware && firmware.scriptPath !== null ? scripts.get(firmware.scriptPath) : undefined;
        // Skrip yang tak dapat dikirim ditolak sebelum ada sambungan apa pun, juga ke router untuk host key.
        // `planInject` memeriksanya lagi sesudah nilai disisipkan.
        if (rawScript !== undefined) {
          const checked = prepareInjectScript(rawScript, profile.driver);
          if (!checked.ok) return failed(formatInjectIssue(checked.issues[0] as InjectLineIssue));
        }
        let sshKey = '';
        if (rawScript?.includes('{sshKey}')) {
          const hostKey = await deps.fetchHostKey({
            host: router.ip,
            username: router.username,
            password: router.password,
            signal,
          });
          sshKey = hostKey.base64;
        }

        const plan = planInject({
          settings,
          firmwares,
          scripts,
          profile,
          mode: req.mode,
          firmwareCode: req.firmwareCode,
          target: req.target,
          sshKey,
        });
        // plan.secrets = semua bentuk sisipan sandi di skrip (escape); ditambah sandi mentah.
        const secrets = [...new Set([...plan.secrets, ...known.filter((p) => p.length > 0)])];
        known = secrets;

        const outcome = await deps.runInject({
          host: plan.connect.host,
          username: plan.connect.username,
          password: plan.connect.password,
          script: plan.script,
          driver: req.brand,
          secrets,
          signal,
          onProgress: (progress) => {
            const message = sanitizeProgress(progress.message, secrets);
            deps.emitProgress?.({ id: req.id, stage: progress.stage, message });
            onProgress?.(message);
          },
        });
        const stage = outcome.ok
          ? 'completed'
          : outcome.reason === 'cancelled'
            ? 'cancelled'
            : 'failed';
        return { ok: outcome.ok, stage, message: outcomeMessage(outcome) };
      } catch (error) {
        // Dibatalkan saat mengambil host key router: sama dengan pembatalan saat inject berjalan.
        if (signal.aborted && error instanceof HostKeyError) {
          return { ok: false, stage: 'cancelled', message: REASON_MESSAGES.cancelled };
        }
        if (error instanceof BundleError) return failed(BUNDLE_ERROR_MESSAGES[error.code]);
        if (
          error instanceof PlanError ||
          error instanceof ScriptRenderError ||
          error instanceof HostKeyError
        ) {
          return failed(error.message);
        }
        return failed('Terjadi galat saat menyiapkan inject');
      }
    },
  };
}
