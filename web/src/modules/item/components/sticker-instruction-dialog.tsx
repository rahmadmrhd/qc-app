import type { ItemStickerPhotoDto } from '@shared/contract';
import { ChevronLeft, ChevronRight, Minus, Plus, RotateCcw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { guidePreviewUrl } from '@/modules/sticker/lib/guide-source';
import { rotatedDimensions } from '../lib/sticker-instructions';
import { useZoomPan } from '../lib/use-zoom-pan';
import {
  MarkDetails,
  PhotoFrame,
  PhotoMarkers,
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
 * foto saat terzoom, penanda interaktif, dan navigasi antar foto.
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
  const photo = photoIndex !== null ? photos[photoIndex] : undefined;
  const number = (photoIndex ?? 0) + 1;
  const buLabel = photo?.buId ? buLabels[photo.buId] : undefined;
  const dim = photo
    ? rotatedDimensions(
        photo.width > 0 ? photo.width : 4,
        photo.height > 0 ? photo.height : 3,
        photo.rotation,
      )
    : { width: 4, height: 3 };

  const zoomPan = useZoomPan({
    aspectRatio: dim.height > 0 ? dim.width / dim.height : 4 / 3,
    resetKey: photoIndex,
  });

  const selectedMark =
    photo && photoIndex !== null
      ? photo.marks.find((_, markIndex) => selected === `${photoIndex}:${markIndex}`)
      : undefined;
  const selectedMarkIndex =
    photo && photoIndex !== null
      ? photo.marks.findIndex((_, markIndex) => selected === `${photoIndex}:${markIndex}`)
      : -1;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onPhotoIndexChange(null)}>
      <DialogContent size="full-on-phone" className="h-[calc(100dvh-2rem)] sm:max-w-5xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2 pr-8">
            <DialogTitle>
              {photo?.caption && photo.caption !== ''
                ? `Foto ${number}: ${photo.caption}`
                : `Foto instruksi ${number}`}
            </DialogTitle>
            {buLabel ? (
              <Badge variant="outline" color="primary" title="Label BU foto">
                {buLabel}
              </Badge>
            ) : null}
          </div>
          <DialogDescription className="sr-only">
            Pratinjau foto instruksi stiker dengan kontrol zoom dan penanda.
          </DialogDescription>
        </DialogHeader>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              color="primary"
              size="sm"
              aria-label="Perkecil zoom"
              disabled={!zoomPan.canZoomOut}
              onClick={zoomPan.zoomOut}
            >
              <Minus aria-hidden />
            </Button>
            <span className="min-w-12 text-center text-sm tabular-nums" aria-live="polite">
              {Math.round(zoomPan.zoom * 100)}%
            </span>
            <Button
              type="button"
              variant="outline"
              color="primary"
              size="sm"
              aria-label="Perbesar zoom"
              disabled={!zoomPan.canZoomIn}
              onClick={zoomPan.zoomIn}
            >
              <Plus aria-hidden />
            </Button>
            <Button
              type="button"
              variant="outline"
              color="primary"
              size="sm"
              disabled={zoomPan.isFit}
              onClick={zoomPan.resetZoom}
            >
              <RotateCcw aria-hidden />
              Pas lebar
            </Button>
          </div>

          {photos.length > 1 && photoIndex !== null ? (
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                color="primary"
                size="sm"
                aria-label="Foto sebelumnya"
                disabled={photoIndex <= 0}
                onClick={() => onPhotoIndexChange(photoIndex - 1)}
              >
                <ChevronLeft aria-hidden />
              </Button>
              <span className="min-w-12 text-center text-xs text-muted-foreground tabular-nums">
                {number} / {photos.length}
              </span>
              <Button
                type="button"
                variant="outline"
                color="primary"
                size="sm"
                aria-label="Foto berikutnya"
                disabled={photoIndex >= photos.length - 1}
                onClick={() => onPhotoIndexChange(photoIndex + 1)}
              >
                <ChevronRight aria-hidden />
              </Button>
            </div>
          ) : null}
        </div>

        {photo && photoIndex !== null ? (
          <div
            ref={zoomPan.viewportRef}
            data-testid="instruction-photo-viewport"
            style={{ contain: 'inline-size' }}
            className={cn(
              'min-h-0 w-full min-w-0 flex-1 select-none overflow-auto rounded-lg border bg-muted/30 p-2',
              zoomPan.zoom > 1 && 'cursor-grab active:cursor-grabbing',
            )}
            {...zoomPan.viewportProps}
          >
            <div ref={zoomPan.contentRef} className="mx-auto" style={zoomPan.contentStyle}>
              <PhotoFrame
                src={
                  imageSource ? imageSource.guide(photo.guideId) : guidePreviewUrl(photo.guideId)
                }
                width={photo.width}
                height={photo.height}
                rotation={photo.rotation}
              >
                <PhotoMarkers
                  photo={photo}
                  photoIndex={photoIndex}
                  selected={selected}
                  onSelect={onSelect}
                />
              </PhotoFrame>
            </div>
          </div>
        ) : null}

        {selectedMark && selectedMarkIndex >= 0 ? (
          <div className="flex max-h-40 shrink-0 items-start gap-3 overflow-y-auto rounded-lg border bg-card p-3">
            <span
              aria-hidden
              className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
            >
              {selectedMarkIndex + 1}
            </span>
            <MarkDetails mark={selectedMark} multiBu={multiBu} imageSource={imageSource} />
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
