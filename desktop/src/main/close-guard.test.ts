import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type ActivityState,
  CLOSE_SETTLE_MS,
  type CloseChoice,
  type ClosePrompt,
  createCloseGuard,
  installHoldOf,
  restartHoldOf,
  shouldResumeHidden,
} from './close-guard';

const IDLE: ActivityState = {
  router: false,
  network: false,
  inject: false,
  multi: false,
  autoInject: false,
  writing: false,
  unsaved: false,
  dialog: false,
  terminal: false,
};

function setup(initial: Partial<ActivityState> = {}) {
  const state = { ...IDLE, ...initial };
  const prompts: ClosePrompt[] = [];
  const answers: ((choice: CloseChoice) => void)[] = [];
  const stop = vi.fn(async () => true);
  const stopFailed = vi.fn();
  const proceed = vi.fn();
  const guard = createCloseGuard({
    state: () => ({ ...state }),
    updateReady: () => false,
    ask: (prompt) =>
      new Promise((resolve) => {
        prompts.push(prompt);
        answers.push(resolve);
      }),
    stop,
    stopFailed,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as NodeJS.Timeout),
  });
  const answer = async (choice: CloseChoice) => {
    answers.shift()?.(choice);
    await vi.advanceTimersByTimeAsync(0);
  };
  const ids = () => prompts.at(-1)?.choices.map((c) => c.id);
  return { state, guard, prompts, answer, ids, stop, stopFailed, proceed };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createCloseGuard', () => {
  it('tanpa kegiatan langsung jalan, tanpa dialog', () => {
    const t = setup();
    t.guard.request(t.proceed);
    expect(t.proceed).toHaveBeenCalledOnce();
    expect(t.prompts).toHaveLength(0);
  });

  it.each(['router', 'network'] as const)('%s berjalan: tanpa tombol Hentikan', (kind) => {
    const t = setup({ [kind]: true });
    t.guard.request(t.proceed);
    expect(t.ids()).toEqual(['wait', 'cancel']);
  });

  it('dialog hanya satu walau ditutup berulang', () => {
    const t = setup({ terminal: true });
    t.guard.request(t.proceed);
    t.guard.request(t.proceed);
    expect(t.prompts).toHaveLength(1);
    expect(t.ids()).toEqual(['wait', 'cancel', 'stop']);
  });

  it('Batal: tidak jadi menutup', async () => {
    const t = setup({ inject: true });
    t.guard.request(t.proceed);
    await t.answer('cancel');
    t.state.inject = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.proceed).not.toHaveBeenCalled();
  });

  it('Selesaikan dulu: lanjut setelah tenang selama masa jeda', async () => {
    const t = setup({ inject: true });
    t.guard.request(t.proceed);
    await t.answer('wait');
    await vi.advanceTimersByTimeAsync(10_000);
    t.state.inject = false;
    await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS - 600);
    expect(t.proceed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.proceed).toHaveBeenCalledOnce();
  });

  it.each(['unsaved', 'terminal', 'autoInject', 'multi', 'dialog'] as const)(
    'Selesaikan dulu pada %s: jendela dibiarkan terbuka',
    async (kind) => {
      const t = setup({ [kind]: true });
      t.guard.request(t.proceed);
      await t.answer('wait');
      t.state[kind] = false;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(t.proceed).not.toHaveBeenCalled();
    },
  );

  it('menunggu dibatalkan bila muncul kegiatan yang tak selesai sendiri', async () => {
    const t = setup({ inject: true });
    t.guard.request(t.proceed);
    await t.answer('wait');
    t.state.unsaved = true;
    await vi.advanceTimersByTimeAsync(1000);
    t.state.unsaved = false;
    t.state.inject = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.proceed).not.toHaveBeenCalled();
  });

  it('Hentikan: menghentikan lalu lanjut; gagal berhenti = tidak lanjut', async () => {
    const t = setup({ multi: true });
    t.guard.request(t.proceed);
    await t.answer('stop');
    expect(t.stop).toHaveBeenCalledOnce();
    expect(t.proceed).toHaveBeenCalledOnce();

    t.stop.mockResolvedValueOnce(false);
    t.guard.request(t.proceed);
    await t.answer('stop');
    expect(t.proceed).toHaveBeenCalledOnce();
    expect(t.stopFailed).toHaveBeenCalledOnce();
  });

  it('router mulai selagi dialog terbuka: ditanya ulang tanpa Hentikan', async () => {
    const t = setup({ unsaved: true });
    t.guard.request(t.proceed);
    t.state.router = true;
    await t.answer('stop');
    expect(t.stop).not.toHaveBeenCalled();
    expect(t.ids()).toEqual(['wait', 'cancel']);
  });
});

describe('alasan penahan', () => {
  it('dialog dan terminal tak menahan "Pasang sekarang", tetapi menahan mulai ulang sendiri', () => {
    const state = { ...IDLE, terminal: true, dialog: true };
    expect(installHoldOf(state)).toBeNull();
    expect(restartHoldOf(state)).toBe('Tutup dialog dulu');
    expect(installHoldOf({ ...state, autoInject: true })).toBe('Matikan Auto Inject dulu');
    expect(installHoldOf({ ...IDLE, unsaved: true })).toBe('Simpan isian dulu');
  });

  it('tersembunyi hanya bila installer yang menjalankan', () => {
    const base = { marker: true, argv: ['app.exe', '--updated'], deepLink: 'qc' };
    expect(shouldResumeHidden(base)).toBe(true);
    expect(shouldResumeHidden({ ...base, marker: false })).toBe(false);
    expect(shouldResumeHidden({ ...base, argv: ['app.exe'] })).toBe(false);
    expect(shouldResumeHidden({ ...base, argv: [...base.argv, 'qc://country-lock'] })).toBe(false);
  });
});
