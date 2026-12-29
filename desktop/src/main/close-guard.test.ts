import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type ActivityState,
  CLOSE_SETTLE_MS,
  type CloseChoice,
  type ClosePrompt,
  createCloseGuard,
  createStopper,
  installHoldOf,
  restartHoldOf,
  type StopResult,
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
  const stop = vi.fn(async (): Promise<StopResult> => 'stopped');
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

    for (const reason of ['timeout', 'new-activity'] as const) {
      t.stop.mockResolvedValueOnce(reason);
      t.guard.request(t.proceed);
      await t.answer('stop');
      expect(t.proceed).toHaveBeenCalledOnce();
      expect(t.stopFailed).toHaveBeenLastCalledWith(reason);
    }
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

describe('createStopper ("Hentikan")', () => {
  function stopper(initial: Partial<ActivityState>) {
    const state = { ...IDLE, ...initial };
    const calls: string[] = [];
    const reload = vi.fn(async () => {
      calls.push(`reload inject=${state.inject} writing=${state.writing}`);
      state.autoInject = false;
      return true;
    });
    const resetReport = vi.fn();
    const stop = createStopper({
      state: () => ({ ...state }),
      announce: (on) => calls.push(`announce ${on}`),
      refuseInjects: (on) => calls.push(`refuse ${on}`),
      stopWork: () => calls.push('stopWork'),
      reload,
      resetReport,
      delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    });
    return { state, calls, stop, reload, resetReport };
  }

  it('tolak inject dulu; muat ulang hanya sesudah inject tertutup dan penulisan selesai', async () => {
    const t = stopper({ inject: true, autoInject: true });
    const done = t.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.calls).toEqual(['refuse true', 'announce true', 'stopWork']);
    t.state.inject = false;
    t.state.writing = true;
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.reload).not.toHaveBeenCalled();
    t.state.writing = false;
    await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS + 500);
    await expect(done).resolves.toBe('stopped');
    expect(t.calls).toEqual([
      'refuse true',
      'announce true',
      'stopWork',
      'reload inject=false writing=false',
      'refuse false',
      'announce false',
    ]);
    expect(t.resetReport).not.toHaveBeenCalled();
  });

  it('tak mau berhenti: false, tanpa muat ulang, penahan inject dilepas', async () => {
    const t = stopper({ inject: true, unsaved: true });
    const done = t.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(done).resolves.toBe('timeout');
    expect(t.reload).not.toHaveBeenCalled();
    expect(t.calls.slice(-2)).toEqual(['refuse false', 'announce false']);
  });

  it.each(['router', 'network', 'multi', 'terminal', 'inject'] as const)(
    '%s mulai selagi menunggu penulisan: batal tanpa muat ulang',
    async (kind) => {
      const t = stopper({ writing: true });
      const done = t.stop();
      await vi.advanceTimersByTimeAsync(1000);
      t.state[kind] = true;
      await vi.advanceTimersByTimeAsync(60_000);
      await expect(done).resolves.toBe('new-activity');
      expect(t.reload).not.toHaveBeenCalled();
    },
  );

  it('kegiatan baru selagi tampilan dimuat ulang: jendela tidak ditutup', async () => {
    const t = stopper({ unsaved: true });
    t.reload.mockImplementationOnce(async () => {
      t.state.router = true;
      return true;
    });
    const done = t.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(done).resolves.toBe('new-activity');
  });

  it('renderer macet: tetap selesai', async () => {
    const t = stopper({ writing: true });
    t.reload.mockResolvedValueOnce(false);
    const done = t.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(done).resolves.toBe('stopped');
    expect(t.resetReport).toHaveBeenCalledOnce();
  });
});
