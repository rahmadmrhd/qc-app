// Menutup jendela = menghentikan aplikasi (keputusan pemilik 2026-12-30): selama ada kegiatan, pengguna diminta memilih
// dulu. Satu sumber "kegiatan" untuk tutup jendela, keluar, dan mulai ulang pembaruan. Murni terhadap Electron.

export interface ActivityState {
  router: boolean;
  network: boolean;
  inject: boolean;
  multi: boolean;
  autoInject: boolean;
  writing: boolean;
  unsaved: boolean;
  dialog: boolean;
  terminal: boolean;
}

export type ActivityKind = keyof ActivityState;

/** `text` untuk dialog tutup, `wait` untuk penolakan "Pasang sekarang". Urutan = urutan tampil. */
const ACTIVITIES: Record<ActivityKind, { text: string; wait: string }> = {
  router: {
    text: 'Konfigurasi router sedang diterapkan',
    wait: 'Perangkat sedang menyinkronkan konfigurasi router, tunggu selesai dulu',
  },
  network: {
    text: 'Adapter jaringan sedang diubah',
    wait: 'Adapter jaringan sedang diubah, tunggu selesai dulu',
  },
  inject: { text: 'Inject sedang berjalan', wait: 'Inject sedang berjalan, tunggu selesai dulu' },
  multi: { text: 'Mode Multi sedang berjalan', wait: 'Mode Multi sedang berjalan, hentikan dulu' },
  autoInject: { text: 'Auto Inject menyala', wait: 'Matikan Auto Inject dulu' },
  writing: { text: 'Data sedang disimpan', wait: 'Data sedang disimpan, tunggu sebentar' },
  unsaved: { text: 'Ada isian yang belum disimpan', wait: 'Simpan isian dulu' },
  dialog: { text: 'Ada dialog yang masih terbuka', wait: 'Tutup dialog dulu' },
  terminal: { text: 'Terminal masih tersambung', wait: 'Tutup terminal dulu' },
};

const SELF_FINISHING: readonly ActivityKind[] = ['router', 'network', 'inject', 'writing'];
const UNSTOPPABLE: readonly ActivityKind[] = ['router', 'network'];

export function activeKinds(state: ActivityState): ActivityKind[] {
  return (Object.keys(ACTIVITIES) as ActivityKind[]).filter((kind) => state[kind]);
}

/** Alasan menahan "Pasang sekarang". Dialog dan terminal tidak menahannya: itu tombol yang sengaja ditekan. */
export function installHoldOf(state: ActivityState): string | null {
  const kind = activeKinds(state).find((k) => k !== 'dialog' && k !== 'terminal');
  return kind ? ACTIVITIES[kind].wait : null;
}

/** Alasan menahan mulai ulang yang tidak diminta saat itu juga (dialog OS, layar "Perlu pembaruan"). */
export function restartHoldOf(state: ActivityState): string | null {
  const kind = activeKinds(state)[0];
  return kind ? ACTIVITIES[kind].wait : null;
}

/** Mulai ulang oleh installer sesudah pasang-saat-ditutup = jalan tersembunyi di tray. */
export function shouldResumeHidden(input: {
  marker: boolean;
  argv: readonly string[];
  deepLink: string;
}): boolean {
  return (
    input.marker &&
    input.argv.includes('--updated') &&
    !input.argv.some((arg) => arg.startsWith(`${input.deepLink}://`))
  );
}

export type CloseChoice = 'wait' | 'cancel' | 'stop';

export interface ClosePrompt {
  message: string;
  detail: string;
  /** Urutan tombol; pertama = bawaan. */
  choices: { id: CloseChoice; label: string }[];
}

export function closePromptOf(kinds: ActivityKind[], updateReady: boolean): ClosePrompt {
  const canStop = !kinds.some((kind) => UNSTOPPABLE.includes(kind));
  const lines = kinds.map((kind) => `• ${ACTIVITIES[kind].text}`);
  lines.push('');
  lines.push(
    kinds.every((kind) => SELF_FINISHING.includes(kind))
      ? 'Selesaikan dulu: jendela ditutup sendiri begitu selesai.'
      : 'Selesaikan dulu: jendela tetap terbuka. Selesaikan sendiri, lalu tutup lagi.',
  );
  if (canStop) {
    lines.push('Hentikan: kegiatan dihentikan. Isian yang belum disimpan bisa hilang.');
  }
  if (updateReady) lines.push('Pembaruan yang sudah diunduh ikut dipasang.');
  return {
    message: 'Masih ada kegiatan di QC App.',
    detail: lines.join('\n'),
    choices: [
      { id: 'wait', label: 'Selesaikan dulu' },
      { id: 'cancel', label: 'Batal' },
      ...(canStop ? [{ id: 'stop' as const, label: 'Hentikan' }] : []),
    ],
  };
}

export const CLOSE_POLL_MS = 500;
/** Harus tenang selama ini: sesudah inject, renderer masih menyimpan draft dan memindah interface. */
export const CLOSE_SETTLE_MS = 1500;

export interface CloseGuardDeps {
  state(): ActivityState;
  updateReady(): boolean;
  /** Dialog bawaan OS, supaya tetap jalan walau renderer macet. */
  ask(prompt: ClosePrompt): Promise<CloseChoice>;
  /** Menghentikan kegiatan. */
  stop(): Promise<StopResult>;
  stopFailed(reason: StopFailure): void;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export interface CloseGuard {
  idle(): boolean;
  /** `proceed` dijalankan hanya bila tak ada kegiatan, atau sesudah pengguna memilih dan kegiatannya selesai. */
  request(proceed: () => void): void;
}

export function createCloseGuard(deps: CloseGuardDeps): CloseGuard {
  let asking = false;
  let armed: unknown = null;

  const disarm = (): void => {
    if (armed !== null) deps.clearTimer(armed);
    armed = null;
  };

  function arm(proceed: () => void, calm: number): void {
    armed = deps.setTimer(() => {
      armed = null;
      const kinds = activeKinds(deps.state());
      if (kinds.some((kind) => !SELF_FINISHING.includes(kind))) return;
      const next = kinds.length === 0 ? calm + CLOSE_POLL_MS : 0;
      if (next >= CLOSE_SETTLE_MS) proceed();
      else arm(proceed, next);
    }, CLOSE_POLL_MS);
  }

  async function confirm(proceed: () => void): Promise<void> {
    for (;;) {
      const kinds = activeKinds(deps.state());
      if (kinds.length === 0) return proceed();
      const choice = await deps.ask(closePromptOf(kinds, deps.updateReady()));
      if (choice === 'cancel') return;
      // Kegiatan bisa berubah selama dialog terbuka.
      const now = activeKinds(deps.state());
      if (choice === 'wait') {
        if (now.every((kind) => SELF_FINISHING.includes(kind))) arm(proceed, 0);
        return;
      }
      if (now.some((kind) => UNSTOPPABLE.includes(kind))) continue;
      const result = await deps.stop();
      if (result === 'stopped') proceed();
      else deps.stopFailed(result);
      return;
    }
  }

  return {
    idle: () => activeKinds(deps.state()).length === 0,
    request(proceed) {
      if (asking) return;
      disarm();
      asking = true;
      void confirm(proceed).finally(() => {
        asking = false;
      });
    },
  };
}

const STOP_STEP_MS = 250;
/** Lebih lama dari masa tenggang batal inject mesin Multi (30 dtk). */
export const STOP_WORK_MS = 40_000;
export const STOP_WRITE_MS = 10_000;

/** `new-activity` = ada kegiatan baru (mis. penulisan router) selagi menghentikan. */
export type StopFailure = 'timeout' | 'new-activity';
export type StopResult = 'stopped' | StopFailure;

export interface StopDeps {
  state(): ActivityState;
  /** Memberi tahu tampilan: tanda "Sedang menghentikan…" dan Auto Inject dimatikan. */
  announce(stopping: boolean): void;
  /** Selama `true`, inject baru ditolak (Auto Inject tak boleh mulai lagi). */
  refuseInjects(on: boolean): void;
  /** Membatalkan inject, menghentikan Multi, menutup terminal. */
  stopWork(): void;
  /** Memuat ulang tampilan; `false` = tak selesai pada waktunya (renderer macet). */
  reload(): Promise<boolean>;
  resetReport(): void;
  delay(ms: number): Promise<void>;
}

/**
 * Pilihan "Hentikan". Urutannya penting: tampilan baru dimuat ulang SESUDAH inject tertutup dan hasilnya tersimpan,
 * kalau tidak perangkat sudah ter-inject tanpa baris draft.
 */
export function createStopper(deps: StopDeps): () => Promise<StopResult> {
  /** `true` begitu `done` benar terus selama `calmMs`. */
  async function settle(done: () => boolean, calmMs: number, limitMs: number): Promise<boolean> {
    let calm = 0;
    for (let waited = 0; waited < limitMs; waited += STOP_STEP_MS) {
      if (done() && calm >= calmMs) return true;
      await deps.delay(STOP_STEP_MS);
      calm = done() ? calm + STOP_STEP_MS : 0;
    }
    return done();
  }

  /** Kegiatan yang tak boleh terputus oleh penutupan; isian, dialog, dan penulisan draft tidak termasuk. */
  const quiet = (): boolean => {
    const now = deps.state();
    return !(now.inject || now.multi || now.router || now.network || now.terminal);
  };

  return async () => {
    deps.refuseInjects(true);
    try {
      deps.announce(true);
      deps.stopWork();
      if (!(await settle(quiet, 0, STOP_WORK_MS))) return 'timeout';
      // Renderer macet bisa terus melapor "menulis": dibatasi, lalu lanjut.
      await settle(() => !deps.state().writing, CLOSE_SETTLE_MS, STOP_WRITE_MS);
      // Keadaan dibaca ulang: penulisan router atau adapter bisa mulai selagi menunggu.
      if (!quiet()) return 'new-activity';
      const left = deps.state();
      if (left.autoInject || left.unsaved || left.dialog || left.writing) {
        if (!(await deps.reload())) deps.resetReport();
      }
      return quiet() ? 'stopped' : 'new-activity';
    } finally {
      deps.refuseInjects(false);
      deps.announce(false);
    }
  };
}
