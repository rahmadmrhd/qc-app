import type { MeDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { pickLink } from '@/test/link-field';
import { readDraftRecord, resetDraftDbForTests, writeDraftRecord } from '../lib/draft-db';
import { makeRow } from '../test-support';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));

import { RecordPage } from './record-page';

const account = (email: string) =>
  ({
    email,
    name: email,
    isSuperAdmin: false,
    permissions: { serial: 'edit', item: 'none' },
    businessUnits: [],
    locations: [],
  }) as unknown as MeDto;

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  resetDraftDbForTests();
  me = account('a@x.com');
  apiMock.mockImplementation((id: string) => {
    if (id === 'serials.locationOptions') {
      return Promise.resolve({ locations: [{ id: 'l1', code: 'JKT', name: 'Jakarta' }] });
    }
    if (id === 'serials.itemOptions') {
      return Promise.resolve({
        items: [
          { id: 'i1', label: 'Cisco C9200', buIds: ['b1'], buOptions: [{ id: 'b1', code: 'BU1' }] },
        ],
        nextCursor: null,
      });
    }
    if (id === 'serials.lookupMany') return Promise.resolve({ found: [] });
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  apiMock.mockReset();
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <RecordPage />
    </QueryClientProvider>,
  );
}

const stored = (owner: string, serial: string) =>
  writeDraftRecord({ owner, rows: [makeRow(serial, { mode: 'new' })], mode: 'new', savedAt: '' });
const serialInput = (serial: string) => screen.queryByRole('textbox', { name: `Serial ${serial}` });
const ready = () => screen.findByLabelText('Scan atau tempel serial (satu per baris)');

test('A keluar, B masuk melihat kosong, A masuk lagi melihat drafnya', async () => {
  await stored('a@x.com', 'PUNYA-A');
  const first = renderPage();
  await ready();
  expect(serialInput('PUNYA-A')).toBeInTheDocument();
  first.unmount();
  me = account('b@x.com');
  const second = renderPage();
  await ready();
  expect(serialInput('PUNYA-A')).not.toBeInTheDocument();
  second.unmount();
  me = account('a@x.com');
  renderPage();
  await ready();
  expect(serialInput('PUNYA-A')).toBeInTheDocument();
});

test('menulis sebelum draft termuat tidak menimpa draft tersimpan', async () => {
  await stored('a@x.com', 'LAMA');
  const view = renderPage();
  expect(screen.getByRole('status')).toHaveTextContent('Memuat draft');
  window.dispatchEvent(new Event('pagehide'));
  view.unmount();
  expect(localStorage.length).toBe(0);
  expect(await readDraftRecord('a@x.com')).toMatchObject({ rows: [{ serial: 'LAMA' }] });
});

test('membuka lalu menutup tanpa menyunting tidak menulis apa pun', async () => {
  await stored('a@x.com', 'LAMA');
  const view = renderPage();
  await ready();
  view.unmount();
  expect(localStorage.length).toBe(0);
});

test('menyunting lalu pagehide sebelum jeda simpan: suntingan ada saat dimuat ulang', async () => {
  const view = renderPage();
  await ready();
  await pickLink(screen, 'Tipe', 'Cisco C9200');
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'Lokasi' })).toHaveValue('Jakarta (JKT)'),
  );
  await userEvent.click(await ready());
  await userEvent.paste('BARU1');
  await userEvent.keyboard('{Enter}');
  expect(serialInput('BARU1')).toBeInTheDocument();
  window.dispatchEvent(new Event('pagehide'));
  expect(localStorage.getItem('qc.serial.draft:a@x.com')).toContain('BARU1');
  view.unmount();
  renderPage();
  await ready();
  expect(serialInput('BARU1')).toBeInTheDocument();
});

test('suntingan tersimpan sendiri ke IndexedDB sesudah jeda', async () => {
  await stored('a@x.com', 'LAMA');
  renderPage();
  await ready();
  await userEvent.type(screen.getByRole('textbox', { name: 'Serial LAMA' }), '2');
  await userEvent.tab();
  await waitFor(async () =>
    expect(await readDraftRecord('a@x.com')).toMatchObject({ rows: [{ serial: 'LAMA2' }] }),
  );
  expect(localStorage.length).toBe(0);
});
