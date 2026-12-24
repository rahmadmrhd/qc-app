import { renderHook } from '@testing-library/react';
import { beforeEach, expect, test } from 'vitest';
import { beginBusy, isBusy, resetBusyForTests } from './busy';
import { isSafeToReload, resetSafeReloadForTests, setMutationSource } from './safe-reload';
import { resetUnsavedChangesForTests, useUnsavedChanges } from './unsaved-changes';

beforeEach(() => {
  resetSafeReloadForTests();
  resetBusyForTests();
  resetUnsavedChangesForTests();
});

test('tanpa formulir kotor, penulisan, atau mutasi: aman dimuat ulang', () => {
  expect(isSafeToReload()).toBe(true);
});

test('formulir belum disimpan membuat tidak aman, dan kembali aman bila dilepas', () => {
  const hook = renderHook(() => useUnsavedChanges(true));
  expect(isSafeToReload()).toBe(false);
  hook.unmount();
  expect(isSafeToReload()).toBe(true);
});

test('penulisan yang sedang berjalan (registri sibuk) membuat tidak aman; token ganda dihitung terpisah', () => {
  const endA = beginBusy();
  const endB = beginBusy();
  expect(isBusy()).toBe(true);
  expect(isSafeToReload()).toBe(false);
  endA();
  endA();
  expect(isSafeToReload()).toBe(false);
  endB();
  expect(isSafeToReload()).toBe(true);
});

test('mutasi react-query yang berjalan membuat tidak aman', () => {
  let count = 1;
  setMutationSource({ isMutating: () => count });
  expect(isSafeToReload()).toBe(false);
  count = 0;
  expect(isSafeToReload()).toBe(true);
});

test('dialog terbuka membuat tidak aman; dialog yang sedang menutup tidak', () => {
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  document.body.append(dialog);
  expect(isSafeToReload()).toBe(false);
  dialog.dataset.state = 'closed';
  expect(isSafeToReload()).toBe(true);
  dialog.remove();
});
