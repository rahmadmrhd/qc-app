import type { QcBridge } from '@countrylock/bridge-contract';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { TerminalPanel } from './components/terminal-panel';
import { useWorkbenchShortcuts } from './components/workbench/use-workbench-shortcuts';
import { createFakeBridge } from './fake-bridge';
import { type UseTerminal, useTerminal, writeChunks } from './use-terminal';

const xterm = vi.hoisted(() => ({
  written: [] as unknown[],
  type: (_data: string) => {},
}));

// jsdom tak punya kanvas: xterm diganti tiruan yang memasang satu `textarea` seperti aslinya.
vi.mock('./lib/terminal-xterm', () => ({
  createXterm: () => ({
    term: {
      cols: 80,
      rows: 24,
      open: (host: HTMLElement) => host.append(document.createElement('textarea')),
      onData: (cb: (data: string) => void) => {
        xterm.type = cb;
      },
      onResize: () => {},
      write: (data: unknown) => xterm.written.push(data),
      reset: () => {},
      focus: () => {},
      dispose: () => {},
    },
    fit: { fit: () => {} },
  }),
}));

const calls = (bridge: ReturnType<typeof createFakeBridge>, name: string) =>
  bridge.terminalCalls.filter((c) => c.name === name).map((c) => c.args);

function setup(bridge = createFakeBridge()) {
  let terminal!: UseTerminal;
  const inject = vi.fn();
  function Harness({ shown }: { shown: boolean }) {
    terminal = useTerminal(bridge as QcBridge);
    useWorkbenchShortcuts({ inject }, true);
    return shown ? <TerminalPanel terminal={terminal} /> : null;
  }
  const view = render(<Harness shown />);
  return {
    bridge,
    inject,
    view,
    hide: (shown: boolean) => view.rerender(<Harness shown={shown} />),
    get terminal() {
      return terminal;
    },
  };
}

const spec = {
  target: { kind: 'single' as const, brandId: 'b1' },
  label: 'Perangkat 192.168.1.20',
  device: { brand: 'ubiquiti' as const, host: '192.168.1.20', username: 'ubnt' },
};

async function connect(t: ReturnType<typeof setup>) {
  act(() => t.terminal.open(spec));
  await waitFor(() => expect(calls(t.bridge, 'open').length).toBeGreaterThan(0));
  const [request] = calls(t.bridge, 'open').at(-1) as [{ id: string }];
  return request.id;
}

describe('terminal', () => {
  test('membuka dengan id sendiri, meneruskan data dua arah, dan membuang data sesi lama', async () => {
    xterm.written.length = 0;
    const t = setup();
    const first = await connect(t);
    const id = await connect(t);
    expect(id).not.toBe(first);
    act(() => t.bridge.emitTerminalStatus({ id, state: 'connected' }));
    act(() => {
      t.bridge.emitTerminalData(first, new Uint8Array([1]));
      t.bridge.emitTerminalData(id, new Uint8Array([2]));
    });
    expect(xterm.written).toEqual([new Uint8Array([2])]);
    xterm.type('ls\r');
    expect(calls(t.bridge, 'write')).toEqual([[id, 'ls\r']]);

    // Panel dilepas-pasang (tab disembunyikan): sesi tidak dibuka ulang.
    const opened = calls(t.bridge, 'open').length;
    t.hide(false);
    t.hide(true);
    await act(async () => {});
    expect(calls(t.bridge, 'open')).toHaveLength(opened);
    expect(screen.getByRole('textbox')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Putuskan' }));
    expect(calls(t.bridge, 'close')).toContainEqual([id]);
    act(() => t.bridge.emitTerminalStatus({ id, state: 'closed', reason: 'closed' }));
    expect(screen.getByRole('button', { name: 'Sambungkan lagi' })).toBeInTheDocument();
  });

  test('ketikan di terminal tidak memicu pintasan halaman', async () => {
    const t = setup();
    await connect(t);
    // Sidebar (Ctrl+B), panel melayang (Escape), dan palet mendengar di `window` pada fase bubble.
    const onWindow = vi.fn();
    window.addEventListener('keydown', onWindow);
    await userEvent.type(screen.getByRole('textbox'), '{Control>}{Enter}b{/Control}{Escape}');
    expect(t.inject).not.toHaveBeenCalled();
    expect(onWindow).not.toHaveBeenCalled();
    window.removeEventListener('keydown', onWindow);
    await userEvent.click(document.body);
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    expect(t.inject).toHaveBeenCalledTimes(1);
  });

  test('login ditolak: dialog kredensial, uji, lalu sambung lagi', async () => {
    const tryDevice = vi.fn(async () => ({
      ok: true as const,
      info: { model: 'M', serial: 'S', country: 'indonesia' },
    }));
    const t = setup(createFakeBridge({ credentials: { tryDevice } }));
    const id = await connect(t);
    act(() => t.bridge.emitTerminalStatus({ id, state: 'closed', reason: 'auth-failed' }));
    expect(t.terminal.prompt?.username).toBe('ubnt');
    act(() => t.terminal.submitCredentials('ubnt', 'baru'));
    expect(tryDevice).toHaveBeenCalledWith({
      brand: 'ubiquiti',
      host: '192.168.1.20',
      username: 'ubnt',
      password: 'baru',
    });
    await waitFor(() => expect(calls(t.bridge, 'open')).toHaveLength(2));
    expect(t.terminal.prompt).toBeNull();
  });

  test('halaman dilepas menutup sesi; jembatan lama tidak didukung', async () => {
    const t = setup();
    const id = await connect(t);
    t.view.unmount();
    expect(calls(t.bridge, 'close')).toContainEqual([id]);
    expect(setup(createFakeBridge({ version: 28 })).terminal.supported).toBe(false);
  });

  test('tempelan panjang dipecah tanpa membelah surrogate', () => {
    expect(writeChunks('abcde', 2)).toEqual(['ab', 'cd', 'e']);
    expect(writeChunks('a😀b', 2)).toEqual(['a', '😀', 'b']);
  });
});
