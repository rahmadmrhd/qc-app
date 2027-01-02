/** Peristiwa `beforepaste` RevoGrid; `detail` dibaca ulang sesudah peristiwa, jadi boleh diubah. */
export interface PasteEvent {
  detail: { isHTML: boolean; raw: string; dataText: string };
  preventDefault: () => void;
}

/**
 * RevoGrid mengurai tempelan `text/html` dengan `createContextualFragment`, yang menjalankan handler seperti
 * `<img onerror>` dari halaman asal salinan. Tempelan selalu dibaca sebagai teks.
 */
export function forcePlainPaste(event: PasteEvent): void {
  // Peramban juga punya `beforepaste` bawaan tanpa muatan grid.
  if (typeof event.detail?.dataText !== 'string') return;
  if (!event.detail.dataText) {
    event.preventDefault();
    return;
  }
  event.detail.isHTML = false;
  event.detail.raw = event.detail.dataText;
}
