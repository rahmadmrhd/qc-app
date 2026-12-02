import type { ItemStickerMarkView, ItemStickerPhotoDto, PhotoRotation } from '@shared/contract';
import { type ReactNode, useState } from 'react';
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
  children,
}: {
  src: string;
  width: number;
  height: number;
  rotation?: PhotoRotation;
  fit?: 'fill' | 'contain';
  children: ReactNode;
}) {
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const base = width > 0 && height > 0 ? { width, height } : natural;
  const known = base ? rotatedDimensions(base.width, base.height, rotation) : null;
  const portrait = known !== null && known.height > known.width;
  const sizeClass =
    fit === 'contain' ? (portrait ? 'h-full max-w-full' : 'w-full max-h-full') : 'w-full';
  const aspectRatio = known
    ? `${known.width} / ${known.height}`
    : rotation === 90 || rotation === 270
      ? '3 / 4'
      : '4 / 3';

  return (
    <div
      data-rotation={rotation}
      className={cn('relative overflow-hidden rounded-lg bg-muted', sizeClass)}
      style={{
        aspectRatio,
        ...(rotation === 90 || rotation === 270 ? { containerType: 'size' } : {}),
      }}
    >
      <img
        src={src}
        alt=""
        draggable={false}
        style={rotatedImageStyle(rotation)}
        className="pointer-events-none absolute inset-0 size-full rounded-lg object-contain"
        onLoad={(event) => {
          const { naturalWidth, naturalHeight } = event.currentTarget;
          if (naturalWidth > 0 && naturalHeight > 0) {
            setNatural({ width: naturalWidth, height: naturalHeight });
          }
        }}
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
        return (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: penanda tak punya id; nomor = urutan
            key={markIndex}
            className={cn(
              'pointer-events-auto absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 transition-transform',
              isActive ? 'z-20 scale-110' : 'z-10',
            )}
            style={{ left: `${mark.x / 10}%`, top: `${mark.y / 10}%` }}
          >
            <button
              type="button"
              aria-label={`Penanda ${markIndex + 1}`}
              aria-pressed={isSelected}
              data-highlighted={isActive ? 'true' : undefined}
              className={cn(
                'flex items-center justify-center rounded-full border-2 border-background bg-primary font-semibold text-primary-foreground shadow-md outline-none focus-visible:ring-3 focus-visible:ring-ring',
                compact ? 'size-5 text-[10px]' : 'size-7 text-xs',
                isActive && 'ring-4 ring-ring',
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
                'pointer-events-none truncate rounded bg-background/90 shadow',
                compact
                  ? cn('max-w-28 px-1 py-0.5 text-[10px]', isActive ? 'inline' : 'hidden')
                  : 'inline max-w-48 px-1.5 py-0.5 text-xs',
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
  mark: ItemStickerMarkView;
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
