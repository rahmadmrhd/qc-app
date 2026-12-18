import type { ItemDto } from '@shared/contract';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<object>('@/lib/api')),
  api: apiMock,
}));

import { renameItemModel } from './rename-item';

const existing: ItemDto = {
  id: 'item-1',
  brandId: 'brand-1',
  brand: 'Ubiquiti',
  model: 'USW PRO MAX 16',
  isCountryLock: false,
  firmware: '',
  parallelInject: false,
  proofRequired: false,
  proofMin: 1,
  boxSize: 4,
  serialCount: 1,
  status: 'active',
  aliases: ['USW-PM16'],
  imageCount: 0,
  businessUnits: [{ id: 'bu-1', code: 'UNF', name: 'Ubiquiti' }],
  updatedAt: '2026-12-18T00:00:00.000Z',
  hasInstructions: false,
  hasManualBook: false,
  hasPostel: false,
  manualBook: null,
  postel: null,
  stickerPhotos: [],
  accessories: [{ name: 'Adapter', qty: 1 }],
  attachments: [],
  detail: 'Catatan item',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedBy: 'admin@test',
};

beforeEach(() => {
  apiMock.mockReset();
});

describe('renameItemModel', () => {
  test('memuat item terbaru lalu memanggil items.save dengan hanya model yang berubah dan expectedUpdatedAt utuh', async () => {
    const calls: Array<{ id: string; input: unknown }> = [];
    apiMock.mockImplementation(async (id: string, input: unknown) => {
      calls.push({ id, input });
      if (id === 'items.get') return existing;
      if (id === 'items.save') return { ...existing, model: 'USW-Pro-Max-16' };
      throw new Error(`unexpected api: ${id}`);
    });

    const saved = await renameItemModel('item-1', ' USW-Pro-Max-16 ');
    expect(saved.model).toBe('USW-Pro-Max-16');
    expect(calls[0]).toEqual({ id: 'items.get', input: { id: 'item-1' } });
    expect(calls[1]).toEqual({
      id: 'items.save',
      input: {
        id: 'item-1',
        expectedUpdatedAt: '2026-12-18T00:00:00.000Z',
        brandId: 'brand-1',
        businessUnitIds: ['bu-1'],
        model: 'USW-Pro-Max-16',
        isCountryLock: false,
        firmware: '',
        parallelInject: false,
        proofRequired: false,
        proofMin: 1,
        boxSize: 4,
        serialCount: 1,
        aliases: ['USW-PM16'],
        stickerPhotos: [],
        accessories: [{ name: 'Adapter', qty: 1 }],
        attachments: [],
        detail: 'Catatan item',
      },
    });
  });
});
