import type { InjectResult, QcBridge } from '@countrylock/bridge-contract';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, test } from 'vitest';
import {
  createFakeBridge,
  FAKE_BRAND_PASSWORD,
  FAKE_MIKROTIK_BRAND_ID,
  type FakeOverrides,
} from './fake-bridge';
import { useCountryLock } from './use-country-lock';
import { useDraftRows } from './use-draft-rows';

function useLock(bridge: QcBridge) {
  const draft = useDraftRows(bridge);
  return useCountryLock(bridge, draft);
}

async function readyToInject(overrides: FakeOverrides) {
  const bridge = createFakeBridge(overrides);
  const hook = renderHook(() => useLock(bridge));
  await waitFor(() => expect(hook.result.current.bundle).not.toBeNull());
  act(() => hook.result.current.actions.select(FAKE_MIKROTIK_BRAND_ID, 'AC'));
  await waitFor(() => expect(hook.result.current.state.serial).toBe('ABC123'));
  return { bridge, ...hook };
}

async function injectOnce(result: { current: ReturnType<typeof useLock> }) {
  act(() => result.current.actions.inject());
  await waitFor(() => expect(result.current.lastResult).not.toBeNull());
}

test('lastResult kosong sebelum ada inject', async () => {
  const { result } = await readyToInject({});
  expect(result.current.lastResult).toBeNull();
});

test('inject sukses mengisi lastResult berstatus success dengan waktu dan pesan', async () => {
  const before = Date.now();
  const { result } = await readyToInject({});
  await injectOnce(result);
  const last = result.current.lastResult;
  expect(last?.outcome).toBe('success');
  expect(last?.at).toBeGreaterThanOrEqual(before);
  expect(typeof last?.message).toBe('string');
});

test('inject gagal mengisi lastResult berstatus failed dengan pesan galat', async () => {
  const failure: InjectResult = {
    ok: false,
    stage: 'failed',
    message: 'Perangkat tidak menjawab dalam batas waktu',
  };
  const { result } = await readyToInject({ inject: { run: async () => failure } });
  await injectOnce(result);
  expect(result.current.lastResult).toMatchObject({
    outcome: 'failed',
    message: failure.message,
  });
  expect(result.current.lastResult?.at).toBeGreaterThan(0);
});

test('inject dibatalkan mengisi lastResult berstatus cancelled', async () => {
  const { result } = await readyToInject({
    inject: {
      run: async () => ({ ok: false, stage: 'cancelled', message: 'Inject dibatalkan' }),
    },
  });
  await injectOnce(result);
  expect(result.current.lastResult).toMatchObject({
    outcome: 'cancelled',
    message: 'Inject dibatalkan',
  });
});

test('kredensial ditolak tetap tercatat sebagai gagal', async () => {
  const { result } = await readyToInject({
    inject: {
      run: async () => ({ ok: false, stage: 'failed', message: 'Permission denied (password)' }),
    },
  });
  await injectOnce(result);
  expect(result.current.lastResult?.outcome).toBe('failed');
});

test('pesan lastResult tidak memuat kata sandi (disamarkan)', async () => {
  const { result } = await readyToInject({
    inject: {
      run: async () => ({
        ok: false,
        stage: 'failed',
        message: `Gagal masuk dengan sandi ${FAKE_BRAND_PASSWORD}`,
      }),
    },
  });
  await injectOnce(result);
  expect(result.current.lastResult?.outcome).toBe('failed');
  expect(result.current.lastResult?.message).not.toContain(FAKE_BRAND_PASSWORD);
});

test('hasil inject berikutnya menggantikan yang lama', async () => {
  const results: InjectResult[] = [
    { ok: false, stage: 'failed', message: 'Pertama gagal' },
    { ok: true, stage: 'completed', message: 'Selesai.' },
  ];
  const { result } = await readyToInject({
    inject: { run: async () => results.shift() ?? { ok: true, stage: 'completed', message: '' } },
  });
  await injectOnce(result);
  expect(result.current.lastResult?.outcome).toBe('failed');
  await waitFor(() => expect(result.current.state.injecting).toBe(false));
  act(() => result.current.actions.closeProgress());
  act(() => result.current.actions.inject());
  await waitFor(() => expect(result.current.lastResult?.outcome).toBe('success'));
});
