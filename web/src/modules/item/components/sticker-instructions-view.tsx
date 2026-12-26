import type { ItemStickerNeedView, ItemStickerPhotoDto } from '@shared/contract';
import { ZoomIn } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { GRID_CLASS } from '@/components/grid/grid-view';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { guidePreviewUrl } from '@/modules/sticker/lib/guide-source';
import { StickerInstructionDialog } from './sticker-instruction-dialog';
import {
  MarkDetails,
  PhotoFrame,
  PhotoMarkers,
  photoBuBadges,
  type StickerImageSource,
} from './sticker-instruction-frame';

export interface StickerInstructionsViewProps {
  photos: readonly ItemStickerPhotoDto[];
  /** Stiker yang dibutuhkan tanpa foto. */
  needs?: readonly ItemStickerNeedView[];
  /** Boleh mengubah item: tanda "belum ada instruksi" menawarkan tautan ke form. */
  canEdit: boolean;
  editHref: string;
  /** Bila ada, klik tautan membuka form lewat navigasi aplikasi (tautan tetap berisi `editHref`). */
  onEdit?: () => void;
  /** Label lencana BU foto per id BU (mis. kode BU). Tanpa entri, lencana tidak tampil. */
  buLabels?: Readonly<Record<string, string>>;
  /** Item punya lebih dari satu BU: baris daftar menampilkan kode BU penyebab tiap stiker. */
  multiBu?: boolean;
  /**
   * Sumber gambar pengganti. Bawaan: foto lewat REST (butuh sesi). Katalog Tipe offline di desktop memberi alamat cache
   * lokal (`app://qc/catalog-files/<id>`) agar tampilan yang sama jalan tanpa login dan tanpa jaringan.
   */
  imageSource?: StickerImageSource;
}

/** Tanda kecil "belum ada instruksi stiker"; dipakai juga oleh tabel daftar item. */
export function NoInstructionsNote({ className }: { className?: string }) {
  return (
    <span className={cn('text-xs text-muted-foreground', className)}>
      Belum ada instruksi stiker
    </span>
  );
}

/**
 * Tampilan baca instruksi stiker: grid foto berukuran katalog (gambar fit di kotak, klik untuk dialog dengan zoom) dan
 * daftar penanda bernomor di bawahnya (nomor, gambar contoh, nama, catatan, tanda nonaktif/peringatan). Mengetuk
 * penanda menyorot barisnya.
 */
export function StickerInstructionsView({
  photos,
  needs = [],
  canEdit,
  editHref,
  onEdit,
  buLabels = {},
  multiBu = false,
  imageSource,
}: StickerInstructionsViewProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  // Penanda diketuk: gulirkan barisnya ke area terlihat (di ponsel daftar bisa panjang).
  useEffect(() => {
    if (selected !== null) rowRefs.current.get(selected)?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);
  const hasInstructions = needs.length > 0 || photos.some((photo) => photo.marks.length > 0);

  return (
    <div className="space-y-4">
      {hasInstructions ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <NoInstructionsNote className="text-sm" />
          {canEdit ? (
            <a
              href={editHref}
              className="text-sm underline underline-offset-2"
              onClick={(event) => {
                if (!onEdit) return;
                event.preventDefault();
                onEdit();
              }}
            >
              Tambahkan instruksi
            </a>
          ) : null}
        </div>
      )}

      {photos.length > 0 ? (
        <div className={GRID_CLASS}>
          {photos.map((photo, photoIndex) => {
            const number = photoIndex + 1;
            const badges = photoBuBadges(photo, buLabels);
            const openLabel = `Perbesar foto instruksi ${number}${photo.caption !== '' ? `: ${photo.caption}` : ''}`;
            return (
              <fieldset
                key={photo.guideId}
                aria-label={`Foto instruksi ${number}`}
                className="m-0 flex min-w-0 flex-col overflow-hidden rounded-lg border bg-card"
              >
                <div className="relative flex aspect-square w-full items-center justify-center overflow-hidden bg-muted p-1">
                  <button
                    type="button"
                    aria-label={openLabel}
                    className="absolute inset-0 z-0 cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => setPreviewIndex(photoIndex)}
                  />
                  <span
                    aria-hidden
                    className="pointer-events-none absolute top-1.5 right-1.5 z-10 rounded bg-background/80 p-1 text-foreground shadow-xs"
                  >
                    <ZoomIn className="size-3.5" />
                  </span>
                  <div className="pointer-events-none flex size-full items-center justify-center">
                    <PhotoFrame
                      src={
                        imageSource
                          ? imageSource.guide(photo.guideId)
                          : guidePreviewUrl(photo.guideId)
                      }
                      width={photo.width}
                      height={photo.height}
                      rotation={photo.rotation}
                      fit="contain"
                    >
                      <PhotoMarkers
                        photo={photo}
                        photoIndex={photoIndex}
                        selected={selected}
                        onSelect={setSelected}
                        hovered={hovered}
                        onHover={setHovered}
                        compact
                      />
                    </PhotoFrame>
                  </div>
                </div>
                <div className="flex flex-col gap-1 border-t p-2">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="shrink-0 text-xs font-medium text-muted-foreground">
                      Foto {number}
                    </span>
                    {badges.map((label) => (
                      <Badge key={label} variant="outline" color="primary" title="Label BU foto">
                        {label}
                      </Badge>
                    ))}
                  </div>
                  {photo.caption !== '' ? (
                    <p className="line-clamp-2 text-xs font-medium" title={photo.caption}>
                      {photo.caption}
                    </p>
                  ) : null}
                </div>
                {photo.marks.length > 0 ? (
                  <ol aria-label={`Penanda foto ${number}`} className="space-y-1.5 border-t p-2">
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
                          className="flex cursor-pointer items-start gap-2 rounded-md border p-1.5 transition-colors hover:bg-muted/50 data-[highlighted=true]:border-ring data-[highlighted=true]:ring-2 data-[highlighted=true]:ring-ring/50"
                          onMouseEnter={() => setHovered(key)}
                          onMouseLeave={() =>
                            setHovered((current) => (current === key ? null : current))
                          }
                          onClick={() => setSelected(isSelected ? null : key)}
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
                ) : null}
              </fieldset>
            );
          })}
        </div>
      ) : null}

      {needs.length > 0 ? (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Stiker tanpa foto</h3>
          <ul aria-label="Stiker tanpa foto" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {needs.map((need, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: entri tak punya id; urutan tetap
              <li key={index} className="flex items-start gap-2 rounded-md border bg-card p-2">
                <MarkDetails mark={need} multiBu={multiBu} imageSource={imageSource} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <StickerInstructionDialog
        photos={photos}
        photoIndex={previewIndex}
        onPhotoIndexChange={setPreviewIndex}
        selected={selected}
        onSelect={setSelected}
        buLabels={buLabels}
        multiBu={multiBu}
        imageSource={imageSource}
      />
    </div>
  );
}
