import type { ItemDto, SaveItemInput } from '@shared/contract';
import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { markStale } from '@/lib/query-cache';
import { brandKeys } from '@/modules/brand/keys';
import { itemKeys, patchItemInLists, toItemSummary } from '@/modules/item/queries';
import { stickerKeys } from '@/modules/sticker/keys';

/** `boxSize` tak diisi = `item.boxSize` dipertahankan. */
export function buildRenameInput(
  item: ItemDto,
  nextModel: string,
  boxSize?: number,
): SaveItemInput {
  return {
    id: item.id,
    expectedUpdatedAt: item.updatedAt,
    brandId: item.brandId,
    businessUnitIds: item.businessUnits.map((bu) => bu.id),
    model: nextModel.trim(),
    isCountryLock: item.isCountryLock,
    firmware: item.firmware,
    parallelInject: item.parallelInject,
    proofRequired: item.proofRequired,
    proofMin: item.proofMin,
    boxSize: boxSize ?? item.boxSize,
    serialCount: item.serialCount,
    aliases: [...item.aliases],
    stickerPhotos: item.stickerPhotos.map((photo) => {
      const buIds = photo.buIds ?? (photo.buId ? [photo.buId] : []);
      return {
        guideId: photo.guideId,
        caption: photo.caption,
        buId: buIds[0] ?? null,
        buIds: [...buIds],
        rotation: photo.rotation ?? 0,
        marks: photo.marks.map((mark) => ({
          x: mark.x,
          y: mark.y,
          target: { ...mark.target },
          note: mark.note,
        })),
      };
    }),
    accessories: item.accessories.map((acc) => ({ name: acc.name, qty: acc.qty })),
    attachments: [...item.attachments],
    detail: item.detail,
  };
}

/**
 * Mengubah hanya `model` (dan, bila diberikan, `boxSize`) pada sebuah Item melalui jalur `items.get` -> `items.save` yang ada,
 * sehingga penjaga versi (`expectedUpdatedAt`), hak per BU, dan audit tetap berlaku.
 */
export async function renameItemModel(
  itemId: string,
  model: string,
  queryClient?: QueryClient,
  boxSize?: number,
): Promise<ItemDto> {
  const current = await api('items.get', { id: itemId });
  const saved = await api('items.save', buildRenameInput(current, model, boxSize));
  if (queryClient) {
    queryClient.setQueryData(itemKeys.one(saved.id), saved);
    patchItemInLists(queryClient, toItemSummary(saved));
    markStale(queryClient, brandKeys.all, itemKeys.list, stickerKeys.guides);
  }
  return saved;
}
