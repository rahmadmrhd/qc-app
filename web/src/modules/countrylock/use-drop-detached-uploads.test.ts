import { renderHook } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { useDropDetachedUploads } from './use-drop-detached-uploads';

const toastMock = vi.hoisted(() => ({ warning: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastMock }));

const row = (clientId: string, serial = 'AB12') => ({ clientId, serial });

test('baris yang berganti clientId: unggahannya dibatalkan dan operator diberi tahu', () => {
  const cancelOwner = vi.fn();
  const uploads = { entries: [{ owner: 'lama' }], cancelOwner };
  const view = renderHook(({ rows }) => useDropDetachedUploads(rows, uploads), {
    initialProps: { rows: [row('lama'), row('lain', 'CD34')] },
  });
  view.rerender({ rows: [row('baru'), row('lain', 'CD34')] });
  expect(cancelOwner).toHaveBeenCalledExactlyOnceWith('lama');
  expect(toastMock.warning).toHaveBeenCalledOnce();
});

test('baris yang sekadar dihapus, atau tanpa unggahan, tidak diapa-apakan', () => {
  toastMock.warning.mockClear();
  const cancelOwner = vi.fn();
  const uploads = { entries: [{ owner: 'dialog' }], cancelOwner };
  const view = renderHook(({ rows }) => useDropDetachedUploads(rows, uploads), {
    initialProps: { rows: [row('a'), row('b', 'CD34')] },
  });
  view.rerender({ rows: [row('a2')] });
  expect(cancelOwner).not.toHaveBeenCalled();
  expect(toastMock.warning).not.toHaveBeenCalled();
});
