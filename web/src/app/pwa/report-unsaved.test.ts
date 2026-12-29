import { QueryClient } from '@tanstack/react-query';
import { afterEach, expect, test, vi } from 'vitest';
import { createFakeBridge } from '@/modules/countrylock/fake-bridge';
import { beginBusy, resetBusyForTests } from './busy';
import { startUnsavedReporter } from './report-unsaved';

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
  expect(report).toHaveBeenLastCalledWith({ unsaved: false, dialog: false });

  const end = beginBusy();
  expect(report).toHaveBeenLastCalledWith({ unsaved: true, dialog: false });
  end();
  expect(report).toHaveBeenLastCalledWith({ unsaved: false, dialog: false });

  document.body.innerHTML = '<div role="dialog" data-close-safe="" data-state="open"></div>';
  await Promise.resolve();
  expect(report).toHaveBeenCalledTimes(3);
  document.body.innerHTML = '<div role="dialog" data-state="open"></div>';
  await vi.waitFor(() => expect(report).toHaveBeenLastCalledWith({ unsaved: false, dialog: true }));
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
