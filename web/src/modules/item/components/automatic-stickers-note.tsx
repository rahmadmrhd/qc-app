import type { AutomaticStickerDto } from '@shared/contract';

/**
 * Info stiker yang terbawa otomatis pada item (jenis BU dengan "Berlaku untuk semua item"). Hilang begitu item
 * punya penanda instruksi; daftar lengkap stiker yang digunakan ada di tab Detail.
 */
export function AutomaticStickersNote({
  stickers,
  hasMarks,
}: {
  stickers: readonly AutomaticStickerDto[];
  hasMarks: boolean;
}) {
  if (stickers.length === 0 || hasMarks) return null;
  return (
    <div role="note" className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm">
      <p className="font-medium">Stiker yang terbawa otomatis</p>
      <ul className="list-disc space-y-0.5 pl-5">
        {stickers.map((sticker) => (
          <li key={sticker.id}>
            {sticker.name} <span className="text-muted-foreground">({sticker.typeName})</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
