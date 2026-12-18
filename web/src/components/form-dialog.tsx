import { XIcon } from 'lucide-react';
import { AlertDialog as AlertDialogPrimitive } from 'radix-ui';
import type * as React from 'react';
import { useCallback, useRef } from 'react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { WIDE_VIEWPORT_QUERY } from '@/lib/layout';

/**
 * Dialog untuk form: dibangun di atas AlertDialog Radix sehingga klik di luar (overlay) TIDAK menutupnya dan isian
 * tidak hilang tak sengaja. Ditutup lewat tombol X, tombol Batal, atau Escape. Header/footer memakai komponen polos
 * milik `ui/dialog` (tanpa konteks Radix); judul dan deskripsi memakai versi AlertDialog.
 */
const FormDialog = AlertDialog;
const FormDialogHeader = DialogHeader;
const FormDialogFooter = DialogFooter;
const FormDialogTitle = AlertDialogTitle;
const FormDialogDescription = AlertDialogDescription;

/**
 * Di < 768 px dialog form menjadi layar penuh (header dan footer Simpan tetap terlihat, badan menggulir, area aman
 * notch/bilah gestur dihormati, tinggi `var(--vvh, 100dvh)` dan `top: var(--vv-top, 0)` agar footer Simpan menempel di atas papan ketik layar); >= 768 px ukuran `size` dialog berlaku. Selektor `max-md:data-[size=default]`
 * sengaja lebih spesifik daripada kelas lebar maksimum bawaan agar menang di antara 640 dan 767 px juga.
 */
const FULL_ON_PHONE =
  'max-md:data-[size=default]:top-[var(--vv-top,0px)] max-md:data-[size=default]:left-0 max-md:data-[size=default]:h-[var(--vvh,100dvh)] max-md:data-[size=default]:max-h-none max-md:data-[size=default]:w-screen max-md:data-[size=default]:max-w-none max-md:data-[size=default]:translate-x-0 max-md:data-[size=default]:translate-y-0 max-md:data-[size=default]:rounded-none max-md:data-[size=default]:ring-0 max-md:data-[size=default]:pt-[env(safe-area-inset-top)] max-md:data-[size=default]:pb-[env(safe-area-inset-bottom)]';

function FormDialogContent({
  className,
  children,
  onOpenAutoFocus,
  autoFocusField = true,
  'aria-describedby': describedBy,
  ...props
}: React.ComponentProps<typeof AlertDialogContent> & {
  /** Fokus otomatis field pertama di desktop non-sentuh (nonaktifkan pada form edit). */
  autoFocusField?: boolean;
}) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const stopObserving = useRef<(() => void) | null>(null);
  // Isi dialog dipasang di portal setelah efek pertama, jadi pengukuran lewat ref callback (bukan useEffect).
  // Tinggi header (sticky) dikurangi padding atas penggulir ditulis ke `--dialog-header-height` agar `FormTabs`
  // menempel tepat di bawahnya.
  const attach = useCallback((content: HTMLDivElement | null) => {
    stopObserving.current?.();
    stopObserving.current = null;
    contentRef.current = content;
    const header = content?.querySelector<HTMLElement>(
      '[data-slot="dialog-header"], [data-slot="alert-dialog-header"]',
    );
    if (!content || !header) return;
    // Header sticky berada di `top: -padding` penggulir, sedangkan `sticky top` tab dihitung dari tepi KONTEN
    // penggulir: tanpa mengurangi padding atas, tersisa celah selebar padding di antara header dan tab.
    const scroller = header.closest<HTMLElement>('[data-slot="alert-dialog-scroll"]');
    const write = () => {
      const padding = scroller ? Number.parseFloat(getComputedStyle(scroller).paddingTop) || 0 : 0;
      content.style.setProperty(
        '--dialog-header-height',
        `${Math.max(0, header.offsetHeight - padding)}px`,
      );
    };
    write();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(write);
    observer.observe(header);
    stopObserving.current = () => observer.disconnect();
  }, []);
  return (
    <AlertDialogContent
      ref={attach}
      className={`data-[size=default]:max-w-[calc(100%-2rem)] data-[size=default]:sm:max-w-sm ${FULL_ON_PHONE} ${className ?? ''}`}
      // Bawaan AlertDialog memfokuskan tombol Batal; dialog tambah di desktop memfokus isian pertama, sedangkan
      // form edit, ponsel (< 768 px), dan perangkat sentuh memfokus kontainer dialog agar tak memicu keyboard.
      onOpenAutoFocus={(event) => {
        onOpenAutoFocus?.(event);
        if (event.defaultPrevented) return;
        event.preventDefault();
        const narrow =
          typeof window.matchMedia === 'function' &&
          !window.matchMedia(WIDE_VIEWPORT_QUERY).matches;
        const touchOnly =
          typeof navigator !== 'undefined' &&
          navigator.maxTouchPoints > 0 &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(pointer: coarse)').matches;
        if (!autoFocusField || narrow || touchOnly) {
          contentRef.current?.focus({ preventScroll: true });
          return;
        }
        contentRef.current
          ?.querySelector<HTMLElement>(
            'input:not([type=hidden]):not([disabled]), textarea:not([disabled]), select:not([disabled]), [role=combobox]:not([aria-disabled=true])',
          )
          ?.focus();
      }}
      aria-describedby={describedBy}
      {...props}
    >
      {children}
      <AlertDialogPrimitive.Cancel asChild>
        <Button
          variant="ghost"
          color="primary"
          className="absolute top-2 right-2 z-20 max-md:top-[calc(0.5rem+env(safe-area-inset-top))]"
          size="icon-sm"
        >
          <XIcon />
          <span className="sr-only">Tutup</span>
        </Button>
      </AlertDialogPrimitive.Cancel>
    </AlertDialogContent>
  );
}

export {
  FormDialog,
  FormDialogContent,
  FormDialogDescription,
  FormDialogFooter,
  FormDialogHeader,
  FormDialogTitle,
};
