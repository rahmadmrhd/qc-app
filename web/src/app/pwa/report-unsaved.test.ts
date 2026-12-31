import { QueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { afterEach, expect, test, vi } from 'vitest';
import { createFakeBridge } from '@/modules/countrylock/fake-bridge';
import { beginBusy, holdAutoInject, isBusy, resetBusyForTests } from './busy';
import { startUnsavedReporter } from './report-unsaved';

vi.mock('sonner', () => ({ toast: { loading: vi.fn(), dismiss: vi.fn() } }));

const IDLE = { unsaved: false, writing: false, dialog: false, autoInject: false };

afterEach(() => {
  vi.unstubAllGlobals();
  resetBusyForTests();
  document.body.innerHTML = '';
});

test('melapor sejak awal, lalu tiap berubah: penulisan dan dialog (kecuali data-close-safe)', async () => {
  const bridge = createFakeBridge();
  const report = vi.fn(async () => {});
  bridge.app.reportUnsaved = report;
  vi.stubGlobal('qcBridge', bridge);
  const stop = startUnsavedReporter(new QueryClient());
  expect(report).toHaveBeenLastCalledWith(IDLE);

  const end = beginBusy();
  expect(report).toHaveBeenLastCalledWith({ ...IDLE, writing: true });
  end();
  expect(report).toHaveBeenLastCalledWith(IDLE);

  // Penahan muat ulang (terminal, batch Multi) bukan penulisan.
  const release = beginBusy('reload');
  expect(isBusy()).toBe(true);
  expect(report).toHaveBeenCalledTimes(3);
  release();

  const off = holdAutoInject();
  expect(report).toHaveBeenLastCalledWith({ ...IDLE, autoInject: true });
  expect(isBusy()).toBe(false);
  off();
  report.mockClear();

  document.body.innerHTML = '<div role="dialog" data-close-safe="" data-state="open"></div>';
  await Promise.resolve();
  expect(report).not.toHaveBeenCalled();
  document.body.innerHTML = '<div role="dialog" data-state="open"></div>';
  await vi.waitFor(() => expect(report).toHaveBeenLastCalledWith({ ...IDLE, dialog: true }));
  stop();
});

test('dialog yang menjadi data-close-safe (penerapan router berjalan) berhenti dihitung', async () => {
  const bridge = createFakeBridge();
  const report = vi.fn(async () => {});
  bridge.app.reportUnsaved = report;
  vi.stubGlobal('qcBridge', bridge);
  document.body.innerHTML = '<div role="dialog" data-state="open"></div>';
  const stop = startUnsavedReporter(new QueryClient());
  expect(report).toHaveBeenLastCalledWith({ ...IDLE, dialog: true });
  document.querySelector('[role="dialog"]')?.setAttribute('data-close-safe', '');
  await vi.waitFor(() => expect(report).toHaveBeenLastCalledWith(IDLE));
  stop();
});

test('"Hentikan" diberi tanda selama berjalan', () => {
  const bridge = createFakeBridge();
  vi.stubGlobal('qcBridge', bridge);
  const stop = startUnsavedReporter(new QueryClient());
  bridge.emitStopping(true);
  expect(toast.loading).toHaveBeenLastCalledWith('Sedang menghentikan…', expect.anything());
  bridge.emitStopping(false);
  expect(toast.dismiss).toHaveBeenLastCalledWith('app-stopping');
  stop();
});

test('jembatan lama tidak dilapori', () => {
  const bridge = createFakeBridge({ version: 29 });
  const report = vi.fn(async () => {});
  bridge.app.reportUnsaved = report;
  vi.stubGlobal('qcBridge', bridge);
  startUnsavedReporter(new QueryClient())();
  expect(report).not.toHaveBeenCalled();
});
