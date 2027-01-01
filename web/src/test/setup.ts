import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
import { resetUiUpdateStore } from '@/app/ui-update-store';
import { resetCameraBlocked } from '@/components/camera/camera-session';
import { forgetAnswers, resetSendingForTests } from '@/modules/serial/lib/saved-rows';

// Batas bawaan `findBy*`/`waitFor` hanya 1 dtk. Saat berkas tes berjalan paralel, render pertama (router + query)
// dapat memakan > 2 dtk sehingga tes gagal acak "Unable to find ..."; batas per tes tetap `testTimeout`.
configure({ asyncUtilTimeout: 5000 });

// `sonner` menyuntikkan stylesheet-nya ke <head> saat diimpor. Tes tidak memuat CSS aplikasi, tetapi jsdom tetap
// mencocokkan tiap aturan di setiap `getComputedStyle` (dipakai `getByRole` dan `userEvent.click`), sehingga tes
// interaksi panjang jadi 2-3x lebih lambat dan melewati `testTimeout` saat mesin sibuk.
beforeEach(() => {
  if (typeof document === 'undefined') return;
  for (const style of document.head.querySelectorAll('style')) {
    if (style.textContent?.includes('data-sonner-toaster')) style.remove();
  }
});

afterEach(() => {
  cleanup();
  // Keadaan "UI baru siap" bersifat tingkat modul; jangan bocor antar tes.
  resetUiUpdateStore();
  // Penanda "kamera tak dapat dipakai" bersifat tingkat modul; jangan bocor antar tes.
  resetCameraBlocked();
  // Jawaban server per baris draft hidup selama tab; tes memakai `clientId` yang sama berulang.
  forgetAnswers();
  resetSendingForTests();
  // Pilihan Country Lock dan penanda muat ulang UI hidup selama jendela; satu berkas tes = satu jendela.
  if (typeof sessionStorage !== 'undefined') sessionStorage.clear();
});

// Radix (Checkbox, dsb.) membutuhkan ResizeObserver yang tidak ada di jsdom.
class ResizeObserverStub {
  observe() {
    return undefined;
  }
  unobserve() {
    return undefined;
  }
  disconnect() {
    return undefined;
  }
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

// ProseMirror (editor Tiptap) membutuhkan geometri layout yang tidak dimiliki jsdom.
if (typeof Element !== 'undefined') {
  const emptyRects = () => [] as unknown as DOMRectList;
  Element.prototype.getClientRects ??= emptyRects;
  Range.prototype.getClientRects ??= emptyRects;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  document.elementFromPoint ??= () => null;
  // cmdk (Command) memanggil scrollIntoView pada opsi terpilih; jsdom tidak menyediakannya.
  Element.prototype.scrollIntoView ??= () => undefined;
}
