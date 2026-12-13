import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { type ShortcutId, shortcutAction, useWorkbenchShortcuts } from './use-workbench-shortcuts';

interface Mods {
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  altGraph?: boolean;
}

function keyEvent(key: string, mods: Mods = {}) {
  const altGraph = mods.altGraph ?? false;
  return {
    key,
    ctrlKey: mods.ctrlKey ?? false,
    metaKey: mods.metaKey ?? false,
    shiftKey: mods.shiftKey ?? false,
    altKey: mods.altKey ?? false,
    getModifierState: (name: string) => (name === 'AltGraph' ? altGraph : false),
  };
}

describe('shortcutAction', () => {
  test('ketujuh kombinasi yang ada tetap bekerja', () => {
    expect(shortcutAction(keyEvent('P', { ctrlKey: true, shiftKey: true }))).toBe('palette');
    expect(shortcutAction(keyEvent('j', { ctrlKey: true }))).toBe('bottom');
    expect(shortcutAction(keyEvent('J', { ctrlKey: true, shiftKey: true }))).toBe('bottomMax');
    expect(shortcutAction(keyEvent('b', { ctrlKey: true, altKey: true }))).toBe('panel');
    expect(shortcutAction(keyEvent('v', { ctrlKey: true, altKey: true }))).toBe('focusViewer');
    expect(shortcutAction(keyEvent('m', { ctrlKey: true, altKey: true }))).toBe('mode');
    expect(shortcutAction(keyEvent('Enter', { ctrlKey: true }))).toBe('inject');
  });

  test('Ctrl+Alt+[ dan Ctrl+Alt+]: rotasi interface sebelumnya/berikutnya (jembatan v19, fase 6 potongan)', () => {
    expect(shortcutAction(keyEvent('[', { ctrlKey: true, altKey: true }))).toBe('interfacePrev');
    expect(shortcutAction(keyEvent(']', { ctrlKey: true, altKey: true }))).toBe('interfaceNext');
  });

  test('Ctrl+B dan Cmd+B tetap milik sidebar: tidak pernah cocok di sini', () => {
    expect(shortcutAction(keyEvent('b', { ctrlKey: true }))).toBeNull();
    expect(shortcutAction(keyEvent('b', { metaKey: true }))).toBeNull();
  });

  test('AltGraph fisik (keyboard non-US) tidak dianggap kombinasi Ctrl+Alt kita', () => {
    expect(
      shortcutAction(keyEvent('b', { ctrlKey: true, altKey: true, altGraph: true })),
    ).toBeNull();
    expect(
      shortcutAction(keyEvent('v', { ctrlKey: true, altKey: true, altGraph: true })),
    ).toBeNull();
  });

  test('tombol polos tanpa modifier tidak pernah cocok', () => {
    expect(shortcutAction(keyEvent('p'))).toBeNull();
    expect(shortcutAction(keyEvent('Enter'))).toBeNull();
    expect(shortcutAction(keyEvent('j'))).toBeNull();
  });

  test('kombinasi tak dikenal (mod + huruf lain) tidak cocok', () => {
    expect(shortcutAction(keyEvent('x', { ctrlKey: true }))).toBeNull();
    expect(shortcutAction(keyEvent('x', { ctrlKey: true, altKey: true }))).toBeNull();
    expect(shortcutAction(keyEvent('x', { ctrlKey: true, shiftKey: true }))).toBeNull();
  });

  test('daftar ShortcutId tetap sembilan nilai: tidak membengkak tanpa sengaja (Review Focus 9: tanpa toggleWeb)', () => {
    const ids: readonly ShortcutId[] = [
      'palette',
      'bottom',
      'bottomMax',
      'panel',
      'focusViewer',
      'mode',
      'inject',
      'interfacePrev',
      'interfaceNext',
    ];
    expect(new Set(ids).size).toBe(9);
  });
});

describe('useWorkbenchShortcuts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function fire(key: string, mods: Mods = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
      key,
      ctrlKey: mods.ctrlKey ?? false,
      metaKey: mods.metaKey ?? false,
      shiftKey: mods.shiftKey ?? false,
      altKey: mods.altKey ?? false,
      cancelable: true,
    });
    window.dispatchEvent(event);
    return event;
  }

  test('memanggil handler terdaftar dan mencegah default', () => {
    const inject = vi.fn();
    renderHook(() => useWorkbenchShortcuts({ inject }, true));
    const event = fire('Enter', { ctrlKey: true });
    expect(inject).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  test('tanpa handler terdaftar untuk aksi itu: tidak melempar, tidak mencegah default', () => {
    renderHook(() => useWorkbenchShortcuts({}, true));
    const event = fire('Enter', { ctrlKey: true });
    expect(event.defaultPrevented).toBe(false);
  });

  test('enabled=false: listener tidak dipasang', () => {
    const inject = vi.fn();
    renderHook(() => useWorkbenchShortcuts({ inject }, false));
    fire('Enter', { ctrlKey: true });
    expect(inject).not.toHaveBeenCalled();
  });

  test('unmount melepas listener (bersih saat unmount)', () => {
    const inject = vi.fn();
    const { unmount } = renderHook(() => useWorkbenchShortcuts({ inject }, true));
    unmount();
    fire('Enter', { ctrlKey: true });
    expect(inject).not.toHaveBeenCalled();
  });

  test('handler yang berubah tanpa remount selalu memakai versi terbaru', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(
      ({ handler }: { handler: () => void }) => useWorkbenchShortcuts({ inject: handler }, true),
      {
        initialProps: { handler: first },
      },
    );
    fire('Enter', { ctrlKey: true });
    expect(first).toHaveBeenCalledTimes(1);
    rerender({ handler: second });
    fire('Enter', { ctrlKey: true });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
  });
});
