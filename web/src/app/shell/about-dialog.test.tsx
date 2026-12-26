import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { mockMatchMedia } from '@/test/match-media';
import { AboutDialog } from './about-dialog';

mockMatchMedia(false);
afterEach(() => vi.unstubAllGlobals());

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AboutDialog onClose={() => {}} />
    </QueryClientProvider>,
  );

test('menampilkan versi dan build server beserta pembuatnya', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ ok: true, version: '1.2.3', build: 'abcdef0123456789' })),
  );
  show();
  expect(await screen.findByText('1.2.3')).toBeInTheDocument();
  expect(screen.getByText(window.location.origin)).toBeInTheDocument();
  expect(screen.getByText('abcdef0')).toBeInTheDocument();
  expect(screen.getByText('Rahmad Maulana')).toBeInTheDocument();
});

test('server tak terjangkau: dialog tetap tampil', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Promise.reject(new Error('offline'))),
  );
  show();
  expect((await screen.findAllByText('Tidak dapat dimuat')).length).toBe(2);
  expect(screen.getByText('Rahmad Maulana')).toBeInTheDocument();
});
