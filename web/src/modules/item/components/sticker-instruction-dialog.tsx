import type { ItemStickerPhotoDto } from '@shared/contract';
import { useEffect, useRef, useState } from 'react';
import { ImageViewer, type ViewerItem } from '@/components/image-viewer/image-viewer';
import { Badge } from '@/components/ui/badge';
import { guidePreviewUrl } from '@/modules/sticker/lib/guide-source';
import {
  MarkDetails,
  PhotoMarkers,
  photoBuBadges,
  type StickerImageSource,
} from './sticker-instruction-frame';

export interface StickerInstructionDialogProps {
  photos: readonly ItemStickerPhotoDto[];
  photoIndex: number | null;
  onPhotoIndexChange: (index: number | null) => void;
  selected: string | null;
  onSelect: (key: string | null) => void;
  buLabels: Readonly<Record<string, string>>;
  multiBu: boolean;
  imageSource?: StickerImageSource;
}

/**
 * Dialog pratinjau foto instruksi stiker berukuran besar dengan kontrol zoom (terjangkar di titik kursor), geser
 * foto saat terzoom, tata letak berdampingan (desktop) atau bertumpuk (ponsel) antara gambar dan daftar penanda +
 * catatan + label BU, serta tooltip pada penanda di foto.
 */
export function StickerInstructionDialog({
  photos,
  photoIndex,
  onPhotoIndexChange,
  selected,
  onSelect,
  buLabels,
  multiBu,
  imageSource,
}: StickerInstructionDialogProps) {
  const open = photoIndex !== null && photos[photoIndex] !== undefined;
  const [hovered, setHovered] = useState<string | null>(null);

  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  useEffect(() => {
    if (open && selected !== null) {
      rowRefs.current.get(selected)?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [open, selected]);

  const items: ViewerItem[] = photos.map((photo, index) => {
    const number = index + 1;
    const badges = photoBuBadges(photo, buLabels);
    return {
      key: String(index),
      title: photo.caption !== '' ? `Foto ${number}: ${photo.caption}` : `Foto instruksi ${number}`,
      alt: '',
      src: imageSource ? imageSource.guide(photo.guideId) : guidePreviewUrl(photo.guideId),
      width: photo.width,
      height: photo.height,
      rotation: photo.rotation,
      badges: badges.map((label) => (
        <Badge key={label} variant="outline" color="primary" title="Label BU foto">
          {label}
        </Badge>
      )),
      overlay: (
        <PhotoMarkers
          photo={photo}
          photoIndex={index}
          selected={selected}
          onSelect={onSelect}
          hovered={hovered}
          onHover={setHovered}
        />
      ),
      aside: (
        <aside
          aria-label={`Detail foto instruksi ${number}`}
          className="flex max-h-56 shrink-0 flex-col gap-3 overflow-y-auto border-t pt-3 md:max-h-none md:border-t-0 md:border-l md:pt-0 md:pl-4"
        >
          {photo.marks.length > 0 ? (
            <ol aria-label={`Penanda dialog foto ${number}`} className="space-y-2">
              {photo.marks.map((mark, markIndex) => {
                const key = `${index}:${markIndex}`;
                const isSelected = selected === key;
                const isHovered = hovered === key;
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: penanda gambar sudah menyediakan kontrol papan ketik yang sama
                  <li
                    // biome-ignore lint/suspicious/noArrayIndexKey: penanda tak punya id; nomor = urutan
                    key={markIndex}
                    ref={(node) => {
                      if (node) rowRefs.current.set(key, node);
                      else rowRefs.current.delete(key);
                    }}
                    data-mark={markIndex + 1}
                    data-selected={isSelected ? 'true' : undefined}
                    data-highlighted={isSelected || isHovered ? 'true' : undefined}
                    className="flex cursor-pointer items-start gap-2 rounded-lg border p-2 transition-colors hover:bg-muted/50 data-[highlighted=true]:border-ring data-[highlighted=true]:ring-2 data-[highlighted=true]:ring-ring/50"
                    onMouseEnter={() => setHovered(key)}
                    onMouseLeave={() => setHovered((current) => (current === key ? null : current))}
                    onClick={() => onSelect(isSelected ? null : key)}
                  >
                    <span
                      aria-hidden
                      className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground"
                    >
                      {markIndex + 1}
                    </span>
                    <MarkDetails mark={mark} multiBu={multiBu} imageSource={imageSource} compact />
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="text-sm text-muted-foreground">Belum ada penanda pada foto ini.</p>
          )}
        </aside>
      ),
    };
  });

  return (
    <ImageViewer
      items={items}
      activeKey={open ? String(photoIndex) : null}
      onActiveKeyChange={(key) => onPhotoIndexChange(key === null ? null : Number(key))}
      description="Pratinjau foto instruksi stiker dengan kontrol zoom dan penanda."
      layoutTestId="instruction-dialog-layout"
      viewportTestId="instruction-photo-viewport"
    />
  );
}
