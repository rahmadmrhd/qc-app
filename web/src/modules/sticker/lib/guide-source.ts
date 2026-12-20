import type { StickerGuideDto } from '@shared/contract';
import { IMAGE_MIME_TYPES } from '@shared/files';
import { GUIDE_LIMITS } from '@shared/stickers';
import { runBusy } from '@/app/pwa/busy';
import type {
  FileLibrarySource,
  LibraryItem,
  LibraryPage,
  LibraryQuery,
} from '@/components/file-dialog/types';
import { api } from '@/lib/api';
import { fileUrl } from '@/lib/file-url';
import { prepareImage } from '@/modules/files/image';
import { throwIfAborted, uploadCallOptions } from '@/modules/files/upload-context';
import { stickerKeys } from '../keys';

/**
 * Thumbnail (`files.get?size=thumb`, dibuat server) dan gambar penuh dimuat langsung lewat `<img src>`: sesi lewat
 * cookie same-origin dan respons `immutable` di-cache peramban.
 */
export const guideThumbUrl = (id: string): string => fileUrl(id, 'thumb');
export const guidePreviewUrl = (id: string): string => fileUrl(id);

function toLibraryItem(dto: StickerGuideDto): LibraryItem {
  return {
    id: dto.id,
    name: dto.name,
    size: dto.size,
    width: dto.width,
    height: dto.height,
    uploadedBy: dto.uploadedBy,
    createdAt: dto.createdAt,
    usageCount: dto.usageCount,
    canRename: dto.canRename,
    canRemove: dto.canRemove,
    thumbUrl: guideThumbUrl(dto.id),
    previewUrl: guidePreviewUrl(dto.id),
  };
}

/** Sumber `FileDialog` untuk pustaka gambar acuan penempelan stiker (rute REST `stickerGuides.*`). */
export const stickerGuideSource: FileLibrarySource = {
  key: stickerKeys.guides[0],
  mimeTypes: IMAGE_MIME_TYPES,
  nameMax: GUIDE_LIMITS.nameMax,
  async list(query: LibraryQuery, cursor: string | null): Promise<LibraryPage> {
    const page = await api('stickerGuides.list', {
      sort: query.sort,
      ...(query.search !== '' ? { search: query.search } : {}),
      ...(query.mine ? { mine: true } : {}),
      ...(query.unused ? { unused: true } : {}),
      ...(cursor ? { cursor } : {}),
    });
    return { items: page.items.map(toLibraryItem), nextCursor: page.nextCursor };
  },
  upload(file, name, ctx) {
    // Siapkan + kirim = satu penulisan berjalan (muat ulang otomatis PWA tak boleh memotongnya).
    return runBusy(async () => {
      throwIfAborted(ctx?.signal);
      ctx?.onProgress?.('preparing', null);
      const image = await prepareImage(file);
      throwIfAborted(ctx?.signal);
      ctx?.onProgress?.('uploading', 0);
      const dto = await api(
        'stickerGuides.upload',
        {
          name,
          mime: image.mime,
          width: image.width,
          height: image.height,
          image: image.bytes,
        },
        uploadCallOptions(ctx),
      );
      return toLibraryItem(dto);
    });
  },
  async rename(id, name) {
    return toLibraryItem(await api('stickerGuides.rename', { id, name }));
  },
  async remove(id) {
    await api('stickerGuides.remove', { id });
  },
};
