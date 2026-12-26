import type { ItemStickerNeedView, ItemStickerPhotoDto, PhotoRotation } from '@shared/contract';
import { type ReactNode, useCallback, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { rotatedDimensions, rotatedImageStyle } from '../lib/sticker-instructions';
import { ImageThumb } from './image-thumb';

export interface StickerImageSource {
  guide(id: string): string;
  sticker(id: string): string;
}

/** Mengambil daftar label BU foto untuk tampilan badge (mendukung `buLabels`, `buIds`, dan `buId` lama). */
export function photoBuBadges(
  photo: ItemStickerPhotoDto,
  buLabels: Readonly<Record<string, string>>,
): string[] {
  if (photo.buLabels && photo.buLabels.length > 0) return photo.buLabels;
  if (photo.buIds && photo.buIds.length > 0) {
    return photo.buIds.map((id) => buLabels[id] ?? id).filter((label) => label !== '');
  }
  if (photo.buId) return [buLabels[photo.buId] ?? photo.buId];
  return [];
}

/**
 * Bingkai foto dengan rasio konsisten untuk penempatan penanda permil.
 * `fit="contain"` menyesuaikan lebar/tinggi terhadap wadah kotak agar gambar tidak meluap atau terpotong.
 */
export function PhotoFrame({
  src,
  width,
  height,
  rotation = 0,
  fit = 'fill',
  onDimensions,
  children,
}: {
  src: string;
  width: number;
  height: number;
  rotation?: PhotoRotation;
  fit?: 'fill' | 'contain';
  onDimensions?: (dimensions: { width: number; height: number }) => void;
  children: ReactNode;
}) {
  const [natural, setNatural] = useState<{ src: string; width: number; height: number } | null>(
    null,
  );
  const onDimensionsRef = useRef(onDimensions);
  onDimensionsRef.current = onDimensions;
  const reportedRef = useRef<string | null>(null);

  const recordNatural = useCallback(
    (img: HTMLImageElement | null) => {
      if (!img) return;
      const { naturalWidth, naturalHeight } = img;
      if (naturalWidth <= 0 || naturalHeight <= 0) return;
      const key = `${src}:${naturalWidth}x${naturalHeight}`;
      if (reportedRef.current === key) return;
      reportedRef.current = key;
      setNatural((prev) =>
        prev?.src === src && prev.width === naturalWidth && prev.height === naturalHeight
          ? prev
          : { src, width: naturalWidth, height: naturalHeight },
      );
      onDimensionsRef.current?.({ width: naturalWidth, height: naturalHeight });
    },
    [src],
  );

  const matchedNatural = natural?.src === src ? natural : null;
  const base = matchedNatural ?? (width > 0 && height > 0 ? { width, height } : null);
  const known = base ? rotatedDimensions(base.width, base.height, rotation) : null;
  const portrait = known !== null && known.height > known.width;
  const sizeClass =
    fit === 'contain'
      ? portrait
        ? 'h-full w-auto max-w-full shrink-0'
        : 'w-full h-auto max-h-full shrink-0'
      : 'w-full';
  const aspectRatio = known
    ? `${known.width} / ${known.height}`
    : rotation === 90 || rotation === 270
      ? '3 / 4'
      : '4 / 3';

  return (
    <div
      data-rotation={rotation}
      className={cn('relative overflow-hidden rounded-lg bg-muted', sizeClass)}
      style={{ aspectRatio }}
    >
      <img
        ref={(node) => {
          if (node?.complete) recordNatural(node);
        }}
        src={src}
        alt=""
        draggable={false}
        style={rotatedImageStyle(rotation, base?.width, base?.height)}
        className="pointer-events-none absolute inset-0 size-full rounded-lg object-contain"
        onLoad={(event) => recordNatural(event.currentTarget)}
      />
      {children}
    </div>
  );
}

/** Lapisan penanda bernomor di atas `PhotoFrame`. */
export function PhotoMarkers({
  photo,
  photoIndex,
  selected,
  onSelect,
  hovered = null,
  onHover,
  compact = false,
}: {
  photo: ItemStickerPhotoDto;
  photoIndex: number;
  selected: string | null;
  onSelect: (key: string | null) => void;
  hovered?: string | null;
  onHover?: (key: string | null) => void;
  compact?: boolean;
}) {
  return (
    <>
      {photo.marks.map((mark, markIndex) => {
        const key = `${photoIndex}:${markIndex}`;
        const isSelected = selected === key;
        const isHovered = hovered === key;
        const isActive = isSelected || isHovered;
        const flipLeft = mark.x > 650;
        return (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: penanda tak punya id; nomor = urutan
            key={markIndex}
            className={cn('pointer-events-auto absolute size-0', isActive ? 'z-20' : 'z-10')}
            style={{ left: `${mark.x / 10}%`, top: `${mark.y / 10}%` }}
          >
            <button
              type="button"
              data-marker=""
              aria-label={`Penanda ${markIndex + 1}`}
              aria-pressed={isSelected}
              data-highlighted={isActive ? 'true' : undefined}
              className={cn(
                'flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-background bg-primary font-semibold text-primary-foreground shadow-md outline-none transition-transform focus-visible:ring-3 focus-visible:ring-ring',
                compact ? 'size-5 text-[10px]' : 'size-7 text-xs',
                isActive && 'scale-110 ring-4 ring-ring',
              )}
              onMouseEnter={() => onHover?.(key)}
              onMouseLeave={() => onHover?.(null)}
              onClick={() => onSelect(isSelected ? null : key)}
            >
              {markIndex + 1}
            </button>
            <span
              data-mark-label=""
              className={cn(
                'pointer-events-none absolute top-0 -translate-y-1/2 truncate rounded bg-popover/95 text-popover-foreground shadow-sm ring-1 ring-border',
                compact
                  ? cn(
                      'max-w-28 px-1 py-0.5 text-[10px]',
                      flipLeft ? 'right-3.5' : 'left-3.5',
                      isActive ? 'inline' : 'hidden',
                    )
                  : cn(
                      'inline max-w-44 px-1.5 py-0.5 text-xs',
                      flipLeft ? 'right-[18px]' : 'left-[18px]',
                    ),
                isActive && 'font-semibold ring-2 ring-ring',
              )}
            >
              {mark.targetName}
            </span>
          </div>
        );
      })}
    </>
  );
}

/** Isi satu baris penanda (peringatan belum cocok, daftar stiker hasil, dan catatan). */
export function MarkDetails({
  mark,
  multiBu,
  imageSource,
  compact = false,
}: {
  mark: ItemStickerNeedView;
  multiBu: boolean;
  imageSource?: StickerImageSource;
  compact?: boolean;
}) {
  const thumbSize = compact ? 'size-10' : 'size-16';
  return (
    <div className="min-w-0 flex-1 space-y-1.5">
      {mark.unresolved ? (
        <p className={cn('text-warning-text', compact ? 'text-xs' : 'text-sm')}>
          Belum ada stiker {mark.targetName} untuk BU ini
        </p>
      ) : null}
      {mark.resolved.map((sticker) => (
        <div key={sticker.id} className="flex items-start gap-2">
          {sticker.fileId && imageSource ? (
            <img
              src={imageSource.sticker(sticker.fileId)}
              alt={`Contoh ${sticker.name}`}
              className={cn(thumbSize, 'shrink-0 rounded-md border object-cover')}
            />
          ) : sticker.fileId ? (
            <ImageThumb
              id={sticker.fileId}
              alt={`Contoh ${sticker.name}`}
              className={cn(thumbSize, 'shrink-0')}
              size="thumb"
            />
          ) : null}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={cn('font-medium', compact && 'text-xs')}>{sticker.name}</span>
              {sticker.alias !== '' ? (
                <span className={cn('text-muted-foreground', compact ? 'text-xs' : 'text-sm')}>
                  ({sticker.alias})
                </span>
              ) : null}
              {sticker.inactive ? (
                <Badge color="secondary" variant="soft">
                  nonaktif
                </Badge>
              ) : null}
              {multiBu
                ? sticker.buCodes.map((code) => (
                    <Badge key={code} variant="outline" color="primary">
                      {code}
                    </Badge>
                  ))
                : null}
            </div>
          </div>
        </div>
      ))}
      {mark.note !== '' ? (
        <p className={cn('text-muted-foreground', compact ? 'text-xs' : 'text-sm')}>{mark.note}</p>
      ) : null}
    </div>
  );
}
