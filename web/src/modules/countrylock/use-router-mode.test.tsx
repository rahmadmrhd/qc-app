import type { RouterModeStatus } from '@countrylock/bridge-contract';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { expect, test, vi } from 'vitest';
import { createFakeBridge } from './fake-bridge';
import {
  pickActivePort,
  routerModeBlockerOf,
  supportsRouterMode,
  useRouterMode,
} from './use-router-mode';

const status = (patch: Partial<RouterModeStatus> = {}): RouterModeStatus => ({
  mode: 'single',
  bridge: 'UBNTSingle',
  mismatches: [],
  ports: [{ name: 'ether2', running: true, active: true }],
  suggested: ['ether2'],
  dhcp: null,
  interrupted: false,
  ...patch,
});

type Props = {
  brandId: string | null;
  mode: 'single' | 'multi';
  bundleNumber: number;
  ready: boolean;
  switching: boolean;
};
const START: Props = {
  brandId: 'b1',
  mode: 'single',
  bundleNumber: 1,
  ready: true,
  switching: false,
};

function mount(
  read: (brandId: string, mode: string) => Promise<RouterModeStatus | null>,
  version?: number,
) {
  const spy = vi.fn(read);
  const bridge = createFakeBridge({ ...(version ? { version } : {}), routerMode: { status: spy } });
  const view = renderHook(
    (props: Props) => {
      const [current, setStatus] = useState<RouterModeStatus | null>(null);
      const onApplied = () => undefined;
      return {
        current,
        ...useRouterMode({ bridge, refreshKey: '', setStatus, onApplied, ...props }),
      };
    },
    { initialProps: START },
  );
  return { spy, ...view };
}

test('jembatan lama: tidak membaca dan tidak menahan apa pun', async () => {
  const { spy, result } = mount(async () => status({ mismatches: ['no-port'] }), 22);
  await act(async () => undefined);
  expect(spy).not.toHaveBeenCalled();
  expect(result.current.current).toBeNull();
  expect(supportsRouterMode(createFakeBridge({ version: 22 }))).toBe(false);
});

test('ketidakcocokan menahan tanpa membuka dialog sendiri; dialog hanya sesudah ganti mode', async () => {
  const { result, rerender } = mount(async (_brand, mode) =>
    status({ mode: mode as 'single', mismatches: ['no-port'] }),
  );
  await waitFor(() => expect(routerModeBlockerOf(result.current.current)).toMatch(/mode Tunggal/));
  rerender({ ...START, mode: 'multi' });
  await waitFor(() => expect(routerModeBlockerOf(result.current.current)).toMatch(/mode Multi/));
  expect(result.current.dialogOpen).toBe(false);

  act(() => result.current.offer('single'));
  rerender(START);
  await waitFor(() => expect(result.current.dialogOpen).toBe(true));
});

test('ganti mode ke keadaan yang sudah sesuai tidak membuka dialog, juga sesudah berubah kemudian', async () => {
  let mismatches: RouterModeStatus['mismatches'] = [];
  const { result, rerender } = mount(async () => status({ mismatches }));
  act(() => result.current.offer('multi'));
  rerender({ ...START, mode: 'multi' });
  await waitFor(() => expect(result.current.current).not.toBeNull());
  mismatches = ['dhcp'];
  rerender({ ...START, mode: 'multi', ready: false });
  rerender({ ...START, mode: 'multi', ready: true });
  await waitFor(() => expect(routerModeBlockerOf(result.current.current)).not.toBeNull());
  expect(result.current.dialogOpen).toBe(false);
});

test('Multi dengan port di bridge lain: minta konfirmasi, tidak langsung menerapkan', async () => {
  const apply = vi.fn(async () => ({ ok: true as const }));
  const ports = [{ name: 'ether3', running: true, active: false, from: 'BridgeKantor' }];
  const bridge = createFakeBridge({
    routerMode: { status: async () => status({ mode: 'multi', ports }), apply },
  });
  const setStatus = vi.fn();
  const { result } = renderHook(() =>
    useRouterMode({
      bridge,
      refreshKey: '',
      setStatus,
      onApplied: vi.fn(),
      ...START,
      mode: 'multi',
    }),
  );
  await waitFor(() => expect(setStatus).toHaveBeenCalledWith(expect.objectContaining({ ports })));
  act(() => void result.current.start());
  expect(result.current.dialogOpen).toBe(true);
  expect(apply).not.toHaveBeenCalled();
});

test('jawaban basi milik Merk lama tidak dipakai', async () => {
  const answers: Record<string, (value: RouterModeStatus | null) => void> = {};
  const { result, rerender } = mount(
    (brand) =>
      new Promise((resolve) => {
        answers[brand] = resolve;
      }),
  );
  rerender({ ...START, brandId: 'b2' });
  await act(async () => answers.b2?.(status()));
  await act(async () => answers.b1?.(status({ mismatches: ['many-ports'] })));
  expect(result.current.current?.mismatches).toEqual([]);
});

test('router terputus: peringatan terakhir tetap menahan sampai terbaca lagi', async () => {
  let answer: RouterModeStatus | null = status({ mismatches: ['missing-ports'] });
  const { spy, result, rerender } = mount(async () => answer);
  await waitFor(() => expect(result.current.current).not.toBeNull());
  answer = null;
  rerender({ ...START, ready: false });
  rerender(START);
  await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
  await act(async () => undefined);
  expect(routerModeBlockerOf(result.current.current)).not.toBeNull();
});

test('bundel berganti dan mode tidak berlaku lagi: peringatan lama dibuang', async () => {
  let answer: RouterModeStatus | null = status({ mismatches: ['missing-ports'] });
  const { spy, result, rerender } = mount(async () => answer);
  await waitFor(() => expect(result.current.current).not.toBeNull());
  answer = null;
  rerender({ ...START, bundleNumber: 2 });
  await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
  expect(result.current.current).toBeNull();
});

test('penerapan Multi yang selesai sesudah pindah ke Tunggal tidak menimpa layar Tunggal', async () => {
  let finish: (value: { ok: true }) => void = () => undefined;
  const onApplied = vi.fn();
  const bridge = createFakeBridge({
    routerMode: {
      status: async (_brand, mode) =>
        status({ mode, mismatches: mode === 'single' ? ['many-ports'] : [] }),
      apply: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    },
  });
  const { result, rerender } = renderHook(
    (props: Props) => {
      const [current, setStatus] = useState<RouterModeStatus | null>(null);
      return {
        current,
        ...useRouterMode({ bridge, refreshKey: '', setStatus, onApplied, ...props }),
      };
    },
    { initialProps: { ...START, mode: 'multi' } as Props },
  );
  await waitFor(() => expect(result.current.current?.mode).toBe('multi'));
  act(() => void result.current.start());
  rerender(START);
  await waitFor(() => expect(result.current.current?.mode).toBe('single'));
  await act(async () => finish({ ok: true }));
  expect(result.current.current?.mode).toBe('single');
  expect(routerModeBlockerOf(result.current.current)).toMatch(/mode Tunggal/);
  expect(result.current.applying).toBe(false);
  expect(onApplied).not.toHaveBeenCalled();
});

test('tidak membaca selagi port dipindah; membaca lagi sesudah selesai', async () => {
  const { spy, rerender } = mount(async () => status());
  await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
  rerender({ ...START, switching: true });
  await act(async () => undefined);
  expect(spy).toHaveBeenCalledTimes(1);
  rerender(START);
  await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
});

test('apply yang melempar menjadi unreachable dan keadaan tetap dibaca ulang', async () => {
  const read = vi.fn(async () => status());
  const bridge = createFakeBridge({
    routerMode: { status: read, apply: () => Promise.reject(new Error('putus')) },
  });
  const setStatus = vi.fn();
  const { result } = renderHook(() =>
    useRouterMode({ bridge, refreshKey: '', setStatus, onApplied: vi.fn(), ...START }),
  );
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  await act(async () => {
    expect(await result.current.apply(['ether2'])).toEqual({ ok: false, outcome: 'unreachable' });
  });
  expect(read).toHaveBeenCalledTimes(2);
});

test('Multi sudah sesuai tetapi ada port di bridge lain: pindah mode tetap menawarkan dialog', async () => {
  const foreign = { name: 'ether3', running: true, active: false, from: 'BridgeKantor' };
  const { result, rerender } = mount(async (_brand, mode) =>
    status(mode === 'multi' ? { mode: 'multi', ports: [foreign] } : {}),
  );
  await waitFor(() => expect(result.current.current).not.toBeNull());
  act(() => result.current.offer('multi'));
  rerender({ ...START, mode: 'multi' });
  await waitFor(() => expect(result.current.dialogOpen).toBe(true));
  expect(routerModeBlockerOf(result.current.current)).toBeNull();
});

test('pickActivePort: tanpa perangkat = port aktif bila kandidat, selain itu kandidat teratas', () => {
  const port = (name: string, running = false, active = false) => ({ name, running, active });
  const two = new Set(['ether2', 'ether3']);
  expect(pickActivePort([port('ether2'), port('ether3', false, true)], two)).toBe('ether3');
  expect(pickActivePort([port('ether2'), port('ether3')], two)).toBe('ether2');
  // Berkabel tetapi bukan kandidat: diabaikan.
  expect(pickActivePort([port('ether1', true), port('ether2')], two)).toBe('ether2');
  expect(pickActivePort([port('ether1', true)], two)).toBeNull();
});

test('mode yang berganti sendiri membatalkan tawaran: hanya peringatan, tanpa dialog', async () => {
  const { result, rerender } = mount(async (_brand, mode) =>
    status({ mode: mode as 'single', mismatches: ['no-port'] }),
  );
  await waitFor(() => expect(result.current.current).not.toBeNull());
  // Operator memilih Multi selagi router tak terbaca, lalu Tipe diganti: mode jatuh sendiri ke Tunggal.
  act(() => result.current.offer('multi'));
  rerender({ ...START, mode: 'multi', ready: false });
  rerender({ ...START, ready: false });
  rerender(START);
  await waitFor(() => expect(routerModeBlockerOf(result.current.current)).toMatch(/mode Tunggal/));
  expect(result.current.dialogOpen).toBe(false);
});
