import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<object>('@/lib/api')),
  api: apiMock,
}));

import { useArrivalSerialCheck } from './use-arrival-serial-check';

beforeEach(() => {
  apiMock.mockReset();
});

describe('useArrivalSerialCheck', () => {
  test('mengirim satu batch (debounce), mengembalikan pesan untuk yang ditolak, dan cache tidak mengirim ulang', async () => {
    apiMock.mockImplementation(
      async (_id: string, input: { items: Array<{ serial: string; itemId: string }> }) =>
        input.items.map((item) =>
          item.serial === 'SN1'
            ? { ...item, ok: false, message: 'Salah tipe' }
            : { ...item, ok: true },
        ),
    );
    const { result, rerender } = renderHook(({ targets }) => useArrivalSerialCheck(targets), {
      initialProps: {
        targets: [
          { serial: 'sn1', itemId: 'i1' },
          { serial: 'SN2', itemId: 'i1' },
        ],
      },
    });
    await waitFor(() => expect(result.current.messageOf('sn1', 'i1')).toBe('Salah tipe'), {
      timeout: 2000,
    });
    expect(result.current.messageOf('SN2', 'i1')).toBeNull();
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(apiMock.mock.calls[0]?.[1]).toEqual({
      items: [
        { serial: 'SN1', itemId: 'i1' },
        { serial: 'SN2', itemId: 'i1' },
      ],
    });

    // Pasangan yang sudah di-cache tidak dikirim lagi; hanya yang baru.
    await act(async () => {
      rerender({
        targets: [
          { serial: 'SN1', itemId: 'i1' },
          { serial: 'SN3', itemId: 'i1' },
        ],
      });
    });
    await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(2), { timeout: 2000 });
    expect(apiMock.mock.calls[1]?.[1]).toEqual({ items: [{ serial: 'SN3', itemId: 'i1' }] });
  });

  test('galat server membiarkan pasangan belum dicek (tanpa pesan)', async () => {
    apiMock.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useArrivalSerialCheck([{ serial: 'SN9', itemId: 'i1' }]));
    await waitFor(() => expect(apiMock).toHaveBeenCalled(), { timeout: 2000 });
    expect(result.current.messageOf('SN9', 'i1')).toBeNull();
  });
});
