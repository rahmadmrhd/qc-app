import { SERIAL_LIMITS } from '@shared/serials';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { queryClient } from '@/app/query-client';
import type { DraftControl, StagingRow } from '@/modules/serial/lib/draft';
import { saveDraft } from '@/modules/serial/lib/draft-store';
import { makeRow } from '@/modules/serial/test-support';
import { createFakeBridge, type FakeBridge } from '../fake-bridge';
import { publishCountryLock } from '../lib/runtime-store';
import type { CountryLockCore } from '../use-country-lock-core';
import { useDraftRows } from '../use-draft-rows';
import { SharedDraftRecordPage } from './shared-draft-record-page';

const me = { email: 'a@x.id', name: 'Ani', recorder: 'bukti' };
const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (original) => ({ ...(await original()), api: apiMock }));
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));
vi.mock('@/modules/serial/components/record-page', () => ({
  RecordPage: ({ draft }: { draft: DraftControl }) => (
    <p>baris: {draft.rows.map((row) => `${row.serial}=${row.recorder?.name ?? '-'}`).join(' ')}</p>
  ),
}));

function Runtime({ bridge }: { bridge: FakeBridge }) {
  const draft = useDraftRows(bridge);
  useEffect(() => publishCountryLock({ draft, draftProof: {} } as unknown as CountryLockCore));
  return null;
}

function renderPage(bridge: FakeBridge) {
  return render(
    <>
      <Runtime bridge={bridge} />
      <SharedDraftRecordPage onUnsavedChange={() => undefined} />
    </>,
  );
}

const key = 'qc.serial.draft:a@x.id';
const row = (serial: string) => makeRow(serial, { mode: 'new', source: 'countrylock' });

afterEach(() => {
  cleanup();
  act(() => publishCountryLock(null));
  localStorage.clear();
  me.recorder = 'bukti';
  apiMock.mockReset();
  queryClient.clear();
});

test('desktop: baris draft Country Lock tampil di /serial/new dan localStorage tidak ditulis', async () => {
  const bridge = createFakeBridge();
  bridge.draftRows.push(row('CL1'));
  renderPage(bridge);
  expect(await screen.findByText('baris: CL1=-')).toBeInTheDocument();
  expect(localStorage.length).toBe(0);
});

test('desktop: draft localStorage lama masuk sekali, pencatatnya akun itu, serial ganda dilewati', async () => {
  const bridge = createFakeBridge();
  bridge.draftRows.push(row('CL1'));
  saveDraft('a@x.id', [row('CL1'), makeRow('LAMA', { mode: 'new' })] as StagingRow[]);
  renderPage(bridge);
  expect(await screen.findByText('baris: CL1=- LAMA=Ani')).toBeInTheDocument();
  await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
  expect(bridge.draftRows).toHaveLength(2);
});

test('desktop: draft bersama penuh: baris yang tidak muat tetap di localStorage, tanpa bukti', async () => {
  const bridge = createFakeBridge();
  for (let n = 1; n < SERIAL_LIMITS.tableRows; n++) bridge.draftRows.push(row(`R${n}`));
  saveDraft('a@x.id', [makeRow('AA', { mode: 'new' }), makeRow('BB', { mode: 'new' })]);
  renderPage(bridge);
  await waitFor(() => expect(localStorage.getItem(key)).not.toContain('"AA"'));
  expect(localStorage.getItem(key)).toContain('"BB"');
  expect(localStorage.getItem(key)).not.toContain('bukti');
});

test('desktop: draft rusak menampilkan galat dan tidak menulis apa pun', async () => {
  const bridge = createFakeBridge({
    draft: {
      load: async () => {
        throw new Error('Berkas draft rusak');
      },
    },
  });
  saveDraft('a@x.id', [makeRow('LAMA', { mode: 'new' })]);
  renderPage(bridge);
  expect(await screen.findByText('Berkas draft rusak')).toBeInTheDocument();
  expect(localStorage.getItem(key)).toContain('LAMA');
});

test('akun tanpa bukti yang sudah dijawab server: draft lama tetap pindah, tanpa pencatat', async () => {
  me.recorder = '';
  apiMock.mockResolvedValue({ email: 'a@x.id', name: 'Ani' });
  saveDraft('a@x.id', [makeRow('LAMA', { mode: 'new' })] as StagingRow[]);
  renderPage(createFakeBridge());
  expect(await screen.findByText('baris: LAMA=-')).toBeInTheDocument();
  await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
});

test('server tidak terjangkau: draft lama akun tanpa bukti ditunda', async () => {
  me.recorder = '';
  apiMock.mockRejectedValue(new Error('offline'));
  saveDraft('a@x.id', [makeRow('LAMA', { mode: 'new' })] as StagingRow[]);
  renderPage(createFakeBridge());
  await waitFor(() => expect(apiMock).toHaveBeenCalled());
  expect(screen.getByText('baris:')).toBeInTheDocument();
  expect(localStorage.getItem(key)).toContain('LAMA');
});
