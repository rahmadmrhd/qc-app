import { expect, test, vi } from 'vitest';
import { serialImportPreviewQueryOptions } from './queries';

const held = vi.hoisted(() => [] as (() => void)[]);
vi.mock('@/lib/api', async (original) => ({
  ...(await original<object>()),
  api: vi.fn(() => new Promise((resolve) => held.push(() => resolve({ rows: [] })))),
}));

test('pratinjau impor paling banyak 3 permintaan bersamaan; yang dibatalkan tidak dikirim', async () => {
  const run = (buId: string, signal: AbortSignal) =>
    (serialImportPreviewQueryOptions(buId, []).queryFn as (context: object) => Promise<unknown>)({
      signal,
    });
  const live = new AbortController().signal;
  const old = new AbortController();
  const all = [1, 2, 3].map((n) => run(`b${n}`, live));
  const dropped = run('b4', old.signal);
  all.push(run('b5', live));
  await vi.waitFor(() => expect(held).toHaveLength(3));
  old.abort();
  held[0]?.();
  await expect(dropped).rejects.toThrow();
  await vi.waitFor(() => expect(held).toHaveLength(4));
  for (const release of held) release();
  await Promise.all(all);
});
