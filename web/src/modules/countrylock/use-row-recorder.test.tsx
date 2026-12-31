// Sambungan akun -> baris draft lewat runtime Country Lock.
import type { MeDto } from '@shared/contract';
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { queryClient } from '@/app/query-client';
import { savePersistedQueryCache } from '@/app/query-persist';
import { meQueryKey } from '@/modules/auth/queries';
import { ANONYMOUS_SESSION, initSession, markAuthenticated } from '@/modules/auth/session';
import { testMe } from '@/modules/serial/test-support';
import CountryLockRuntime from './components/country-lock-runtime';
import { createFakeBridge } from './fake-bridge';
import { currentCountryLock, resetCountryLockRuntimeForTests } from './lib/runtime-store';

const me: MeDto = { ...testMe(), recorder: 'bukti-a' };

beforeEach(() => {
  localStorage.clear();
  initSession(ANONYMOUS_SESSION);
  queryClient.clear();
  resetCountryLockRuntimeForTests();
  window.qcBridge = {} as never;
});
afterEach(() => {
  initSession(ANONYMOUS_SESSION);
  queryClient.clear();
  delete (window as { qcBridge?: unknown }).qcBridge;
});

/** `me` tersimpan seperti ditinggalkan peluncuran online sebelumnya. */
function persist(saved: MeDto) {
  markAuthenticated(saved.email);
  queryClient.setQueryData(meQueryKey, saved);
  savePersistedQueryCache(queryClient);
  initSession(ANONYMOUS_SESSION);
  queryClient.clear();
}

async function recorderOfNewRow(bridgeEmail: string | null) {
  const bridge = createFakeBridge({
    auth: {
      status: async () => ({
        signedIn: bridgeEmail !== null,
        email: bridgeEmail,
        serverUrl: 'https://qc.rhd.my.id',
      }),
    },
  });
  render(<CountryLockRuntime bridge={bridge} />);
  await waitFor(() => expect(currentCountryLock()?.draft.status).toBe('ready'));
  await act(async () => {
    await currentCountryLock()?.draft.addInjected({
      serial: 'AB12',
      itemId: 'i1',
      itemLabel: 'RB',
      buId: 'b1',
      buLabel: 'B',
      locationId: 'l1',
      locationLabel: 'L',
    });
  });
  return currentCountryLock()?.draft.rows[0]?.recorder;
}

test('masuk dan online: baris dicap', async () => {
  markAuthenticated(me.email);
  queryClient.setQueryData(meQueryKey, me);
  expect(await recorderOfNewRow(me.email)).toMatchObject({ email: me.email, proof: 'bukti-a' });
});

test('server mati saat dibuka: me tersimpan milik akun jembatan dipakai', async () => {
  persist(me);
  expect(await recorderOfNewRow(me.email)).toMatchObject({ proof: 'bukti-a' });
});

test.each([
  ['jembatan keluar', null],
  ['akun lain', 'lain@x.id'],
])('server mati, %s: tanpa pencatat', async (_name, email) => {
  persist(me);
  expect(await recorderOfNewRow(email)).toBeNull();
});
