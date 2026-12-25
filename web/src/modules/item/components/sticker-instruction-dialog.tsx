import type { ItemStickerPhotoDto } from '@shared/contract';
import { ChevronLeft, ChevronRight, Maximize2, Minus, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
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
  const photo = photoIndex !== null ? photos[photoIndex] : undefined;
  const number = (photoIndex ?? 0) + 1;
  const badges = photo ? photoBuBadges(photo, buLabels) : [];
  const [natural, setNatural] = useState<{ id: string; width: number; height: number } | null>(
    null,
  );
  const matchedNatural = photo && natural?.id === photo.guideId ? natural : null;
  const baseDim = photo
    ? (matchedNatural ?? {
        width: photo.width > 0 ? photo.width : 4,
        height: photo.height > 0 ? photo.height : 3,
      })
    : { width: 4, height: 3 };
  const dim = photo ? rotatedDimensions(baseDim.width, baseDim.height, photo.rotation) : baseDim;

  const zoomPan = useZoomPan({
    aspectRatio: dim.height > 0 ? dim.width / dim.height : 4 / 3,
    resetKey: photoIndex,
    doubleClickZoom: true,
  });
  const [hovered, setHovered] = useState<string | null>(null);

  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  useEffect(() => {
    if (open && selected !== null) {
      rowRefs.current.get(selected)?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [open, selected]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onPhotoIndexChange(null)}>
      <DialogContent size="full-on-phone" className="h-[calc(100dvh-2rem)] sm:max-w-6xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2 pr-8">
            <DialogTitle>
              {photo?.caption && photo.caption !== ''
                ? `Foto ${number}: ${photo.caption}`
                : `Foto instruksi ${number}`}
            </DialogTitle>
            {badges.map((label) => (
              <Badge key={label} variant="outline" color="primary" title="Label BU foto">
                {label}
              </Badge>
            ))}
          </div>
          <DialogDescription className="sr-only">
            Pratinjau foto instruksi stiker dengan kontrol zoom dan penanda.
          </DialogDescription>
        </DialogHeader>

        {photo && photoIndex !== null ? (
          <div
            data-testid="instruction-dialog-layout"
            className="flex min-h-0 flex-1 flex-col gap-3 md:grid md:grid-cols-[minmax(0,1fr)_20rem] md:gap-4"
          >
            <div className="flex min-h-0 flex-1 flex-col gap-2">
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
                    <Maximize2 aria-hidden />
                    Pas lebar
                  </Button>
                </div>

                {photos.length > 1 ? (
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

              <div
                ref={zoomPan.viewportRef}
                data-testid="instruction-photo-viewport"
                style={{ contain: 'inline-size' }}
                className={cn(
                  'min-h-0 w-full min-w-0 flex-1 touch-pan-x touch-pan-y select-none overflow-auto rounded-lg border bg-muted/30 p-2',
                  zoomPan.zoom > 1 && 'cursor-grab active:cursor-grabbing',
                )}
                {...zoomPan.viewportProps}
              >
                <div ref={zoomPan.contentRef} className="mx-auto" style={zoomPan.contentStyle}>
                  <PhotoFrame
                    key={photo.guideId}
                    src={
                      imageSource
                        ? imageSource.guide(photo.guideId)
                        : guidePreviewUrl(photo.guideId)
                    }
                    width={photo.width}
                    height={photo.height}
                    rotation={photo.rotation}
                    onDimensions={(d) =>
                      setNatural((prev) =>
                        prev?.id === photo.guideId &&
                        prev.width === d.width &&
                        prev.height === d.height
                          ? prev
                          : { id: photo.guideId, ...d },
                      )
                    }
                  >
                    <PhotoMarkers
                      photo={photo}
                      photoIndex={photoIndex}
                      selected={selected}
                      onSelect={onSelect}
                      hovered={hovered}
                      onHover={setHovered}
                    />
                  </PhotoFrame>
                </div>
              </div>
            </div>

            <aside
              aria-label={`Detail foto instruksi ${number}`}
              className="flex max-h-56 shrink-0 flex-col gap-3 overflow-y-auto border-t pt-3 md:max-h-none md:border-t-0 md:border-l md:pt-0 md:pl-4"
            >
              {photo.marks.length > 0 ? (
                <ol aria-label={`Penanda dialog foto ${number}`} className="space-y-2">
                  {photo.marks.map((mark, markIndex) => {
                    const key = `${photoIndex}:${markIndex}`;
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
                        onMouseLeave={() =>
                          setHovered((current) => (current === key ? null : current))
                        }
                        onClick={() => onSelect(isSelected ? null : key)}
                      >
                        <span
                          aria-hidden
                          className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground"
                        >
                          {markIndex + 1}
                        </span>
                        <MarkDetails
                          mark={mark}
                          multiBu={multiBu}
                          imageSource={imageSource}
                          compact
                        />
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="text-sm text-muted-foreground">Belum ada penanda pada foto ini.</p>
              )}
            </aside>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
